create or replace function public.last_exercise_sets(p_ids uuid[])
returns table (exercise_id uuid, ended_at timestamptz, set_number integer, reps numeric, weight numeric,
  minutes numeric, seconds numeric, bodyweight boolean)
language sql stable security invoker set search_path = ''
as $$
  with latest as (
    select distinct on (e.exercise_id) e.exercise_id, s.ended_at, e.id
    from public.routine_sessions s
    join public.session_day_logs d on d.session_id = s.id
    join public.session_exercise_logs e on e.session_day_log_id = d.id
    where s.user_id = (select auth.uid()) and s.status = 'completed' and s.ended_at is not null
      and e.exercise_id = any(p_ids)
      and exists (select 1 from public.session_set_logs l where l.session_exercise_log_id = e.id and l.completed)
    order by e.exercise_id, s.ended_at desc, s.id desc, e.position desc nulls last, e.id desc
  )
  select x.exercise_id, x.ended_at::timestamptz, l.set_number::integer, l.reps::numeric, l.weight::numeric,
    l.duration_minutes::numeric, l.duration_seconds::numeric, l.load_type = 'bodyweight'
  from latest x join public.session_set_logs l on l.session_exercise_log_id = x.id
  where l.completed order by x.exercise_id, l.set_number
$$;
revoke execute on function public.last_exercise_sets(uuid[]) from public, anon;
grant execute on function public.last_exercise_sets(uuid[]) to authenticated;
