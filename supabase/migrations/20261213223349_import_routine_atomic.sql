-- One transaction, including any missing private exercises. Never elevate callers.
create function public.import_routine_atomic(p_owner uuid, p_routine jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  rid uuid := (p_routine->>'id')::uuid;
  d jsonb;
  item jsonb;
  ex jsonb;
  s jsonb;
  eid uuid;
  warning text;
  result jsonb := '{}'::jsonb;
  replay boolean;
begin
  if owner_id is null or owner_id is distinct from p_owner then
    raise exception 'Account changed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_routine->'dayEntries') is distinct from 'array'
     or nullif(trim(p_routine->>'name'), '') is null then
    raise exception 'Invalid routine';
  end if;

  insert into public.routines(id, user_id, name, notes, is_active)
    values (rid, owner_id, p_routine->>'name', p_routine->>'notes', true)
    on conflict (id) do nothing;
  replay := not found;
  if replay and not exists (select 1 from public.routines where id = rid and user_id = owner_id) then
    raise exception 'Invalid import id';
  end if;

  for d in select value from jsonb_array_elements(p_routine->'dayEntries') loop
    if jsonb_typeof(d->'exercises') is distinct from 'array' then raise exception 'Invalid day'; end if;
    if not replay then
      insert into public.routine_days(id, routine_id, day_type, day_number, title, position)
      values ((d->>'id')::uuid, rid, d->>'dayType', (d->>'dayNumber')::int, d->>'title', (d->>'position')::int);
    end if;
    for item in select value from jsonb_array_elements(d->'exercises') loop
      ex := item->'exercise';
      if nullif(trim(ex->>'name'), '') is null or jsonb_typeof(ex->'sets') is distinct from 'array' then
        raise exception 'Invalid exercise';
      end if;
      warning := null;
      eid := null;
      if replay then
        select x.exercise_id into strict eid from public.routine_day_exercises x
          join public.routine_days rd on rd.id = x.routine_day_id
          where rd.routine_id = rid and rd.id = (d->>'id')::uuid and x.id = (item->>'id')::uuid;
      else
        if not coalesce((ex->>'isCustom')::boolean, false) then
          select id into eid from public.exercises where user_id is null and id::text = lower(ex->>'id');
          if eid is null then
            select id into eid from public.exercises
              where user_id is null and lower(name) = lower(ex->>'name') order by id limit 1;
            warning := 'matchedByName';
          end if;
        end if;
        if eid is null then
          select id into eid from public.exercises
            where user_id = owner_id and lower(name) = lower(ex->>'name') order by id limit 1;
          warning := 'customReused';
        end if;
        if eid is null then
          insert into public.exercises(user_id, name, description, muscle_group_id, equipment, image_key)
          values (owner_id, ex->>'name', ex->>'description',
            (select id from public.muscle_groups where code = ex->>'muscleGroupCode'),
            ex->>'equipment', ex->>'imageKey') returning id into eid;
          warning := 'customCreated';
        end if;
        insert into public.routine_day_exercises(id, routine_day_id, exercise_id, position, rest_seconds, notes, measure_unit, load_type)
        values ((item->>'id')::uuid, (d->>'id')::uuid, eid, (item->>'position')::int,
          (item->>'restSeconds')::int, item->>'notes', ex->>'measureUnit', ex->>'loadType');
        for s in select value from jsonb_array_elements(ex->'sets') loop
          insert into public.exercise_sets(routine_day_exercise_id, set_number, reps, weight, duration_minutes, duration_seconds, target_type)
          values ((item->>'id')::uuid, (s->>'setNumber')::int, (s->>'reps')::numeric, (s->>'weight')::numeric,
            (s->>'durationMinutes')::numeric, (s->>'durationSeconds')::numeric, s->>'targetType');
        end loop;
      end if;
      result := result || jsonb_build_object(item->>'id', jsonb_build_object('id', eid, 'warning', warning,
        'custom', exists(select 1 from public.exercises where id = eid and user_id = owner_id)));
    end loop;
  end loop;
  return result;
end;
$$;
revoke execute on function public.import_routine_atomic(uuid,jsonb) from public, anon;
grant execute on function public.import_routine_atomic(uuid,jsonb) to authenticated;
