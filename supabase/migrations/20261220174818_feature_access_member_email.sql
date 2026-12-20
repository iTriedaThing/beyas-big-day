-- Attach the current account email only to members in the management roster.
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
    'members',coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('email',nullif(account.email,''))
                       order by r.display_name,r.user_id)
      from recipients r left join auth.users account on account.id = r.user_id
    ),'[]')
  )
  where exists(select from manageable);
$$;
