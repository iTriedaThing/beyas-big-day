-- Retain attribution and grants so a wedding owner can restore access.
alter table public.wedding_members
  add column is_active boolean not null default true,
  add constraint wedding_owners_are_active check (is_active or not is_owner);

create function private.is_active_wedding_member(w uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.wedding_members
    where wedding_id = w and user_id = auth.uid() and is_active
  );
$$;
revoke all on function private.is_active_wedding_member(uuid) from public, anon, authenticated;

alter function private.shared_planner_snapshot(uuid) rename to shared_planner_snapshot_before_member_removal;
revoke all on function private.shared_planner_snapshot_before_member_removal(uuid) from public, anon, authenticated;

create function private.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.shared_planner_snapshot_before_member_removal(w)
  where private.is_active_wedding_member(w);
$$;
revoke all on function private.shared_planner_snapshot(uuid) from public, anon, authenticated;
grant execute on function private.shared_planner_snapshot(uuid) to authenticated;

create function private.set_wedding_member_active(w uuid, recipient uuid, active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  -- Owners are always active. Other membership and grant changes take this lock.
  if active is null or not private.is_member(w) then
    raise exception 'Wedding member unavailable' using errcode = '42501';
  end if;
  perform 1 from public.weddings where id = w for update;
  if not private.is_member(w) then
    raise exception 'Wedding member unavailable' using errcode = '42501';
  end if;
  update public.wedding_members set is_active = active
  where wedding_id = w and user_id = recipient and not is_owner;
  if not found then
    raise exception 'Wedding member unavailable' using errcode = '42501';
  end if;
  return private.feature_management(w);
end;
$$;

create function public.set_wedding_member_active(w uuid, recipient uuid, active boolean) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.set_wedding_member_active(w,recipient,active);
$$;
revoke all on function private.set_wedding_member_active(uuid,uuid,boolean),
  public.set_wedding_member_active(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function private.set_wedding_member_active(uuid,uuid,boolean),
  public.set_wedding_member_active(uuid,uuid,boolean) to authenticated;

create or replace function private.feature_permission_for(w uuid, selected_feature private.wedding_feature)
returns private.feature_permission
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when member.is_owner then 'manage'::private.feature_permission
                else grant_row.permission end
    from public.wedding_members member
    left join private.wedding_feature_grants grant_row
      on grant_row.wedding_id = member.wedding_id and grant_row.user_id = member.user_id
      and grant_row.feature = selected_feature
    where member.wedding_id = w and member.user_id = auth.uid() and member.is_active and selected_feature is not null
  ), 'none'::private.feature_permission);
$$;

create or replace function private.set_feature_permission(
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
  from public.wedding_members where wedding_id = w and user_id = target_user and is_active;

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

create or replace function private.feature_management(w uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with actor as (
    select is_owner from public.wedding_members where wedding_id = w and user_id = auth.uid() and is_active
  ), manageable as materialized (
    select f.feature, actor.is_owner
    from actor cross join unnest(enum_range(null::private.wedding_feature)) as f(feature)
    where private.supports_feature_permission(f.feature,'view')
      and private.feature_permission_for(w,f.feature) = 'manage'
  ), recipients as (
    select member.user_id, member.display_name,
           member.is_active,
           case when member.is_active then jsonb_object_agg(f.feature,coalesce(g.permission,'none'))
                else '{}'::jsonb end as grants
    from public.wedding_members member
    cross join manageable f
    left join private.wedding_feature_grants g
      on g.wedding_id = member.wedding_id and g.user_id = member.user_id and g.feature = f.feature
    where member.wedding_id = w and not member.is_owner
      and (f.is_owner or (member.is_active and g.permission is distinct from 'manage'))
    group by member.user_id, member.display_name, member.is_active
  )
  select jsonb_build_object(
    'owner',(select is_owner from actor),
    'members',coalesce((select jsonb_agg(r order by display_name,user_id) from recipients r),'[]')
  )
  where exists(select from manageable);
$$;

create or replace function private.planner_access_before_mail(link_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with caller as materialized (select auth.uid() uid, private.verified_planner_email() email),
  member_weddings as materialized (
    select w.id, w.name, m.is_owner, (m.is_owner or exists (
      select from private.wedding_feature_grants g
      where g.wedding_id = m.wedding_id and g.user_id = m.user_id and g.permission = 'manage'
    )) as can_manage_features
    from public.weddings w join public.wedding_members m on m.wedding_id = w.id
    where m.user_id = (select uid from caller) and m.is_active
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
      'feature_grants',a.feature_grants) order by a.expires_at) from active a where a.email = caller.email
      and not exists (
        select from public.wedding_members m
        where m.wedding_id = a.target_wedding and m.user_id = caller.uid and not m.is_active
      )), '[]'),
    'outgoing', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'email',a.email,'target',a.target_wedding,
      'wedding',a.wedding_name,'expires_at',a.expires_at,'feature_grants',a.feature_grants) order by a.expires_at)
      from active a where a.can_manage), '[]'),
    'accepted_wedding', (select accepted_wedding from private.planner_invitations
      where id = link_id and accepted_by = uid and accepted_wedding in (select id from member_weddings))
  ) from caller where uid is not null;
$$;

revoke all on function private.planner_access_before_mail(uuid) from public, anon, authenticated;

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
    select from public.wedding_members where wedding_id = i.accepted_wedding and user_id = actor and is_active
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

  -- A link cannot restore a removed membership. Serialize with removal.
  perform 1 from public.weddings where id = w for update;
  if exists (
    select from public.wedding_members where wedding_id = w and user_id = actor and not is_active
  ) then
    raise exception 'Ask a wedding owner to restore your access' using errcode = '42501';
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

create or replace function private.wedding_colors(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('primary_color',primary_color,'accent_color',accent_color)
  from public.weddings where id=w and private.is_active_wedding_member(w);
$$;
