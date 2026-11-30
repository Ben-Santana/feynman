begin;

-- Per-student detail for the admin analytics page: activity, assigned topics,
-- pre-topic answers and scores for every consented student. Unlike the row
-- exports it returns names and emails, so it is admin-only and never exported.
create function public.admin_research_students(window_days integer default 30, target_course uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb; today date := (now() at time zone 'UTC')::date; start_day date;
begin
  perform public.assert_research_admin();
  if window_days not in (7, 30, 90) then raise exception 'Choose a valid date range.' using errcode = '22023'; end if;
  start_day := today - (window_days - 1);
  -- Codes match the research exports, so a student can be found in those files.
  insert into public.research_participants(student_id) select user_id from public.research_population(target_course) on conflict do nothing;
  with pop as (select user_id from public.research_population(target_course)),
  acts as (
    select a.user_id, a.event, a.module_id, a.occurred_at, (a.occurred_at at time zone 'UTC')::date as day
    from public.activity_events a join pop using(user_id)
  ),
  activity as (
    select user_id, min(occurred_at) as first_at, max(occurred_at) as last_at,
      count(distinct day) as total_days, count(*) filter (where event = 'active') as total_minutes,
      count(distinct day) filter (where day >= start_day) as days,
      count(*) filter (where event = 'active' and day >= start_day) as minutes,
      count(*) filter (where event = 'app_open' and day >= start_day) as app_opens,
      count(*) filter (where event = 'topic_open' and day >= start_day) as topic_opens,
      count(*) filter (where event = 'report_view' and day >= start_day) as report_views
    from acts group by user_id
  ),
  weeks as (
    select user_id, jsonb_agg(week order by week) as weeks
    from (select distinct user_id, date_trunc('week', day::timestamp)::date as week from acts) w group by user_id
  ),
  daily as (
    select user_id, jsonb_agg(jsonb_build_object('date', day, 'minutes', minutes, 'events', events) order by day) as days
    from (select user_id, day, count(*) filter (where event = 'active') as minutes, count(*) as events from acts where day >= start_day group by user_id, day) d
    group by user_id
  ),
  module_time as (
    select user_id, module_id, count(*) filter (where event = 'active') as minutes, max(occurred_at) as last_at
    from acts where module_id is not null group by user_id, module_id
  ),
  keys as (
    select a.student_id, a.module_id from public.course_assignments a join pop on pop.user_id = a.student_id
    union
    select q.student_id, q.module_id from public.topic_prequestionnaires q join pop on pop.user_id = q.student_id
  ),
  topic_rows as (
    select k.student_id, k.module_id, m.title, m.course_id, c.name as course,
      q.submitted_at, q.prior_exposure, q.expected_score, q.concepts, q.concept_ratings,
      a.session_id as current_session, coalesce(q.session_id, a.session_id) as first_session
    from keys k join public.course_modules m on m.id = k.module_id join public.courses c on c.id = m.course_id
      left join public.course_assignments a on a.student_id = k.student_id and a.module_id = k.module_id
      left join public.topic_prequestionnaires q on q.student_id = k.student_id and q.module_id = k.module_id
    where target_course is null or m.course_id = target_course
  ),
  -- The first attempt is the one the pre-topic answers describe; a restart
  -- adds a later score without replacing it.
  reports as (
    select t.*, public.completed_topic_report(t.student_id, t.first_session) as report,
      case when t.current_session is not null and t.current_session is distinct from t.first_session
        then public.completed_topic_report(t.student_id, t.current_session) end as latest
    from topic_rows t
  ),
  topics as (
    select r.student_id, jsonb_agg(jsonb_build_object(
      'moduleId', r.module_id, 'title', r.title, 'courseId', r.course_id, 'course', r.course,
      'started', r.first_session is not null,
      'restarted', r.current_session is not null and r.current_session is distinct from r.first_session,
      'answeredAt', r.submitted_at, 'prior', r.prior_exposure, 'expected', r.expected_score,
      'completedAt', r.report->>'savedAt',
      'score', coalesce((r.report->'score'->>'percent')::numeric, (r.report->'final'->>'percent')::numeric),
      'firstScore', (r.report->'first'->>'percent')::numeric, 'finalScore', (r.report->'final'->>'percent')::numeric,
      'latestScore', coalesce((r.latest->'score'->>'percent')::numeric, (r.latest->'final'->>'percent')::numeric),
      'minutes', coalesce(mt.minutes, 0), 'lastAt', mt.last_at,
      'concepts', coalesce(case when r.concepts is not null then
        (select jsonb_agg(jsonb_build_object('id', c.value->>'id', 'name', c.value->>'name', 'rating', (r.concept_ratings->>(c.value->>'id'))::int,
            'score', (select (x->>'percent')::numeric from jsonb_array_elements(r.report->'concepts') x where x->>'id' = c.value->>'id')) order by c.ordinal)
          from jsonb_array_elements(r.concepts) with ordinality as c(value, ordinal))
        else
        (select jsonb_agg(jsonb_build_object('id', x.value->>'id', 'name', x.value->>'name', 'rating', null, 'score', (x.value->>'percent')::numeric) order by x.ordinal)
          from jsonb_array_elements(r.report->'concepts') with ordinality as x(value, ordinal))
        end, '[]'::jsonb)
    ) order by r.submitted_at nulls last, r.title, r.module_id) as topics
    from reports r left join module_time mt on mt.user_id = r.student_id and mt.module_id = r.module_id
    group by r.student_id
  ),
  enrolled as (
    select e.student_id, jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name, c.id) as courses
    from public.course_enrollments e join public.courses c on c.id = e.course_id where e.status = 'enrolled' group by e.student_id
  ),
  spend as (
    select user_id, sum(cost_usd) as cost, count(*) as calls from public.ai_usage_events
    where (created_at at time zone 'UTC')::date >= start_day group by user_id
  )
  select jsonb_build_object(
    'days', window_days, 'generatedAt', now(),
    'students', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', coalesce(nullif(btrim(p.display_name), ''), p.email), 'email', p.email, 'code', rp.research_code,
        'courses', coalesce(en.courses, '[]'::jsonb),
        'firstAt', ac.first_at, 'lastAt', ac.last_at,
        'activeDays', coalesce(ac.days, 0), 'minutes', coalesce(ac.minutes, 0),
        'totalDays', coalesce(ac.total_days, 0), 'totalMinutes', coalesce(ac.total_minutes, 0),
        'appOpens', coalesce(ac.app_opens, 0), 'topicOpens', coalesce(ac.topic_opens, 0), 'reportViews', coalesce(ac.report_views, 0),
        'weeks', coalesce(w.weeks, '[]'::jsonb), 'daily', coalesce(d.days, '[]'::jsonb), 'topics', coalesce(t.topics, '[]'::jsonb),
        'aiCost', sp.cost, 'aiCalls', coalesce(sp.calls, 0)
      ) order by p.display_name, p.id), '[]'::jsonb)
      from pop join public.profiles p on p.id = pop.user_id
        join public.research_participants rp on rp.student_id = p.id
        left join activity ac on ac.user_id = p.id left join weeks w on w.user_id = p.id left join daily d on d.user_id = p.id
        left join topics t on t.student_id = p.id left join enrolled en on en.student_id = p.id left join spend sp on sp.user_id = p.id),
    -- Published topics, so students who have not started one can be listed.
    'modules', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'courseId', m.course_id, 'course', c.name, 'publishedAt', m.published_at,
        'concepts', (select coalesce(jsonb_agg(jsonb_build_object('id', x.value->>'id', 'name', x.value->>'name') order by x.ordinal), '[]'::jsonb)
          from jsonb_array_elements(m.document->'session'->'concepts') with ordinality as x(value, ordinal))
      ) order by c.name, m.published_at, m.id), '[]'::jsonb)
      from public.course_modules m join public.courses c on c.id = m.course_id
      where m.published_at is not null and (target_course is null or m.course_id = target_course))
  ) into result;
  return result;
end;
$$;

revoke all on function public.admin_research_students(integer, uuid) from public, anon, authenticated;
grant execute on function public.admin_research_students(integer, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
