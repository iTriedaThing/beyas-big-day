alter table public.weddings
  add column menu_service_style text not null default 'plated'
    check (menu_service_style in ('plated','buffet')),
  add column menu_service_revision integer not null default 0
    check (menu_service_revision >= 0);

-- Keep the revision independent of other changes to the wedding row, including
-- writes made by owners through the legacy API.
create function private.track_menu_service_revision() returns trigger
language plpgsql set search_path='' as $$
begin
  new.menu_service_revision := old.menu_service_revision
    + case when old.menu_service_style is distinct from new.menu_service_style then 1 else 0 end;
  return new;
end;
$$;
revoke all on function private.track_menu_service_revision() from public,anon,authenticated;
create trigger track_menu_service_revision before update on public.weddings
for each row execute function private.track_menu_service_revision();

create function private.menu_service_fields(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce((
    select jsonb_build_object('menu_service_style',menu_service_style,'menu_service_revision',menu_service_revision)
    from public.weddings where id=w and private.feature_permission_for(w,'menu') >= 'view'
  ),'{}'::jsonb);
$$;

-- The full owner snapshot already includes the wedding row. The scoped
-- snapshot exposes these fields only with Menu View.
create or replace function public.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with base as materialized (select private.shared_planner_snapshot(w) as snapshot)
  select jsonb_set(snapshot,'{wedding}',(snapshot->'wedding') || private.menu_service_fields(w))
    || private.reception_layout_fields(w)
  from base;
$$;

create function private.save_menu_service_style(w uuid, previous_style text, next_style text, expected_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  saved_style text;
  saved_revision integer;
begin
  perform private.lock_wedding_feature(w,'menu','edit');
  if previous_style is null or previous_style not in ('plated','buffet')
    or next_style is null or next_style not in ('plated','buffet')
    or expected_revision is null or expected_revision < 0 then
    raise exception 'Choose a valid menu service style and revision.' using errcode='22023';
  end if;

  select menu_service_style,menu_service_revision into saved_style,saved_revision
  from public.weddings where id=w;
  if saved_style=next_style and ((previous_style=next_style and saved_revision=expected_revision)
    or (previous_style<>next_style and saved_revision-1=expected_revision)) then
    return;
  end if;
  if saved_revision<>expected_revision or saved_style<>previous_style then
    raise exception 'Menu service style changed. Refresh and review.';
  end if;
  update public.weddings set menu_service_style=next_style where id=w;
end;
$$;

create function public.save_menu_service_style(w uuid, previous_style text, next_style text, expected_revision integer)
returns void language sql security invoker set search_path='' as $$
  select private.save_menu_service_style(w,previous_style,next_style,expected_revision);
$$;

revoke all on function private.menu_service_fields(uuid),
  private.save_menu_service_style(uuid,text,text,integer), public.save_menu_service_style(uuid,text,text,integer)
  from public,anon,authenticated;
grant execute on function private.menu_service_fields(uuid),
  private.save_menu_service_style(uuid,text,text,integer), public.save_menu_service_style(uuid,text,text,integer)
  to authenticated;
