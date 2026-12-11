-- Package discovery shares quote identity with the Budget and comparison flows.
-- Existing linked quotes keep their IDs, values, and recorded agreements.
alter table public.quotes
  alter column expense_id drop not null,
  alter column unit_cents drop not null,
  alter column headcount drop not null,
  add column minimum_spend_cents bigint check(minimum_spend_cents between 0 and 1000000000),
  add column minimum_guests integer check(minimum_guests between 0 and 100000),
  add column package_items jsonb not null default '[]';

create function private.valid_package_items(items jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare item jsonb;
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>100 then return false; end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object'
      or item - array['label','offer','notes','addon_cents'] <> '{}'
      or jsonb_typeof(item->'label') is distinct from 'string'
      or length(trim(item->>'label')) not between 1 and 160
      or coalesce(item->>'offer','') not in ('included','unavailable','extra','unknown','conditional')
      or jsonb_typeof(item->'notes') is distinct from 'string'
      or length(item->>'notes')>4000 then return false; end if;
    if item->>'addon_cents' is not null and (
      item->>'offer'<>'extra' or jsonb_typeof(item->'addon_cents')<>'number'
      or item->>'addon_cents' !~ '^[0-9]{1,10}$' or (item->>'addon_cents')::numeric>1000000000
    ) then return false; end if;
  end loop;
  return true;
end $$;
alter table public.quotes add check(private.valid_package_items(package_items));

create function private.quote_has_total(q public.quotes) returns boolean
language sql immutable set search_path='' as $$
  select q.unit_cents is not null and (q.pricing_basis='fixed' or q.headcount is not null);
$$;

create or replace function private.guard_quote() returns trigger language plpgsql set search_path='' as $$
begin
  if (old.expense_id is not null and new.expense_id is distinct from old.expense_id)
    or new.vendor_id is distinct from old.vendor_id then raise exception 'Quote links cannot change'; end if;
  if not new.deleted and exists(select from public.expenses
    where booked_quote_id=old.id and wedding_id=old.wedding_id and not deleted) then
    raise exception 'Booked quotes are preserved; amend or unbook the agreement first';
  end if;
  if not private.quote_has_total(new) and exists(select from public.expenses
    where preferred_quote_id=new.id and wedding_id=new.wedding_id and not deleted) then
    raise exception 'Clear this preferred quote before removing its estimated price';
  end if;
  return new;
end $$;

create function private.guard_expense_package() returns trigger language plpgsql set search_path='' as $$
begin
  perform 1 from public.weddings where id=new.wedding_id for update;
  if exists(select from public.quotes q where q.wedding_id=new.wedding_id
    and q.id in (new.booked_quote_id,new.preferred_quote_id) and not private.quote_has_total(q)) then
    raise exception 'Enter a quote price and a guest count for per-guest offers before selecting this package';
  end if;
  return new;
end $$;
create trigger expense_package_rules before insert or update of preferred_quote_id,booked_quote_id on public.expenses
  for each row execute function private.guard_expense_package();

create or replace function private.guard_wedding() returns trigger language plpgsql set search_path='' as $$
begin
  if not exists(select from pg_catalog.pg_timezone_names where name=new.time_zone) then
    raise exception 'Unknown IANA time zone';
  end if;
  if tg_op='UPDATE' and new.currency<>old.currency and (
    exists(select from public.expenses where wedding_id=old.id)
    or exists(select from public.quotes where wedding_id=old.id and (
      unit_cents is not null or minimum_spend_cents is not null
      or jsonb_path_exists(package_items,'$[*] ? (@.addon_cents.type() == "number")')
    ))
  ) then raise exception 'Currency cannot change after the first expense or recorded package price'; end if;
  return new;
end $$;

-- Scope the same package rows to Vendor View. Budget links remain hidden without Budget View.

create or replace function private.scoped_vendor_records(w uuid, see_budget boolean) returns jsonb
language sql stable set search_path='' as $$
  with vendors as materialized (
    select * from public.vendors where wedding_id=w and is_active
  ), quotes as materialized (
    select q.* from public.quotes q join vendors v on v.id=q.vendor_id
    left join public.expenses e on e.wedding_id=q.wedding_id and e.id=q.expense_id
    left join public.categories c on c.wedding_id=e.wedding_id and c.id=e.category_id
    left join public.vendors ev on ev.wedding_id=e.wedding_id and ev.id=e.vendor_id
    where q.wedding_id=w and q.is_active
      and (q.expense_id is null or e.is_active and c.is_active and (e.vendor_id is null or ev.is_active))
  ), lists as materialized (
    select * from public.comparison_lists where wedding_id=w and is_active
  ), criteria as materialized (
    select c.* from public.comparison_criteria c join lists l on l.id=c.list_id
    where c.wedding_id=w and c.is_active and not c.removed
  ), options as materialized (
    select o.* from public.comparison_options o join lists l on l.id=o.list_id join vendors v on v.id=o.vendor_id
    left join quotes q on q.id=o.quote_id where o.wedding_id=w and (o.quote_id is null or q.id is not null)
  )
  select jsonb_build_object(
    'comparison_ready',true, 'vendor_packages_ready',true,
    'vendors',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'contact_name',v.contact_name,
      'email',v.email,'phone',v.phone,'website',v.website,'notes',v.notes,'next_step',v.next_step,
      'vendor_kind',v.vendor_kind,'rating',v.rating,'version',v.version) order by v.name,v.id) from vendors v),'[]'),
    'quotes',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'vendor_id',q.vendor_id,'package_name',q.package_name,
      'pricing_basis',q.pricing_basis,'unit_cents',q.unit_cents,'headcount',q.headcount,'details',q.details,
      'rating',q.rating,'notes',q.notes,'version',q.version,'minimum_spend_cents',q.minimum_spend_cents,
      'minimum_guests',q.minimum_guests,'package_items',q.package_items)
      || case when see_budget then jsonb_build_object('expense_id',q.expense_id) else '{}'::jsonb end
      order by q.package_name,q.id) from quotes q),'[]'),
    'vendor_photos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'vendor_id',p.vendor_id,
      'storage_path',p.storage_path,'caption',p.caption,'version',p.version) order by p.id)
      from public.vendor_photos p join vendors v on v.id=p.vendor_id where p.wedding_id=w and p.is_active),'[]'),
    'comparison_lists',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'version',l.version) order by l.name,l.id) from lists l),'[]'),
    'comparison_criteria',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'list_id',c.list_id,'label',c.label,
      'section',c.section,'position',c.position,'must_have',c.must_have,'version',c.version) order by c.position,c.id) from criteria c),'[]'),
    'comparison_options',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'list_id',o.list_id,'vendor_id',o.vendor_id,
      'quote_id',o.quote_id,'selected',o.selected,'version',o.version) order by o.id) from options o),'[]'),
    'comparison_answers',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'list_id',a.list_id,'criterion_id',a.criterion_id,
      'option_id',a.option_id,'offer',a.offer,'fit',a.fit,'notes',a.notes,'version',a.version) order by a.id)
      from public.comparison_answers a join options o on o.id=a.option_id join criteria c on c.id=a.criterion_id
      where a.wedding_id=w),'[]')
  );
$$;

-- Owners still load the full planner through budget_snapshot. Overlay the
-- same vendor records used by the scoped planner, keeping its Budget payload.
create function private.owner_vendor_package_records(w uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when private.is_member(w) then private.scoped_vendor_records(w,true) else '{}'::jsonb end;
$$;
revoke all on function private.owner_vendor_package_records(uuid) from public,anon,authenticated;
grant execute on function private.owner_vendor_package_records(uuid) to authenticated;

create or replace function public.budget_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.pre_reception_layout_snapshot(w) || private.reception_layout_fields(w)
    || private.owner_vendor_package_records(w);
$$;

-- The caller saves package facts and links an expense in separate operations.
-- The wedding lock serializes edits with Budget selections, archive, and grant changes.
create function private.save_vendor_package(w uuid, package uuid, expected integer, changes jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  prior public.quotes;
  next public.quotes;
  is_link boolean;
begin
  perform private.lock_wedding_feature(w,'vendors','edit');
  if package is null or jsonb_typeof(changes) is distinct from 'object' or changes='{}' then
    raise exception 'Invalid package fields';
  end if;
  is_link := changes ? 'expense_id';
  if (is_link and (changes - 'expense_id'<>'{}' or expected is null or changes->>'expense_id' is null))
    or changes - array['vendor_id','expense_id','package_name','pricing_basis','unit_cents','headcount',
      'minimum_spend_cents','minimum_guests','package_items','details','rating','notes'] <> '{}' then
    raise exception 'Invalid package fields';
  end if;
  select * into prior from public.quotes where wedding_id=w and id=package and is_active;
  if (prior.id is null and expected is not null)
    or (prior.id is not null and private.has_inactive_parent(w,'quotes',package)) then
    raise exception 'Package unavailable' using errcode='42501';
  end if;
  if is_link and (private.feature_permission_for(w,'budget') < 'view' or not exists(
    select from public.expenses e where e.wedding_id=w and e.id=(changes->>'expense_id')::uuid
      and e.is_active and not private.has_inactive_parent(w,'expenses',e.id)
  )) then raise exception 'Expense unavailable for this package' using errcode='42501'; end if;

  if prior.id is null then
    next := jsonb_populate_record(null::public.quotes,
      '{"pricing_basis":"fixed","notes":"","details":"","package_items":[]}'::jsonb || changes);
    if not exists(select from public.vendors where wedding_id=w and id=next.vendor_id and is_active) then
      raise exception 'Vendor unavailable' using errcode='42501';
    end if;
    insert into public.quotes(id,wedding_id,vendor_id,package_name,pricing_basis,unit_cents,headcount,
      minimum_spend_cents,minimum_guests,package_items,details,rating,notes)
    values(package,w,next.vendor_id,next.package_name,next.pricing_basis,next.unit_cents,next.headcount,
      next.minimum_spend_cents,next.minimum_guests,next.package_items,next.details,next.rating,next.notes);
    return;
  end if;

  next := jsonb_populate_record(prior,changes);
  if next is not distinct from prior then return; end if;
  if prior.version is distinct from expected then
    raise exception 'The package changed. Refresh and review.';
  end if;
  if next.vendor_id is distinct from prior.vendor_id then
    raise exception 'Package vendor cannot change';
  end if;
  update public.quotes set expense_id=next.expense_id, package_name=next.package_name, pricing_basis=next.pricing_basis,
    unit_cents=next.unit_cents, headcount=next.headcount, minimum_spend_cents=next.minimum_spend_cents,
    minimum_guests=next.minimum_guests, package_items=next.package_items, details=next.details,
    rating=next.rating, notes=next.notes
  where id=package and wedding_id=w;
end $$;

create function public.save_vendor_package(w uuid, package uuid, expected integer, changes jsonb) returns void
language sql security invoker set search_path='' as $$
  select private.save_vendor_package(w,package,expected,changes);
$$;
revoke all on function private.save_vendor_package(uuid,uuid,integer,jsonb),
  public.save_vendor_package(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function private.save_vendor_package(uuid,uuid,integer,jsonb),
  public.save_vendor_package(uuid,uuid,integer,jsonb) to authenticated;
