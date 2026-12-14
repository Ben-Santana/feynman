begin;

-- Personal topics earn points too. They have no module, so their awards are
-- kept under the session id; a new personal session is a new topic.
create or replace function public.award_rubric_points(actor_id uuid, target_session uuid, award_keys text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare target_topic uuid := coalesce(public.scored_topic_module(actor_id, target_session), target_session); result jsonb;
begin
  -- A course topic already paid as a whole is not paid again.
  if exists(select 1 from public.point_awards
    where student_id = actor_id and module_id = target_topic and source = 'topic') then return '[]'::jsonb; end if;
  with added as (
    insert into public.point_awards(student_id,module_id,source,points)
      select actor_id, target_topic, key, case split_part(key, ':', 1) when 'item' then 10 when 'level' then 20 else 50 end
        from unnest(award_keys) key where split_part(key, ':', 1) in ('item','level','concept')
      on conflict do nothing returning source, points
  ) select coalesce(jsonb_agg(jsonb_build_object('kind', split_part(source, ':', 1), 'points', points)), '[]'::jsonb) into result from added;
  return result;
end;
$$;

notify pgrst, 'reload schema';
commit;
