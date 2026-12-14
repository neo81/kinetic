-- Run against a disposable migrated database with one test profile.
begin;
select set_config('request.jwt.claim.sub', (select id::text from public.profiles limit 1), true);
set local role authenticated;
do $$
declare
  owner_id uuid := auth.uid();
  rid uuid := gen_random_uuid();
  item_id uuid := gen_random_uuid();
  label text := 'Test ' || rid;
  payload jsonb := jsonb_build_object('id', rid, 'name', label,
    'dayEntries', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
      'dayType', 'weekday', 'dayNumber', 1, 'title', 'Test', 'position', 1,
      'exercises', jsonb_build_array(jsonb_build_object('id', item_id, 'position', 1,
        'exercise', jsonb_build_object('name', label, 'isCustom', true,
          'measureUnit', 'kg', 'loadType', 'external',
          'sets', '[{"setNumber":1,"reps":10,"weight":20,"targetType":"fixed_reps"},
                    {"setNumber":2,"reps":10,"weight":"invalid","targetType":"fixed_reps"}]'::jsonb))))));
  first_result jsonb;
  second_result jsonb;
begin
  if owner_id is null then raise exception 'Fixture profile missing'; end if;
  begin
    perform public.import_routine_atomic(owner_id, payload);
    raise exception 'Expected invalid weight';
  exception when invalid_text_representation then null;
  end;
  if exists(select 1 from public.routines where id = rid)
     or exists(select 1 from public.exercises where user_id = owner_id and name = label) then
    raise exception 'Partial import';
  end if;
  payload := jsonb_set(payload, '{dayEntries,0,exercises,0,exercise,sets,1,weight}', '30');
  first_result := public.import_routine_atomic(owner_id, payload);
  second_result := public.import_routine_atomic(owner_id, payload);
  if first_result->item_id::text->>'id' is distinct from second_result->item_id::text->>'id'
     or (select count(*) from public.exercise_sets where routine_day_exercise_id = item_id) <> 2
     or (select count(*) from public.exercises where user_id = owner_id and name = label) <> 1 then
    raise exception 'Invalid retry';
  end if;
end;
$$;
rollback;
