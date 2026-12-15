-- Preserve the original palette for existing weddings. New weddings start in blue and clay.
alter table public.weddings
  add column primary_color text not null default '#472f5b' check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  add column accent_color text not null default '#314641' check (accent_color ~ '^#[0-9a-fA-F]{6}$');
alter table public.weddings
  alter column primary_color set default '#345471',
  alter column accent_color set default '#974e38';

-- Owners already receive the entire wedding row and use its versioned update policy.
create function private.wedding_colors(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('primary_color',primary_color,'accent_color',accent_color)
  from public.weddings where id=w and exists (
    select from public.wedding_members where wedding_id=w and user_id=auth.uid()
  );
$$;
revoke all on function private.wedding_colors(uuid) from public,anon,authenticated;
grant execute on function private.wedding_colors(uuid) to authenticated;

create or replace function public.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with base as materialized (select private.shared_planner_snapshot(w) as snapshot)
  select jsonb_set(snapshot,'{wedding}',(snapshot->'wedding') || private.menu_service_fields(w)
    || coalesce(private.wedding_colors(w),'{}'::jsonb)) || private.reception_layout_fields(w)
  from base;
$$;
