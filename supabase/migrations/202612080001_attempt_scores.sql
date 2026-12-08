begin;

-- Scored chat turns for every consented student's assigned topics, finished or
-- not, so the admin analytics can score the rubric items each student has
-- attempted. The backend rebuilds item results with the same rules as the
-- student report.
create function public.admin_attempt_sessions(actor_id uuid, target_course uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.user_roles where user_id = actor_id and role = 'admin') then
    raise exception 'Admin access required.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'studentId', a.student_id, 'moduleId', a.module_id, 'courseId', m.course_id, 'sessionId', t.session_id,
      'configuration', t.configuration, 'legacyDocument', t.legacy_document, 'createdAt', t.session_created_at,
      'events', (select jsonb_agg(to_jsonb(e) - 'student_id' order by e.sequence) from public.topic_assessment_events e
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

revoke all on function public.admin_attempt_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_attempt_sessions(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
