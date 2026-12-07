-- Room dimensions and table positions use the same logical units as reception-floor.js.
create table private.reception_room_sizes (
  wedding_id uuid primary key references public.weddings(id) on delete cascade,
  width integer not null check (width between 312 and 1000284),
  height integer not null check (height between 396 and 1000368)
);

alter table public.seating_units drop constraint seating_units_capacity_check,
  add constraint seating_units_capacity_check check (capacity >= 0 and (event='reception' or capacity > 0));

alter table private.reception_room_sizes enable row level security;
revoke all on private.reception_room_sizes from public,anon,authenticated;

-- Preserve the room visible before the update. Archived positions grow it if restored.
insert into private.reception_room_sizes(wedding_id,width,height)
select u.wedding_id,greatest(1448,max(p.x)+284),greatest(788,max(p.y)+368)
from private.reception_table_positions p
join public.seating_units u on u.id=p.unit_id
where u.event='reception' and u.is_active
group by u.wedding_id;

create function private.keep_reception_room_size(w uuid, room_width integer, room_height integer)
returns void language sql set search_path='' as $$
  insert into private.reception_room_sizes as room(wedding_id,width,height)
  values(w,greatest(1448,room_width),greatest(788,room_height))
  on conflict (wedding_id) do update
    set width=greatest(room.width,room_width),height=greatest(room.height,room_height)
    where room.width<room_width or room.height<room_height;
$$;

create function private.keep_room_for_reception_position() returns trigger
language plpgsql set search_path='' as $$
declare
  w uuid;
  gap integer := case when tg_op='INSERT' then 28 else 0 end;
begin
  select wedding_id into strict w from public.seating_units where id=new.unit_id;
  -- New grid slots include their trailing gap. A move to the room boundary fits as-is.
  perform private.keep_reception_room_size(w,new.x+256+gap,new.y+340+gap);
  return new;
end $$;

revoke all on function private.keep_reception_room_size(uuid,integer,integer),
  private.keep_room_for_reception_position() from public,anon,authenticated;

create trigger keep_room_for_reception_position
after insert or update of x,y on private.reception_table_positions
for each row execute function private.keep_room_for_reception_position();

-- A table restored after a deliberate trim brings its saved position back with it.
create function private.keep_room_for_restored_reception_table() returns trigger
language plpgsql set search_path='' as $$
begin
  perform private.keep_reception_room_size(new.wedding_id,p.x+256,p.y+340)
  from private.reception_table_positions p where p.unit_id=new.id;
  return new;
end $$;
revoke all on function private.keep_room_for_restored_reception_table() from public,anon,authenticated;

create trigger keep_room_for_restored_reception_table
before update of is_active on public.seating_units
for each row when (new.event='reception' and new.is_active and not old.is_active)
execute function private.keep_room_for_restored_reception_table();

create or replace function private.reception_layout_fields(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when private.can_view_reception_layout(w) then jsonb_build_object('reception_layout',jsonb_build_object(
    'revision',coalesce((select max(c.revision) from public.reception_layout_changes c where c.wedding_id=w),0),
    'room',coalesce((select jsonb_build_object('width',r.width,'height',r.height)
      from private.reception_room_sizes r where r.wedding_id=w),jsonb_build_object('width',1448,'height',788)),
    'minimum_table_capacity',0,
    'positions',coalesce((select jsonb_object_agg(u.id,jsonb_build_object('x',p.x,'y',p.y))
      from public.seating_units u join private.reception_table_positions p on p.unit_id=u.id
      where u.wedding_id=w and u.event='reception' and u.is_active),'{}'::jsonb)
  )) else '{}'::jsonb end;
$$;

create function private.resize_reception_room(w uuid, expected bigint, request_id uuid, size_change text)
returns void language plpgsql security definer set search_path='' as $$
declare
  revision_now bigint;
  room_width integer;
  room_height integer;
  next_width integer;
  next_height integer;
  occupied_width integer;
  occupied_height integer;
begin
  perform private.lock_wedding_feature(w,'seating','edit');
  if request_id is null or size_change is null or size_change not in ('wider','deeper','narrower','shallower') then
    raise exception 'Choose how to resize the floor plan';
  end if;
  if exists(select from public.reception_layout_changes c
    where c.wedding_id=w and c.request_id=resize_reception_room.request_id) then return; end if;
  select coalesce(max(c.revision),0) into revision_now from public.reception_layout_changes c where c.wedding_id=w;
  if expected is distinct from revision_now then
    raise exception 'The floor plan changed. Refresh and resize the room again.';
  end if;
  select r.width,r.height into room_width,room_height from private.reception_room_sizes r where r.wedding_id=w;
  room_width := coalesce(room_width,1448);
  room_height := coalesce(room_height,788);

  if size_change in ('narrower','shallower') then
    select greatest(312,max(p.x)+256),greatest(396,max(p.y)+340) into occupied_width,occupied_height
    from private.reception_table_positions p join public.seating_units u on u.id=p.unit_id
    where u.wedding_id=w and u.event='reception' and u.is_active;
  end if;

  -- Change one edge by up to two standard table slots without clipping tables.
  next_width := case size_change when 'wider' then least(room_width+568,1000284)
    when 'narrower' then greatest(room_width-568,occupied_width) else room_width end;
  next_height := case size_change when 'deeper' then least(room_height+736,1000368)
    when 'shallower' then greatest(room_height-736,occupied_height) else room_height end;
  if (next_width,next_height)=(room_width,room_height) then
    raise exception 'The floor plan has reached its limit for this change';
  end if;
  insert into private.reception_room_sizes(wedding_id,width,height) values(w,next_width,next_height)
  on conflict (wedding_id) do update set width=excluded.width,height=excluded.height;
  insert into public.reception_layout_changes values(w,revision_now+1,request_id);
end $$;

create function public.resize_reception_room(w uuid, expected bigint, request_id uuid, size_change text)
returns void language sql security invoker set search_path='' as $$
  select private.resize_reception_room(w,expected,request_id,size_change);
$$;

revoke all on function private.resize_reception_room(uuid,bigint,uuid,text),
  public.resize_reception_room(uuid,bigint,uuid,text) from public,anon,authenticated;
grant execute on function private.resize_reception_room(uuid,bigint,uuid,text),
  public.resize_reception_room(uuid,bigint,uuid,text) to authenticated;
