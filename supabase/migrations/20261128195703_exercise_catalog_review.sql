alter table public.exercises alter column muscle_group_id drop not null,
  add column image_key text check (image_key in ('abdomen','abductores','aductores','antebrazo','biceps','cuadriceps','dorsales','gluteos','hombros','isquiotibiales','lumbares','oblicuos','pantorrillas','pectorales','trapecio','triceps')),
  add column catalog_suggested boolean not null default false,
  add column search_aliases text[] not null default '{}';

create schema if not exists kinetic_review;
revoke all on schema kinetic_review from public, anon;
grant usage on schema kinetic_review to authenticated;
create table kinetic_review.reviewers(user_id uuid primary key references auth.users(id) on delete cascade);
alter table kinetic_review.reviewers enable row level security;
insert into kinetic_review.reviewers select id from auth.users where id='3e7b6247-bdb4-42ee-9834-14998061dac8';

create function kinetic_review.inbox() returns jsonb language sql stable security definer set search_path='' as $$
  select case when exists(select 1 from kinetic_review.reviewers where user_id=auth.uid())
  then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'equipment',e.equipment,'image_key',e.image_key,'group_code',g.code) order by e.created_at)
    from public.exercises e left join public.muscle_groups g on g.id=e.muscle_group_id
    where e.catalog_suggested and e.user_id is not null and e.is_active),'[]'::jsonb) end
$$;
create function public.catalog_review_inbox() returns jsonb language sql stable security invoker set search_path='' as $$select kinetic_review.inbox()$$;

create function kinetic_review.resolve(p_id uuid,p_action text,p_target uuid) returns void language plpgsql security definer set search_path='' as $$
declare source public.exercises%rowtype;
begin
  if not exists(select 1 from kinetic_review.reviewers where user_id=auth.uid()) then raise insufficient_privilege; end if;
  select * into strict source from public.exercises where id=p_id and catalog_suggested and is_active and user_id is not null for update;
  if p_action='publish' then
    update public.exercises set user_id=null,catalog_suggested=false,search_aliases='{}' where id=p_id;
  elsif p_action='alias' then
    update public.exercises set search_aliases=array_append(array_remove(search_aliases,source.name),source.name)
      where id=p_target and is_active and user_id is null;
    if not found then raise exception 'Invalid catalog target'; end if;
    update public.exercises set is_active=false,catalog_suggested=false where id=p_id;
  elsif p_action='personal' then
    update public.exercises set catalog_suggested=false where id=p_id;
  else raise exception 'Unknown review action'; end if;
end $$;
create function public.resolve_catalog_review(p_id uuid,p_action text,p_target uuid default null)
returns void language sql security invoker set search_path='' as $$select kinetic_review.resolve(p_id,p_action,p_target)$$;
revoke all on function kinetic_review.inbox(), kinetic_review.resolve(uuid,text,uuid), public.catalog_review_inbox(), public.resolve_catalog_review(uuid,text,uuid) from public,anon;
grant execute on function kinetic_review.inbox(), kinetic_review.resolve(uuid,text,uuid), public.catalog_review_inbox(), public.resolve_catalog_review(uuid,text,uuid) to authenticated;
create index exercises_pending_catalog_idx on public.exercises(created_at) where catalog_suggested and is_active and user_id is not null;
