begin;

-- Match attemptSummaryFromHistory for the current assignment session.
-- Retain older events when a later turn leaves a rubric item unassessed.
create function public.topic_attempt_credit(target_student uuid, target_session uuid)
returns table(attempted bigint, earned numeric)
language sql stable set search_path = '' as $$
  with turns as (
    select g.value->>'id' as goal_id, g.value->>'status' as status, e.sequence, g.ordinal,
      coalesce((g.value->>'mistake')::boolean,
        g.value->>'status' in ('needs_work', 'skipped')
          and (j.value->>'status' = 'flawed' or jsonb_array_length(coalesce(j.value->'contradictions', '[]'::jsonb)) > 0),
        false) as mistake
    from public.topic_assessment_events e
    cross join lateral jsonb_array_elements(e.payload->'goals') with ordinality as g(value, ordinal)
    left join lateral (
      select x.value from jsonb_array_elements(coalesce(e.payload->'assessment'->'refined'->'judgments', '[]'::jsonb)) x(value)
      where x.value->>'criterionId' = 'criterion_' || g.ordinal limit 1
    ) j on true
    where e.student_id = target_student and e.session_id = target_session
  ), goals as (
    select distinct on (goal_id) status, bool_or(mistake) over (partition by goal_id) as had_mistake
    from turns
    order by goal_id, (status is null or status = 'not_assessed'), sequence desc, ordinal desc
  ), credits as (
    select case
      when status = 'demonstrated' then case when had_mistake then 0.5 else 1 end
      when status = 'partial' then 0.5
      when status = 'needs_work' or (status = 'skipped' and had_mistake) then 0
    end as credit
    from goals
  )
  select count(credit), coalesce(sum(credit), 0) from credits;
$$;

revoke all on function public.topic_attempt_credit(uuid, uuid) from public, anon, authenticated;

create or replace function public.course_progress(target_course uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.course_instructor(target_course) then raise exception 'Instructor access required.' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('studentId',p.id,'name',p.display_name,'email',p.email,'status',e.status,
    'modules',(select coalesce(jsonb_agg(jsonb_build_object('moduleId',m.id,'concepts',
      (select coalesce(jsonb_agg(jsonb_build_object('id',config->>'id','name',config->>'name','target',config->>'target','passed',coalesce(progress->'passed','0'::jsonb),'finalSummary',coalesce(progress->>'finalSummary','') <> '')), '[]'::jsonb)
        from jsonb_array_elements(m.document->'session'->'concepts') config
        left join lateral (select value as progress from jsonb_array_elements(coalesce(s.document->'session'->'concepts','[]'::jsonb)) where value->>'id' = config->>'id') cp on true),
      'started',a.session_id is not null,
      'score',public.completed_topic_score(p.id,a.session_id),
      'temporaryScore',live.score) order by m.published_at,m.id),'[]'::jsonb)
      from public.course_modules m left join public.course_assignments a on a.module_id=m.id and a.student_id=p.id
      left join public.learning_sessions s on s.id=a.session_id and s.owner_id=p.id
      left join lateral (
        select 100 * credit.earned / nullif(credit.attempted, 0) as score
        from public.topic_attempt_credit(p.id, a.session_id) credit
      ) live on a.session_id is not null
      where m.course_id=target_course and m.published_at is not null and e.status='enrolled')) order by e.created_at,p.id),'[]'::jsonb) into result
    from public.course_enrollments e join public.profiles p on p.id=e.student_id where e.course_id=target_course;
  return result;
end;
$$;

create or replace function public.topic_research_export(actor_id uuid,target_course uuid,roster boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.user_roles where user_id=actor_id and role='admin') then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  if roster then
    insert into public.research_participants(student_id) select user_id from public.research_population(target_course) on conflict do nothing;
    return coalesce((select jsonb_agg(jsonb_build_object(
        'researchCode',r.research_code,'name',p.display_name,'email',p.email,'feynmanGrade',grade.score
      ) order by p.display_name,r.research_code)
      from public.research_participants r join public.profiles p on p.id=r.student_id
      cross join lateral (
        select 100 * sum(credit.earned) / nullif(sum(credit.attempted), 0) as score
        from public.course_assignments a
        join public.course_modules m on m.id=a.module_id
        cross join lateral public.topic_attempt_credit(a.student_id,a.session_id) credit
        where a.student_id=r.student_id and m.course_id=target_course
      ) grade
      where exists(select 1 from public.signed_consents where user_id=r.student_id)
      and (exists(select 1 from public.topic_score_topics t where t.student_id=r.student_id and t.configuration->'assignment'->>'courseId'=target_course::text)
        or exists(select 1 from public.research_population(target_course) pop where pop.user_id=r.student_id))),'[]'::jsonb);
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('snapshotId',s.id,'createdAt',s.created_at,'report',s.report) order by s.created_at,s.id)
    from public.topic_report_snapshots s join public.topic_score_topics t using(student_id,session_id)
    where t.configuration->'assignment'->>'courseId'=target_course::text
      and exists(select 1 from public.signed_consents where user_id=s.student_id)),'[]'::jsonb);
end;
$$;

notify pgrst, 'reload schema';
commit;
