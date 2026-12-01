-- Run the ownership backfill once, at the feature-permissions cutover.
update public.wedding_members set is_owner = true where not is_owner;

create type private.wedding_feature as enum (
  'budget', 'vendors', 'guests', 'planning', 'schedule',
  'moodboard', 'itinerary', 'menu', 'archive', 'seating'
);

-- Enum order defines inheritance. Store no row for 'none'.
create type private.feature_permission as enum ('none', 'view', 'edit', 'delete', 'manage');

create table private.wedding_feature_grants (
  wedding_id uuid not null,
  user_id uuid not null,
  feature private.wedding_feature not null,
  permission private.feature_permission not null check (permission > 'none'),
  primary key (wedding_id, user_id, feature),
  foreign key (wedding_id, user_id)
    references public.wedding_members (wedding_id, user_id) on delete cascade
);

alter table private.wedding_feature_grants enable row level security;
revoke all on private.wedding_feature_grants from public, anon, authenticated;

-- Called by trusted SQL entry points. Identity always comes from the session.
create function private.feature_permission_for(w uuid, selected_feature private.wedding_feature)
returns private.feature_permission
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when member.is_owner then 'manage'::private.feature_permission
                else grant_row.permission end
    from public.wedding_members member
    left join private.wedding_feature_grants grant_row
      on grant_row.wedding_id = member.wedding_id and grant_row.user_id = member.user_id
      and grant_row.feature = selected_feature
    where member.wedding_id = w and member.user_id = auth.uid() and selected_feature is not null
  ), 'none'::private.feature_permission);
$$;

create function private.set_feature_permission(
  w uuid, target_user uuid, selected_feature private.wedding_feature, new_permission private.feature_permission
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor_is_owner boolean;
  target_is_owner boolean;
  target_permission private.feature_permission;
begin
  if new_permission is null or selected_feature is null
     or private.feature_permission_for(w, selected_feature) <> 'manage' then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  -- Serialize grant changes within a wedding, including manager revocation.
  -- Membership and ownership mutations must take the same lock.
  perform 1 from public.weddings where id = w for update;

  if private.feature_permission_for(w, selected_feature) <> 'manage' then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  select is_owner into actor_is_owner
  from public.wedding_members where wedding_id = w and user_id = auth.uid();

  select is_owner into target_is_owner
  from public.wedding_members where wedding_id = w and user_id = target_user;

  if not found or target_is_owner then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  select permission into target_permission
  from private.wedding_feature_grants
  where wedding_id = w and user_id = target_user and feature = selected_feature;

  if not actor_is_owner and (new_permission = 'manage' or target_permission = 'manage') then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  if new_permission = 'none' then
    delete from private.wedding_feature_grants
    where wedding_id = w and user_id = target_user and feature = selected_feature;
  else
    insert into private.wedding_feature_grants (wedding_id, user_id, feature, permission)
    values (w, target_user, selected_feature, new_permission)
    on conflict (wedding_id, user_id, feature) do update set permission = excluded.permission;
  end if;
end;
$$;

revoke all on function private.feature_permission_for(uuid, private.wedding_feature)
  from public, anon, authenticated;
revoke all on function private.set_feature_permission(uuid, uuid, private.wedding_feature, private.feature_permission)
  from public, anon, authenticated;

-- Legacy policies and privileged commands use this predicate to authorize the
-- full planner. Scoped collaborators use separately authorized entry points.
-- Keep the existing function identity so dependent policies use this check.
create or replace function private.is_member(w uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.wedding_members
    where wedding_id = w and user_id = auth.uid() and is_owner
  );
$$;

-- Explicit field lists keep new wedding settings and cross-feature data out of
-- the scoped response by default. The caller's grants and data share a snapshot.
create function private.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with membership as (
    select m.wedding_id, m.is_owner
    from public.wedding_members m
    where m.wedding_id = w and m.user_id = auth.uid()
  ), access as materialized (
    select m.wedding_id, m.is_owner,
           private.feature_permission_for(w, 'guests') as guest_permission,
           private.feature_permission_for(w, 'moodboard') >= 'view' as see_moodboard,
           (select jsonb_object_agg(f.feature, private.feature_permission_for(w, f.feature))
            from unnest(enum_range(null::private.wedding_feature)) as f(feature)) as permissions
    from membership m
  )
  select jsonb_build_object(
    'owner', a.is_owner,
    'permissions', a.permissions,
    'wedding', jsonb_build_object('id', wedding.id, 'name', wedding.name)
      || case when a.guest_permission >= 'view' then jsonb_build_object('planning_headcount', wedding.planning_headcount) else '{}'::jsonb end
      || case when a.see_moodboard then jsonb_build_object(
        'pinterest_board_url', wedding.pinterest_board_url, 'board_version', wedding.version
      ) else '{}'::jsonb end
  ) || case when a.guest_permission >= 'view' then jsonb_build_object(
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'household_name', i.household_name, 'contact_email', i.contact_email,
        'phone', i.phone, 'mailing_address', i.mailing_address, 'notes', i.notes,
        'save_the_date_sent_on', i.save_the_date_sent_on, 'invitation_sent_on', i.invitation_sent_on,
        'version', i.version
      ) order by i.household_name, i.id)
      from public.invitations i where i.wedding_id = a.wedding_id and i.is_active
    ), '[]'::jsonb),
    'guests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'invitation_id', g.invitation_id, 'name', g.name,
        'is_companion', g.is_companion, 'rsvp', g.rsvp, 'tag', g.tag,
        'gift_received', g.gift_received, 'dietary_flags', g.dietary_flags,
        'dietary_notes', g.dietary_notes, 'caterer_confirmation', g.caterer_confirmation,
        'invited_by', g.invited_by, 'version', g.version
      ) order by g.name, g.id)
      from public.guests g
      join public.invitations i on i.wedding_id = g.wedding_id and i.id = g.invitation_id
      where g.wedding_id = a.wedding_id and g.is_active and i.is_active
    ), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'display_name', m.display_name) order by m.display_name, m.user_id)
      from public.wedding_members m
      where m.wedding_id = a.wedding_id and (a.guest_permission >= 'edit' or exists (
        select from public.guests g
        join public.invitations i on i.wedding_id = g.wedding_id and i.id = g.invitation_id
        where g.wedding_id = a.wedding_id and g.invited_by = m.user_id and g.is_active and i.is_active
      ))
    ), '[]'::jsonb)
  ) else '{}'::jsonb end
  from access a join public.weddings wedding on wedding.id = a.wedding_id;
$$;

create function public.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.shared_planner_snapshot(w);
$$;

revoke all on function private.shared_planner_snapshot(uuid), public.shared_planner_snapshot(uuid)
  from public, anon, authenticated;
grant execute on function private.shared_planner_snapshot(uuid), public.shared_planner_snapshot(uuid)
  to authenticated;

alter table private.planner_invitations add column feature_grants jsonb;

-- A feature is selectable once its backing operations enforce the level.
create function private.supports_feature_permission(feature private.wedding_feature, permission private.feature_permission)
returns boolean language sql immutable set search_path = '' as $$
  select case feature
    when 'guests' then permission > 'none'
    when 'moodboard' then permission > 'none'
    else false end;
$$;
revoke all on function private.supports_feature_permission(private.wedding_feature,private.feature_permission)
  from public,anon,authenticated;

-- Existing links have no recorded grant selection. Founder links and accepted
-- invitations keep their original meaning.
update private.planner_invitations
set revoked_at = now()
where target_wedding is not null and accepted_by is null and revoked_at is null;

create function private.issue_scoped_planner_invite(w uuid, recipient text, grants jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  address text := lower(trim(recipient));
  invitation private.planner_invitations;
  issued_id uuid;
begin
  if actor is null or private.verified_planner_email() is null then
    raise exception 'Confirm your email before inviting anyone';
  end if;
  if w is null or not private.is_member(w) then
    raise exception 'Wedding owner access required' using errcode = '42501';
  end if;
  if jsonb_typeof(grants) is distinct from 'object' then
    raise exception 'Choose feature permissions for this invitation';
  end if;
  if exists (
    select from jsonb_each_text(grants) as g(feature, permission)
    where not exists (
      select from unnest(enum_range(null::private.wedding_feature)) as f(feature)
      cross join unnest(enum_range(null::private.feature_permission)) as p(permission)
      where f.feature::text = g.feature and p.permission::text = g.permission
        and private.supports_feature_permission(f.feature,p.permission)
    )
  ) then
    raise exception 'Invalid feature permissions';
  end if;
  if address is null or length(address)>254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(w::text||':'||address,0));
  select * into invitation from private.planner_invitations
  where target_wedding = w and email = address and accepted_by is null
    and revoked_at is null and expires_at > clock_timestamp() for update;

  if exists (
    select from auth.users u join public.wedding_members m on m.user_id = u.id
    where m.wedding_id = w and lower(u.email) = address and u.email_confirmed_at is not null
  ) then
    raise exception 'That person already belongs to this wedding';
  end if;

  if invitation.id is not null then
    if invitation.feature_grants = grants then return invitation.id; end if;
    update private.planner_invitations set revoked_at = now() where id = invitation.id;
  end if;

  insert into private.planner_invitations(email,target_wedding,issued_by,feature_grants)
  values (address,w,actor,grants) returning id into issued_id;
  return issued_id;
end $$;

create or replace function private.planner_access(link_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with caller as materialized (select auth.uid() uid, private.verified_planner_email() email),
  member_weddings as materialized (
    select w.id, w.name, m.is_owner, (m.is_owner or exists (
      select from private.wedding_feature_grants g
      where g.wedding_id = m.wedding_id and g.user_id = m.user_id and g.permission = 'manage'
    )) as can_manage_features
    from public.weddings w join public.wedding_members m on m.wedding_id = w.id
    where m.user_id = (select uid from caller)
  ), operator as materialized (
    select exists(select from private.beta_operators where user_id = (select uid from caller)) as allowed
  ), active as materialized (
    select i.*, w.name wedding_name,
           case when i.target_wedding is null then (select allowed from operator)
                else i.target_wedding in (select id from member_weddings where is_owner) end as can_manage
    from private.planner_invitations i left join public.weddings w on w.id = i.target_wedding
    where i.revoked_at is null and i.accepted_by is null and i.expires_at > now()
  )
  select jsonb_build_object(
    'operator', email is not null and (select allowed from operator),
    'feature_permissions_ready', true,
    'available_feature_permissions', (
      select jsonb_object_agg(feature, levels) from (
        select feature, jsonb_agg(permission order by permission) as levels
        from unnest(enum_range(null::private.wedding_feature)) as f(feature)
        cross join unnest(enum_range(null::private.feature_permission)) as p(permission)
        where private.supports_feature_permission(feature,permission)
        group by feature
      ) supported
    ),
    'weddings', coalesce((select jsonb_agg(m order by name,id) from member_weddings m), '[]'),
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'wedding',a.wedding_name,
      'feature_grants',a.feature_grants) order by a.expires_at) from active a where a.email = caller.email), '[]'),
    'outgoing', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'email',a.email,'target',a.target_wedding,
      'wedding',a.wedding_name,'expires_at',a.expires_at,'feature_grants',a.feature_grants) order by a.expires_at)
      from active a where a.can_manage), '[]'),
    'accepted_wedding', (select accepted_wedding from private.planner_invitations
      where id = link_id and accepted_by = uid and accepted_wedding in (select id from member_weddings))
  ) from caller where uid is not null;
$$;

create function public.issue_scoped_planner_invite(w uuid, recipient text, grants jsonb) returns uuid
language sql security invoker set search_path = '' as $$
  select private.issue_scoped_planner_invite(w,recipient,grants);
$$;

revoke all on function private.issue_scoped_planner_invite(uuid,text,jsonb),
  public.issue_scoped_planner_invite(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function private.issue_scoped_planner_invite(uuid,text,jsonb),
  public.issue_scoped_planner_invite(uuid,text,jsonb) to authenticated;

-- Keep the existing founder flow and retire the old collaborator signature.
alter function private.issue_planner_invite(uuid,text) rename to issue_legacy_planner_invite;
revoke all on function private.issue_legacy_planner_invite(uuid,text) from public,anon,authenticated;
create function private.issue_planner_invite(w uuid, recipient text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if w is not null then raise exception 'Choose feature permissions for this invitation'; end if;
  return private.issue_legacy_planner_invite(null, recipient);
end $$;

create function private.feature_management(w uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with actor as (
    select is_owner from public.wedding_members where wedding_id = w and user_id = auth.uid()
  ), manageable as materialized (
    select f.feature, actor.is_owner
    from actor cross join unnest(enum_range(null::private.wedding_feature)) as f(feature)
    where private.supports_feature_permission(f.feature,'view')
      and private.feature_permission_for(w,f.feature) = 'manage'
  ), recipients as (
    select member.user_id, member.display_name,
           jsonb_object_agg(f.feature,coalesce(g.permission,'none')) as grants
    from public.wedding_members member
    cross join manageable f
    left join private.wedding_feature_grants g
      on g.wedding_id = member.wedding_id and g.user_id = member.user_id and g.feature = f.feature
    where member.wedding_id = w and not member.is_owner
      and (f.is_owner or g.permission is distinct from 'manage')
    group by member.user_id, member.display_name
  )
  select jsonb_build_object(
    'owner',(select is_owner from actor),
    'members',coalesce((select jsonb_agg(r order by display_name,user_id) from recipients r),'[]')
  )
  where exists(select from manageable);
$$;

create function public.feature_management(w uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.feature_management(w);
$$;

create function private.update_feature_grant(w uuid, recipient uuid, feature text, level text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  selected private.wedding_feature := feature::private.wedding_feature;
  permission private.feature_permission := level::private.feature_permission;
begin
  if permission <> 'none' and not private.supports_feature_permission(selected,permission) then
    raise exception 'Feature permission unavailable' using errcode = '42501';
  end if;
  perform private.set_feature_permission(w,recipient,selected,permission);
end $$;

create function public.update_feature_grant(w uuid, recipient uuid, feature text, level text) returns void
language sql security invoker set search_path = '' as $$
  select private.update_feature_grant(w,recipient,feature,level);
$$;

create function private.save_shared_board(w uuid, expected integer, board_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  current_url text;
  current_version integer;
  required private.feature_permission;
begin
  if board_url is null then raise exception 'Provide a board URL or an empty string'; end if;
  required := case when board_url = '' then 'delete' else 'edit' end;
  if private.feature_permission_for(w,'moodboard') < required then
    raise exception 'Mood board access required' using errcode = '42501';
  end if;
  select pinterest_board_url,version into current_url,current_version from public.weddings where id = w for update;
  if private.feature_permission_for(w,'moodboard') < required then
    raise exception 'Mood board access required' using errcode = '42501';
  end if;
  if current_url = board_url then return; end if;
  if current_version is distinct from expected then raise exception 'The board changed. Refresh and try again.'; end if;
  update public.weddings set pinterest_board_url = board_url where id = w;
end $$;

create function public.save_shared_board(w uuid, expected integer, board_url text) returns void
language sql security invoker set search_path = '' as $$
  select private.save_shared_board(w,expected,board_url);
$$;

revoke all on function private.feature_management(uuid), public.feature_management(uuid),
  private.update_feature_grant(uuid,uuid,text,text), public.update_feature_grant(uuid,uuid,text,text),
  private.save_shared_board(uuid,integer,text), public.save_shared_board(uuid,integer,text)
  from public,anon,authenticated;
grant execute on function private.feature_management(uuid), public.feature_management(uuid),
  private.update_feature_grant(uuid,uuid,text,text), public.update_feature_grant(uuid,uuid,text,text),
  private.save_shared_board(uuid,integer,text), public.save_shared_board(uuid,integer,text)
  to authenticated;

-- Guest writes and permission changes take the same wedding lock as seating
-- and Archive changes. Check permissions again after waiting for the lock.
create function private.lock_guest_list(w uuid, minimum private.feature_permission) returns void
language plpgsql set search_path = '' as $$
begin
  if private.feature_permission_for(w,'guests') < minimum then
    raise exception 'Guest list access required' using errcode = '42501';
  end if;
  perform 1 from public.weddings where id = w for update;
  if private.feature_permission_for(w,'guests') < minimum then
    raise exception 'Guest list access required' using errcode = '42501';
  end if;
end $$;

-- The trigger retains the actor and before/after rows for scoped guest edits.
create or replace function private.audit_record() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w uuid := new.wedding_id;
begin
  if not private.is_member(w) and not (
    tg_table_name in ('guests','invitations') and private.feature_permission_for(w,'guests') >= 'edit'
  ) then raise exception 'Wedding membership required' using errcode = '42501'; end if;
  insert into public.record_history(wedding_id,table_name,record_id,previous,current_record,entered_by)
  values(w,tg_table_name,new.id,to_jsonb(old),to_jsonb(new),auth.uid());
  return new;
end $$;

create function private.save_guest_record(w uuid, kind text, record_id uuid, expected integer, changes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  saved_household public.invitations;
  saved_guest public.guests;
  next_guest public.guests;
  guest_exists boolean;
  current_rsvp text;
begin
  perform private.lock_guest_list(w,'edit');
  if jsonb_typeof(changes) is distinct from 'object' or record_id is null then
    raise exception 'Invalid guest list change';
  end if;

  if kind = 'invitations' then
    if changes - array['household_name','contact_email','phone','mailing_address',
      'save_the_date_sent_on','invitation_sent_on','notes'] <> '{}'::jsonb then
      raise exception 'Invalid household fields';
    end if;
    select * into saved_household from public.invitations where wedding_id = w and id = record_id and is_active;
    if not found then raise exception 'Household unavailable' using errcode = '42501'; end if;
    if not exists(select from jsonb_each(changes) where to_jsonb(saved_household)->key is distinct from value) then return; end if;
    if saved_household.version is distinct from expected then raise exception 'The household changed. Refresh and review.'; end if;
    saved_household := jsonb_populate_record(saved_household,changes);
    update public.invitations set household_name = saved_household.household_name,
      contact_email = saved_household.contact_email, phone = saved_household.phone,
      mailing_address = saved_household.mailing_address, save_the_date_sent_on = saved_household.save_the_date_sent_on,
      invitation_sent_on = saved_household.invitation_sent_on, notes = saved_household.notes
    where id = record_id and wedding_id = w;
    return;
  end if;

  if kind is distinct from 'guests' or changes - array['invitation_id','name','is_companion',
    'rsvp','tag','gift_received','dietary_flags','dietary_notes','caterer_confirmation','invited_by'] <> '{}'::jsonb then
    raise exception 'Invalid guest fields';
  end if;
  select g.* into saved_guest from public.guests g
  join public.invitations i on i.wedding_id = g.wedding_id and i.id = g.invitation_id
  where g.wedding_id = w and g.id = record_id and g.is_active and i.is_active;
  guest_exists := found;
  if guest_exists then
    if not exists(select from jsonb_each(changes) where to_jsonb(saved_guest)->key is distinct from value) then return; end if;
    if saved_guest.version is distinct from expected then raise exception 'The guest changed. Refresh and review.'; end if;
  elsif expected is not null or exists(select from public.guests where id = record_id) then
    raise exception 'Guest unavailable' using errcode = '42501';
  else
    saved_guest := jsonb_populate_record(null::public.guests,
      '{"rsvp":"pending","is_companion":false,"tag":"","gift_received":false,"dietary_flags":[],"dietary_notes":"","caterer_confirmation":""}');
  end if;

  next_guest := jsonb_populate_record(saved_guest,changes);
  if not exists(select from public.invitations where wedding_id = w and id = next_guest.invitation_id and is_active) then
    raise exception 'Household unavailable' using errcode = '42501';
  end if;
  if guest_exists then
    current_rsvp := saved_guest.rsvp;
    if (current_rsvp = 'yes') is distinct from (next_guest.rsvp = 'yes')
       and private.feature_permission_for(w,'menu') < 'edit'
       and exists(select from public.guest_meals where wedding_id = w and guest_id = record_id and not deleted) then
      raise exception 'This change requires additional feature access' using errcode = '42501';
    end if;
    if next_guest.rsvp = 'no' and private.feature_permission_for(w,'seating') < 'edit'
       and exists(select from public.seating_placements where wedding_id = w and guest_id = record_id) then
      raise exception 'This change requires additional feature access' using errcode = '42501';
    end if;
    update public.guests set invitation_id = next_guest.invitation_id, name = next_guest.name,
      is_companion = next_guest.is_companion, rsvp = next_guest.rsvp, tag = next_guest.tag, gift_received = next_guest.gift_received,
      dietary_flags = next_guest.dietary_flags, dietary_notes = next_guest.dietary_notes,
      caterer_confirmation = next_guest.caterer_confirmation, invited_by = next_guest.invited_by
    where id = record_id and wedding_id = w;
  else
    insert into public.guests(id,wedding_id,invitation_id,name,is_companion,rsvp,tag,gift_received,
      dietary_flags,dietary_notes,caterer_confirmation,invited_by)
    values(record_id,w,next_guest.invitation_id,next_guest.name,next_guest.is_companion,next_guest.rsvp,
      next_guest.tag,next_guest.gift_received,next_guest.dietary_flags,next_guest.dietary_notes,
      next_guest.caterer_confirmation,next_guest.invited_by);
  end if;
end $$;

create function public.save_guest_record(w uuid, kind text, record_id uuid, expected integer, changes jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.save_guest_record(w,kind,record_id,expected,changes);
$$;

create function private.create_shared_household(i jsonb, g jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare w uuid := (i->>'wedding_id')::uuid;
begin
  perform private.lock_guest_list(w,'edit');
  if exists(select from public.invitations where id = (i->>'id')::uuid and (wedding_id <> w or not is_active)) then
    raise exception 'Household unavailable' using errcode = '42501';
  end if;
  if jsonb_typeof(g) = 'array' and exists (
    select from jsonb_array_elements(g) person
    join public.guests prior on prior.id = (person->>'id')::uuid
    where prior.wedding_id <> w or not prior.is_active
  ) then raise exception 'Guest unavailable' using errcode = '42501'; end if;
  return public.create_household(i,g);
end $$;

create function public.create_shared_household(i jsonb, g jsonb) returns uuid
language sql security invoker set search_path = '' as $$
  select private.create_shared_household(i,g);
$$;

revoke all on function private.lock_guest_list(uuid,private.feature_permission),
  private.save_guest_record(uuid,text,uuid,integer,jsonb), public.save_guest_record(uuid,text,uuid,integer,jsonb),
  private.create_shared_household(jsonb,jsonb), public.create_shared_household(jsonb,jsonb) from public,anon,authenticated;
grant execute on function private.save_guest_record(uuid,text,uuid,integer,jsonb),
  public.save_guest_record(uuid,text,uuid,integer,jsonb), private.create_shared_household(jsonb,jsonb),
  public.create_shared_household(jsonb,jsonb) to authenticated;
revoke all on function private.issue_planner_invite(uuid,text) from public,anon,authenticated;
grant execute on function private.issue_planner_invite(uuid,text) to authenticated;

create or replace function public.issue_planner_invite(w uuid, recipient text) returns uuid
language sql security invoker set search_path = '' as $$
  select private.issue_planner_invite(w,recipient);
$$;

create or replace function private.accept_planner_invite(invitation uuid, member_name text, wedding_name text, zone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i private.planner_invitations;
  w uuid;
  actor uuid := auth.uid();
  verified text := private.verified_planner_email();
begin
  select * into i from private.planner_invitations where id = invitation for update;
  if not found or verified is null or i.email <> verified or i.revoked_at is not null then
    raise exception 'Invitation unavailable for this account';
  end if;
  if i.accepted_by = actor and exists (
    select from public.wedding_members where wedding_id = i.accepted_wedding and user_id = actor
  ) then return i.accepted_wedding; end if;
  if i.accepted_by is not null or i.expires_at <= clock_timestamp() then
    raise exception 'Invitation expired or already used. Ask for a new link.';
  end if;
  if coalesce(length(trim(member_name)),0) not between 1 and 100 then
    raise exception 'Enter your display name (1–100 characters)';
  end if;

  w := i.target_wedding;
  if w is null then
    if coalesce(length(trim(wedding_name)),0) not between 1 and 120 then
      raise exception 'Enter a wedding name (1–120 characters)';
    end if;
    if not exists(select from pg_catalog.pg_timezone_names where name = zone) then
      raise exception 'Choose a valid wedding time zone';
    end if;
    insert into public.weddings(name,time_zone) values(trim(wedding_name),zone) returning id into w;
  elsif i.feature_grants is null then
    raise exception 'Invitation unavailable. Ask for a new link.';
  end if;

  insert into public.wedding_members(wedding_id,user_id,display_name)
  values (w,actor,trim(member_name)) on conflict do nothing;
  if found and i.target_wedding is not null then
    insert into private.wedding_feature_grants(wedding_id,user_id,feature,permission)
    select w, actor, g.feature::private.wedding_feature, g.permission::private.feature_permission
    from jsonb_each_text(i.feature_grants) as g(feature,permission);
  end if;
  update private.planner_invitations set accepted_by=actor,accepted_wedding=w where id=i.id;
  return w;
end $$;

-- Preserve the existing CSV validation and import receipt.
create function private.import_guest_csv(w uuid, request_id uuid, households jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  batch_hash bytea; prior bytea; h jsonb; g jsonb; guest_count integer:=0;
  invitation uuid; row_label text; guest_names text[]; guest_name text;
begin
  perform private.lock_guest_list(w,'edit');
  if request_id is null or jsonb_typeof(households) is distinct from 'array' then raise exception 'Choose a validated guest CSV'; end if;
  if jsonb_array_length(households) not between 1 and 1000 or octet_length(households::text)>3000000 then
    raise exception 'Import up to 1,000 guests and 1 MiB of CSV at a time';
  end if;
  batch_hash:=sha256(convert_to(households::text,'UTF8'));
  select r.fingerprint into prior from private.guest_import_receipts r where r.wedding_id=w and r.request_id=import_guest_csv.request_id;
  if found then
    if prior<>batch_hash then raise exception 'This import request changed. Select the file again.'; end if;
    return;
  end if;
  for h in select value from jsonb_array_elements(households) loop
    if jsonb_typeof(h)<>'object' then raise exception 'Each household must be a guest template record'; end if;
    row_label:=left(coalesce(h->>'line','?'),12);
    if h-array['line','household','email','phone','address','people']<>'{}'::jsonb or
       jsonb_typeof(h->'household') is distinct from 'string' or length(trim(h->>'household')) not between 1 and 160 then
      raise exception 'Line % · household: use a household name of 1–160 characters and only template fields',row_label;
    end if;
    if exists(select from jsonb_each(h) f where key in ('email','phone','address') and jsonb_typeof(value)<>'string')
      then raise exception 'Line % · contacts: use plain text',row_label; end if;
    if length(h->>'email')>254 or (coalesce(h->>'email','')<>'' and h->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
      raise exception 'Line % · email: enter a valid address of up to 254 characters',row_label;
    end if;
    if length(h->>'phone')>100 or length(h->>'address')>1000 then raise exception 'Line % · contacts: phone allows 100 characters and address allows 1,000',row_label; end if;
    if jsonb_typeof(h->'people') is distinct from 'array' then raise exception 'Line % · household: include its guest rows',row_label; end if;
    if jsonb_array_length(h->'people') not between 1 and 50 then raise exception 'Line % · household: include 1–50 people per invitation',row_label; end if;
    guest_count:=guest_count+jsonb_array_length(h->'people');
    if guest_count>1000 then raise exception 'Line % · file exceeds 1,000 guest rows',row_label; end if;
    if exists(select from public.invitations i where i.wedding_id=w and i.is_active and not i.deleted and lower(trim(i.household_name))=lower(trim(h->>'household'))) then
      raise exception 'Line % · household: already in this wedding. Remove its rows from the file or edit the existing household.',row_label;
    end if;
    insert into public.invitations(wedding_id,household_name,contact_email,phone,mailing_address)
      values(w,trim(h->>'household'),coalesce(h->>'email',''),coalesce(h->>'phone',''),coalesce(h->>'address','')) returning id into invitation;
    guest_names:='{}';
    for g in select value from jsonb_array_elements(h->'people') loop
      if jsonb_typeof(g)<>'object' then raise exception 'Household on line % has an invalid guest record',row_label; end if;
      row_label:=left(coalesce(g->>'line','?'),12);
      if g-array['line','name','rsvp','companion','dietary_notes']<>'{}'::jsonb then raise exception 'Line % · guest: unexpected fields',row_label; end if;
      if jsonb_typeof(g->'companion') is distinct from 'boolean' then raise exception 'Line % · companion: use yes or no',row_label; end if;
      guest_name:=nullif(trim(g->>'name'),'');
      if jsonb_typeof(g->'name') is distinct from 'string' or length(guest_name)>120 or (guest_name is null and not (g->>'companion')::boolean) then
        raise exception 'Line % · guest_name: enter a name of up to 120 characters or mark an unnamed companion',row_label;
      end if;
      if lower(guest_name)=any(guest_names) then raise exception 'Line % · guest_name: duplicate name in this household',row_label; end if;
      guest_names:=array_append(guest_names,lower(guest_name));
      if coalesce(g->>'rsvp','') not in ('pending','yes','no') then raise exception 'Line % · rsvp: use yes, no or pending',row_label; end if;
      if (g?'dietary_notes' and jsonb_typeof(g->'dietary_notes')<>'string') or length(g->>'dietary_notes')>2000 then raise exception 'Line % · dietary_notes: enter text up to 2,000 characters',row_label; end if;
      insert into public.guests(wedding_id,invitation_id,name,is_companion,rsvp,dietary_notes)
        values(w,invitation,guest_name,(g->>'companion')::boolean,g->>'rsvp',coalesce(g->>'dietary_notes',''));
    end loop;
  end loop;
  insert into private.guest_import_receipts values(w,request_id,batch_hash);
end $$;
create or replace function public.import_guest_csv(w uuid, request_id uuid, households jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.import_guest_csv(w,request_id,households);
$$;
revoke all on function private.import_guest_csv(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.import_guest_csv(uuid,uuid,jsonb) to authenticated;

-- The existing Archive transaction owns dependency handling for all record types.
create or replace function private.archive_record(t text,r uuid,v integer) returns void language plpgsql security definer set search_path='' as $$
declare item jsonb; w uuid; plan_name text;
begin
 if not exists(select from private.archive_types where kind=t) then raise exception 'Unsupported record'; end if;
 execute format('select wedding_id from public.%I where id=$1',t) into w using r;
 if t in ('guests','invitations') then
   perform private.lock_guest_list(w,'delete');
 else
   if not private.is_member(w) then raise exception 'Record unavailable'; end if;
   perform 1 from public.weddings where id=w for update;
 end if;
 execute format('select to_jsonb(x) from public.%I x where id=$1 and wedding_id=$2 for update',t) into item using r,w;
 if item is null then raise exception 'Record unavailable'; end if;
 if not (item->>'is_active')::boolean then return; end if;
 if (item->>'version')::int is distinct from v then raise exception 'Someone changed this record. Refresh and review.'; end if;
 if private.has_inactive_parent(w,t,r)
 then raise exception 'Restore the archived parent first'; end if;
 if t in ('guests','invitations') and not private.is_member(w) then
   if private.feature_permission_for(w,'seating') < 'edit' and exists (
     select from public.seating_placements p join public.guests g on g.wedding_id=p.wedding_id and g.id=p.guest_id
     where p.wedding_id=w and ((t='guests' and g.id=r) or (t='invitations' and g.invitation_id=r))
   ) then raise exception 'This change requires additional feature access' using errcode='42501'; end if;
   if private.feature_permission_for(w,'menu') < 'delete' and exists (
     select from public.guest_meals m join public.guests g on g.wedding_id=m.wedding_id and g.id=m.guest_id
     join public.menu_courses c on c.wedding_id=m.wedding_id and c.id=m.course_id
     where m.wedding_id=w and not m.deleted and g.is_active and c.is_active
       and ((t='guests' and g.id=r) or (t='invitations' and g.invitation_id=r))
   ) then raise exception 'This change requires additional feature access' using errcode='42501'; end if;
 end if;
 execute format('update public.%I set is_active=false where id=$1',t) using r;
 insert into private.archive_entries(wedding_id,kind,record_id,label,archived_at,archived_by)
 values(w,t,r,private.archive_label(t,item),now(),auth.uid());
 if t in ('seating_units','guests','invitations') then
   perform private.hold_seats(w,t,r);
   if t='seating_units' then
     update public.seating_units set position=position-1 where wedding_id=w and event=item->>'event'
       and is_active and position>(item->>'position')::int;
   end if;
   for plan_name in select event from (values('ceremony'),('reception')) plans(event)
     where t<>'seating_units' or event=item->>'event' loop
     insert into public.seating_changes(wedding_id,event,revision)
       select w,plan_name,coalesce(max(revision),0)+1 from public.seating_changes where wedding_id=w and event=plan_name;
   end loop;
 end if;
end $$;
