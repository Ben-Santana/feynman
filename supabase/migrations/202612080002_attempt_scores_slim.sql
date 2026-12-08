begin;

-- Return only each rubric item's result per graded turn, in order, instead of
-- the whole assessment: the full events made the response about 10 MB.
-- A turn saved before items carried a mistake flag gets one from its
-- judgment, as the student report does.
create or replace function public.admin_attempt_sessions(actor_id uuid, target_course uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.user_roles where user_id = actor_id and role = 'admin') then
    raise exception 'Admin access required.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'studentId', a.student_id, 'moduleId', a.module_id, 'courseId', m.course_id,
      'goals', (select jsonb_agg(jsonb_build_object('id', g.value->>'id', 'status', g.value->>'status',
          'mistake', coalesce((g.value->>'mistake')::boolean, g.value->>'status' in ('needs_work', 'skipped')
            and (j.value->>'status' = 'flawed' or jsonb_array_length(coalesce(j.value->'contradictions', '[]'::jsonb)) > 0), false))
          order by e.sequence, g.ordinal)
        from public.topic_assessment_events e
          cross join lateral jsonb_array_elements(e.payload->'goals') with ordinality as g(value, ordinal)
          left join lateral (select x.value from jsonb_array_elements(coalesce(e.payload->'assessment'->'refined'->'judgments', '[]'::jsonb)) x(value)
            where x.value->>'criterionId' = 'criterion_' || g.ordinal limit 1) j on true
        where e.student_id = t.student_id and e.session_id = t.session_id)
    ))
    from public.research_population(target_course) pop
      join public.course_assignments a on a.student_id = pop.user_id
      join public.course_modules m on m.id = a.module_id
      join public.topic_score_topics t on t.student_id = a.student_id and t.session_id = a.session_id
    where (target_course is null or m.course_id = target_course)
      and exists(select 1 from public.topic_assessment_events e where e.student_id = t.student_id and e.session_id = t.session_id)), '[]'::jsonb);
end;
$$;

notify pgrst, 'reload schema';
commit;
