-- Existing track and vendor_id remain the primary choices for older clients.
alter table public.itinerary_items
  add column custom_track text check (custom_track=trim(custom_track) and length(custom_track) between 1 and 100),
  add column extra_vendor_ids uuid[] not null default '{}';

create function private.guard_activity_links() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and new.extra_vendor_ids is not distinct from old.extra_vendor_ids
    and new.vendor_id is not distinct from old.vendor_id then return new; end if;
  if new.vendor_id=any(new.extra_vendor_ids) or cardinality(new.extra_vendor_ids)<>(
    select count(*) from public.vendors v where v.wedding_id=new.wedding_id
      and v.id=any(new.extra_vendor_ids) and (v.is_active or (tg_op='UPDATE' and v.id=any(old.extra_vendor_ids)))
  ) then raise exception 'Related vendor is unavailable' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function private.guard_activity_links() from public,anon,authenticated;
create trigger activity_links before insert or update on public.itinerary_items
  for each row execute function private.guard_activity_links();

-- Archive hides vendors through the snapshot, so restoring a vendor retains its links.
-- Permanent deletion follows the same edit permission as the primary vendor FK.
create function private.purge_activity_vendor() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select from public.itinerary_items where wedding_id=old.wedding_id and old.id=any(extra_vendor_ids)) then
    if private.feature_permission_for(old.wedding_id,'itinerary') < 'edit' then
      raise exception 'Itinerary edit required' using errcode='42501';
    end if;
    update public.itinerary_items set extra_vendor_ids=array_remove(extra_vendor_ids,old.id)
      where wedding_id=old.wedding_id and old.id=any(extra_vendor_ids);
  end if;
  return old;
end $$;
revoke all on function private.purge_activity_vendor() from public,anon,authenticated;
create trigger purge_activity_vendor after delete on public.vendors
  for each row execute function private.purge_activity_vendor();

-- Keep existing feature checks, field validation and optimistic concurrency for all other writes.
alter function private.save_planning_record(uuid,text,uuid,integer,jsonb) rename to save_before_activity_choices;
revoke all on function private.save_before_activity_choices(uuid,text,uuid,integer,jsonb) from public,anon,authenticated;
create function private.save_planning_record(w uuid,kind text,record_id uuid,expected integer,changes jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  current_item public.itinerary_items;
  proposed public.itinerary_items;
begin
  if kind is distinct from 'itinerary_items' or not (changes ?| array['custom_track','extra_vendor_ids']) then
    perform private.save_before_activity_choices(w,kind,record_id,expected,changes);
    return;
  end if;
  perform private.lock_wedding_feature(w,'itinerary','edit');
  if record_id is null or jsonb_typeof(changes) is distinct from 'object'
    or changes - array['title','track','custom_track','start_time','end_time','day_offset','location','notes','vendor_id','extra_vendor_ids'] <> '{}'::jsonb
    then raise exception 'Invalid activity fields'; end if;
  if changes ?| array['vendor_id','extra_vendor_ids'] and private.feature_permission_for(w,'vendors')<'view'
    then raise exception 'Related vendor is unavailable' using errcode='42501'; end if;
  select * into current_item from public.itinerary_items where wedding_id=w and id=record_id and is_active for update;
  proposed:=jsonb_populate_record(current_item,changes);
  if changes->>'vendor_id' is not null and not exists (
    select from public.vendors where wedding_id=w and id=proposed.vendor_id and is_active
  ) then raise exception 'Related vendor is unavailable' using errcode='42501'; end if;
  if current_item.id is not null then
    if current_item is not distinct from proposed then return; end if;
    if expected is distinct from current_item.version then raise exception 'The record changed. Refresh and review.'; end if;
    update public.itinerary_items set title=proposed.title,track=proposed.track,custom_track=proposed.custom_track,
      start_time=proposed.start_time,end_time=proposed.end_time,day_offset=proposed.day_offset,
      location=proposed.location,notes=proposed.notes,vendor_id=proposed.vendor_id,extra_vendor_ids=proposed.extra_vendor_ids
    where wedding_id=w and id=record_id;
  elsif expected is null then
    insert into public.itinerary_items(id,wedding_id,title,track,custom_track,start_time,end_time,day_offset,location,notes,vendor_id,extra_vendor_ids)
    values(record_id,w,proposed.title,proposed.track,proposed.custom_track,proposed.start_time,proposed.end_time,
      coalesce(proposed.day_offset,0),coalesce(proposed.location,''),coalesce(proposed.notes,''),proposed.vendor_id,coalesce(proposed.extra_vendor_ids,'{}'));
  else raise exception 'Record unavailable' using errcode='42501';
  end if;
end $$;
revoke all on function private.save_planning_record(uuid,text,uuid,integer,jsonb) from public,anon;
grant execute on function private.save_planning_record(uuid,text,uuid,integer,jsonb) to authenticated;

alter function private.shared_planner_snapshot(uuid) rename to snapshot_before_activity_choices;
revoke all on function private.snapshot_before_activity_choices(uuid) from public,anon,authenticated;
create function private.shared_planner_snapshot(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  doc jsonb:=private.snapshot_before_activity_choices(w);
begin
  if doc is null or not (doc ? 'itinerary_items') then return doc; end if;
  return doc || jsonb_build_object(
    'itinerary_partners',array(select display_name from public.wedding_members
      where wedding_id=w and is_owner and is_active order by display_name,user_id limit 2),
    'itinerary_items',coalesce((
      select jsonb_agg(entry || jsonb_build_object('custom_track',i.custom_track)
        || case when doc ? 'vendors' then jsonb_build_object('extra_vendor_ids',
          array(select v.id from public.vendors v where v.wedding_id=w and v.is_active and v.id=any(i.extra_vendor_ids)))
          else '{}'::jsonb end order by ord)
      from jsonb_array_elements(doc->'itinerary_items') with ordinality as items(entry,ord)
      join public.itinerary_items i on i.wedding_id=w and i.id=(entry->>'id')::uuid
    ),'[]'::jsonb));
end $$;
revoke all on function private.shared_planner_snapshot(uuid) from public,anon;
grant execute on function private.shared_planner_snapshot(uuid) to authenticated;
