begin;

-- Points are now earned as a topic is worked through: one award per rubric
-- item, per finished level and per finished concept. source is 'topic' for the
-- older whole-topic awards, which are kept.
alter table public.point_awards add column source text not null default 'topic';
alter table public.point_awards drop constraint point_awards_pkey;
alter table public.point_awards add primary key(student_id,module_id,source);

drop trigger award_completed_topic on public.topic_report_snapshots;
drop function public.award_topic_points();

-- award_keys are 'item:<goal id>', 'level:<concept id>:<level>' and
-- 'concept:<concept id>', worked out by the backend from recorded assessments.
-- Returns only the awards that are new. Personal sessions have no module and
-- earn nothing, and a topic already paid as a whole is not paid again.
create function public.award_rubric_points(actor_id uuid, target_session uuid, award_keys text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare target_module uuid := public.scored_topic_module(actor_id, target_session); result jsonb;
begin
  if target_module is null or exists(select 1 from public.point_awards
    where student_id = actor_id and module_id = target_module and source = 'topic') then return '[]'::jsonb; end if;
  with added as (
    insert into public.point_awards(student_id,module_id,source,points)
      select actor_id, target_module, key, case split_part(key, ':', 1) when 'item' then 10 when 'level' then 20 else 50 end
        from unnest(award_keys) key where split_part(key, ':', 1) in ('item','level','concept')
      on conflict do nothing returning source, points
  ) select coalesce(jsonb_agg(jsonb_build_object('kind', split_part(source, ':', 1), 'points', points)), '[]'::jsonb) into result from added;
  return result;
end;
$$;
revoke all on function public.award_rubric_points(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.award_rubric_points(uuid, uuid, text[]) to service_role;

notify pgrst, 'reload schema';
commit;
