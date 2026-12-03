-- Positions follow existing reception tables through Archive and disappear on purge.
create table private.reception_table_positions (
  unit_id uuid primary key references public.seating_units(id) on delete cascade,
  x integer not null check (x between 0 and 1000000),
  y integer not null check (y between 0 and 1000000)
);

-- A separate revision prevents moving a table from invalidating an in-progress seat assignment.
create table public.reception_layout_changes (
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  revision bigint not null,
  request_id uuid not null,
  primary key(wedding_id,revision),
  unique(wedding_id,request_id)
);

alter table private.reception_table_positions enable row level security;
alter table public.reception_layout_changes enable row level security;
revoke all on private.reception_table_positions, public.reception_layout_changes from public,anon,authenticated;
grant select on public.reception_layout_changes to authenticated;

-- Use the same initial slot dimensions as the browser. Persist every initial position
-- so moving or reordering a table cannot shift the rest of the room.
insert into private.reception_table_positions(unit_id,x,y)
select id,28+(slot%5)*284,28+(slot/5)*368
from (
  select id,row_number() over(partition by wedding_id order by position,id)-1 as slot
  from public.seating_units where event='reception' and is_active
) units;

create function private.initialize_reception_position() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.event<>'reception' or not new.is_active or exists(
    select from private.reception_table_positions where unit_id=new.id
  ) then return new; end if;
  with occupied as materialized (
    select p.x,p.y from private.reception_table_positions p
    join public.seating_units u on u.id=p.unit_id
    where u.wedding_id=new.wedding_id and u.event='reception' and u.is_active
  ), slots as (
    -- Each positioned table can cover at most four slots of the default grid.
    select slot,28+(slot%5)*284 as x,28+(slot/5)*368 as y
    from generate_series(0,(select count(*)*4 from occupied)) slot
  )
  insert into private.reception_table_positions(unit_id,x,y)
  select new.id,s.x,s.y from slots s
  where not exists(select from occupied p where abs(p.x-s.x)<256 and abs(p.y-s.y)<340)
  order by s.slot limit 1;
  return new;
end $$;
revoke all on function private.initialize_reception_position() from public,anon,authenticated;
create trigger initialize_reception_position
after insert or update of is_active on public.seating_units
for each row execute function private.initialize_reception_position();

create function private.can_view_reception_layout(w uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.feature_permission_for(w,'seating') >= 'view';
$$;

revoke all on function private.can_view_reception_layout(uuid) from public,anon,authenticated;
grant execute on function private.can_view_reception_layout(uuid) to authenticated;

create policy reception_layout_view on public.reception_layout_changes for select to authenticated
  using(private.can_view_reception_layout(wedding_id));

do $$ begin
  if exists(select from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.reception_layout_changes;
  end if;
end $$;

create function private.reception_layout_fields(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when private.can_view_reception_layout(w) then jsonb_build_object('reception_layout',jsonb_build_object(
    'revision',coalesce((select max(c.revision) from public.reception_layout_changes c where c.wedding_id=w),0),
    'positions',coalesce((select jsonb_object_agg(u.id,jsonb_build_object('x',p.x,'y',p.y))
      from public.seating_units u join private.reception_table_positions p on p.unit_id=u.id
      where u.wedding_id=w and u.event='reception' and u.is_active),'{}'::jsonb)
  )) else '{}'::jsonb end;
$$;
revoke all on function private.reception_layout_fields(uuid) from public,anon,authenticated;
grant execute on function private.reception_layout_fields(uuid) to authenticated;

alter function public.budget_snapshot(uuid) rename to pre_reception_layout_snapshot;
alter function public.pre_reception_layout_snapshot(uuid) set schema private;
create function public.budget_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.pre_reception_layout_snapshot(w) || private.reception_layout_fields(w);
$$;
create or replace function public.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.shared_planner_snapshot(w) || private.reception_layout_fields(w);
$$;
revoke all on function private.pre_reception_layout_snapshot(uuid), public.budget_snapshot(uuid),
  public.shared_planner_snapshot(uuid) from public,anon,authenticated;
grant execute on function private.pre_reception_layout_snapshot(uuid), public.budget_snapshot(uuid),
  public.shared_planner_snapshot(uuid) to authenticated;

create function private.change_reception_layout(w uuid, expected bigint, request_id uuid, unit_id uuid, x integer, y integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  revision_now bigint;
begin
  perform private.lock_wedding_feature(w,'seating','edit');
  if request_id is null or x is null or y is null or x not between 0 and 1000000 or y not between 0 and 1000000 then
    raise exception 'Choose a position within the reception room';
  end if;
  if exists(select from public.reception_layout_changes c
    where c.wedding_id=w and c.request_id=change_reception_layout.request_id) then return; end if;
  select coalesce(max(c.revision),0) into revision_now from public.reception_layout_changes c where c.wedding_id=w;
  if expected is distinct from revision_now then
    raise exception 'The floor plan changed. Refresh and move the table again.';
  end if;
  if not exists(select from public.seating_units u where u.wedding_id=w and u.id=unit_id
    and u.event='reception' and u.is_active) then
    raise exception 'This reception table is unavailable. Refresh and try again.';
  end if;
  insert into private.reception_table_positions as p values(unit_id,x,y)
  on conflict on constraint reception_table_positions_pkey do update set x=excluded.x,y=excluded.y;
  insert into public.reception_layout_changes values(w,revision_now+1,request_id);
end $$;

create function public.change_reception_layout(w uuid, expected bigint, request_id uuid, unit_id uuid, x integer, y integer)
returns void language sql security invoker set search_path='' as $$
  select private.change_reception_layout(w,expected,request_id,unit_id,x,y);
$$;
revoke all on function private.change_reception_layout(uuid,bigint,uuid,uuid,integer,integer),
  public.change_reception_layout(uuid,bigint,uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function private.change_reception_layout(uuid,bigint,uuid,uuid,integer,integer),
  public.change_reception_layout(uuid,bigint,uuid,uuid,integer,integer) to authenticated;
