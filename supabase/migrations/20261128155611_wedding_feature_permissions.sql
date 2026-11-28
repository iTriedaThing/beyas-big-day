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
