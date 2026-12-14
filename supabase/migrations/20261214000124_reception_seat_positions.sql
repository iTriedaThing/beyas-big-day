-- Sparse seat number -> clockwise ten-thousandths of the perimeter from top center.
-- Keep the existing seating lock, revision, retry receipt and feature permissions.
alter table public.seating_units add column seat_positions jsonb not null default '{}';

create or replace function private.reception_layout_fields(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when private.can_view_reception_layout(w) then jsonb_build_object('reception_layout',jsonb_build_object(
    'revision',coalesce((select max(c.revision) from public.reception_layout_changes c where c.wedding_id=w),0),
    'room',coalesce((select jsonb_build_object('width',r.width,'height',r.height)
      from private.reception_room_sizes r where r.wedding_id=w),jsonb_build_object('width',1448,'height',788)),
    'minimum_table_capacity',0,
    'seat_positions',coalesce((select jsonb_object_agg(u.id,u.seat_positions)
      from public.seating_units u where u.wedding_id=w and u.is_active and u.event='reception'
        and u.seat_positions <> '{}'::jsonb),'{}'::jsonb),
    'positions',coalesce((select jsonb_object_agg(u.id,jsonb_build_object('x',p.x,'y',p.y))
      from public.seating_units u join private.reception_table_positions p on p.unit_id=u.id
      where u.wedding_id=w and u.event='reception' and u.is_active),'{}'::jsonb)
  )) else '{}'::jsonb end;
$$;

create or replace function private.apply_seating(w uuid, plan text, expected bigint, request_id uuid, command jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  action text := command->>'action';
  unit public.seating_units;
  offsets jsonb;
  target uuid := (command->>'unit_id')::uuid;
  revision_now bigint;
  n integer; next_position integer; sequence_no integer; new_label text;
  capacity_new integer := (command->>'capacity')::int;
  place integer := (command->>'position')::int;
  seat_no integer := (command->>'seat')::int;
  members uuid[]; person uuid := (command->>'guest_id')::uuid;
  numbered_guest uuid := (command->>'number_guest_id')::uuid;
begin
  perform private.lock_wedding_feature(w,'seating',
    case when action='delete' then 'delete'::private.feature_permission else 'edit'::private.feature_permission end);
  if action in ('assign','number') and private.feature_permission_for(w,'guests') < 'view' then
    raise exception 'Guest list access required for named assignments' using errcode='42501';
  end if;
  if plan is null or plan not in ('ceremony','reception') or request_id is null then raise exception 'Invalid seating request'; end if;
  if exists(select from public.seating_changes c where c.wedding_id=w and c.event=plan and c.request_id=apply_seating.request_id) then return; end if;
  select coalesce(max(revision),0) into revision_now from public.seating_changes where wedding_id=w and event=plan;
  if expected is distinct from revision_now then raise exception 'The seating plan changed. Refresh and reopen it before saving.'; end if;
  if target is not null then
    select * into unit from public.seating_units where is_active and wedding_id=w and event=plan and id=target;
    if not found then raise exception 'Row or table unavailable'; end if;
  end if;
  if action='add' then
    n := (command->>'quantity')::int;
    if n is null or n not between 1 and 200 then raise exception 'Add between 1 and 200 at a time'; end if;
    select coalesce(max(position),0)+1 into next_position from public.seating_units where is_active and wedding_id=w and event=plan;
    sequence_no := next_position;
    for idx in 1..n loop
      loop
        new_label := case plan when 'ceremony' then 'Row ' else 'Table ' end || sequence_no;
        sequence_no := sequence_no+1;
        exit when not exists(select from public.seating_units where is_active and wedding_id=w and event=plan and label=new_label);
      end loop;
      insert into public.seating_units(wedding_id,event,label,capacity,shape,position,reserved)
      values(w,plan,new_label,capacity_new,command->>'shape',next_position+idx-1,coalesce((command->>'reserved')::boolean,false));
    end loop;
  elsif action='edit' and target is not null then
    if capacity_new < (select count(*) from public.seating_placements where unit_id=target)
       or exists(select from public.seating_placements where unit_id=target and seat>capacity_new)
    then raise exception 'Move guests or clear higher seat numbers before reducing capacity'; end if;
    select count(*) into n from public.seating_units where is_active and wedding_id=w and event=plan;
    if place is null or place not between 1 and n then raise exception 'Choose a position in the plan'; end if;
    update public.seating_units set position=position+case when place<unit.position then 1 else -1 end
    where is_active and wedding_id=w and event=plan and id<>target and position between least(place,unit.position) and greatest(place,unit.position);
    -- Older clients preserve positions on rename and reorder.
    offsets := coalesce(command->'seat_positions',
      case when capacity_new=unit.capacity then unit.seat_positions else '{}'::jsonb end);
    if jsonb_typeof(offsets)<>'object' or octet_length(offsets::text)>1024 then
      raise exception 'Invalid seat positions';
    end if;
    if offsets <> '{}'::jsonb and (plan<>'reception' or capacity_new not between 1 and 32 or exists(
      select from jsonb_each(offsets) p where
        case when p.key ~ '^[1-9][0-9]?$' then p.key::int>capacity_new else true end
        or jsonb_typeof(p.value)<>'number' or p.value::text !~ '^[0-9]{1,4}$'
    )) then raise exception 'Invalid seat positions'; end if;
    update public.seating_units set seat_positions=offsets,position=place,label=trim(command->>'label'),capacity=capacity_new,
      shape=command->>'shape',reserved=coalesce((command->>'reserved')::boolean,false) where id=target;
  elsif action='delete' and target is not null then
    perform private.archive_record('seating_units',target,unit.version);
    update public.seating_changes c set request_id=apply_seating.request_id
      where c.wedding_id=w and c.event=plan and c.revision=revision_now+1;
    return;
  elsif action='assign' then
    select array_agg(g.id) into members from public.guests g join public.invitations i on i.id=g.invitation_id
    where g.wedding_id=w and i.id=(command->>'household_id')::uuid and g.is_active and i.is_active
      and g.rsvp<>'no' and (person is null or g.id=person);
    if members is null then raise exception 'Choose an active household or guest'; end if;
    if person is not null and not coalesce((command->>'split')::boolean,false) then raise exception 'Choose Split household to move one person'; end if;
    if target is not null and unit.capacity < cardinality(members)+(select count(*) from public.seating_placements where unit_id=target and not (guest_id=any(members)))
    then raise exception 'This group needs more open seats. The previous assignments have been kept.'; end if;
    delete from private.held_seats where wedding_id=w and event=plan and guest_id=any(members);
    -- Preserve numbered seats of household members already at the destination.
    delete from public.seating_placements where wedding_id=w and event=plan and guest_id=any(members) and unit_id is distinct from target;
    if target is not null then
      insert into public.seating_placements(wedding_id,event,unit_id,guest_id)
      select w,plan,target,unnest(members) on conflict(wedding_id,event,guest_id) do nothing;
    end if;
    if seat_no is not null then
      if target is null or numbered_guest is null or not (numbered_guest=any(members)) then
        raise exception 'Choose a guest from this household for the numbered seat';
      end if;
    end if;
  elsif action='number' and target is not null then
    numbered_guest := person;
  else raise exception 'Unsupported seating change';
  end if;
  if action='number' or (action='assign' and seat_no is not null) then
    if seat_no is not null and (seat_no not between 1 and unit.capacity or exists(
      select from public.seating_placements where unit_id=target and seat=seat_no and guest_id<>numbered_guest))
    then raise exception 'Choose an available seat within capacity'; end if;
    update public.seating_placements set seat=seat_no where unit_id=target and guest_id=numbered_guest;
    if not found then raise exception 'Assign this guest to the row or table first'; end if;
  end if;
  insert into public.seating_changes values(w,plan,revision_now+1,request_id);
end $$;
