-- Stable IDs connect checklist rows with individual package facts.
-- A null wedding_id identifies a shared starter. Custom criteria belong to one wedding.
create table private.vendor_criterion_catalog (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid references public.weddings(id) on delete cascade,
  label text not null check(length(trim(label)) between 1 and 160),
  section text not null default '' check(length(section)<=80)
);
alter table private.vendor_criterion_catalog enable row level security;
revoke all on private.vendor_criterion_catalog from public,anon,authenticated;
create unique index vendor_criterion_catalog_name
  on private.vendor_criterion_catalog(wedding_id,lower(trim(label))) nulls not distinct;

insert into private.vendor_criterion_catalog(label,section) values
  ('Guest capacity','Space & ceremony'),
  ('Indoor ceremony or rain backup','Space & ceremony'),
  ('Getting-ready suites','Space & ceremony'),
  ('Accessible ceremony and reception spaces','Space & ceremony'),
  ('Tables, chairs and linens','Reception'),
  ('Linens','Reception'),
  ('Cocktail hour','Reception'),
  ('Open bar','Reception'),
  ('Wedding cake','Reception'),
  ('Outside caterers allowed','Terms'),
  ('Minimum spend and fees','Terms'),
  ('Setup and breakdown time','Terms'),
  ('Service style','Food & service'),
  ('Entrée choices','Food & service'),
  ('Dietary accommodations','Food & service'),
  ('Tasting','Food & service'),
  ('Servers and bartenders','Staff & rentals'),
  ('China, glassware and linens','Staff & rentals'),
  ('Setup and cleanup','Staff & rentals'),
  ('Minimum guest count or spend','Terms'),
  ('Service and travel fees','Terms');

alter table public.comparison_criteria add column catalog_id uuid references private.vendor_criterion_catalog(id);
create unique index comparison_list_catalog_criterion on public.comparison_criteria(list_id,catalog_id)
  where catalog_id is not null and is_active and not removed;

-- Preserve old rows and versions. Established boards can use the same standards
-- through the client’s unambiguous legacy label match until a member links the row.
create function private.guard_comparison_catalog_criterion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and old.catalog_id is not null and new.catalog_id is distinct from old.catalog_id then
    raise exception 'The reusable criterion cannot be reassigned';
  end if;
  if tg_op='INSERT' and new.catalog_id is null then
    select c.id into new.catalog_id from private.vendor_criterion_catalog c
    where c.wedding_id is null and lower(trim(c.label))=lower(trim(new.label))
      and not exists(select from public.comparison_criteria existing
        where existing.list_id=new.list_id and existing.catalog_id=c.id and existing.is_active and not existing.removed);
  end if;
  if new.catalog_id is not null and not exists(select from private.vendor_criterion_catalog c
    where c.id=new.catalog_id and (c.wedding_id is null or c.wedding_id=new.wedding_id)) then
    raise exception 'Criterion unavailable for this wedding' using errcode='42501';
  end if;
  return new;
end $$;
create trigger comparison_catalog_guard before insert or update of catalog_id on public.comparison_criteria
  for each row execute function private.guard_comparison_catalog_criterion();

create function private.guard_package_criteria() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(new.package_items) is distinct from 'array' then return new; end if;
  if exists(select from jsonb_array_elements(new.package_items) item
    where item->>'criterion_id' is not null and not exists(select from private.vendor_criterion_catalog c
      where c.id=case when item->>'criterion_id' ~
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (item->>'criterion_id')::uuid end
      and (c.wedding_id is null or c.wedding_id=new.wedding_id))) then
    raise exception 'Criterion unavailable for this wedding' using errcode='42501';
  end if;
  if exists(select from jsonb_array_elements(new.package_items) item where item->>'criterion_id' is not null
    group by item->>'criterion_id' having count(*)>1) then
    raise exception 'Each reusable criterion can appear once per package';
  end if;
  return new;
end $$;
create trigger package_criteria_guard before insert or update of package_items on public.quotes
  for each row execute function private.guard_package_criteria();

alter table public.comparison_answers drop constraint comparison_answers_offer_check,
  add constraint comparison_answers_offer_check
    check(offer in ('included','extra','conditional','unavailable','unknown','inherit','package'));

create function private.guard_comparison_package_decision() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.offer='package' and not exists(select from public.comparison_options o
    where o.id=new.option_id and o.wedding_id=new.wedding_id and o.quote_id is not null) then
    raise exception 'Only a package column can use a package answer';
  end if;
  return new;
end $$;
create trigger comparison_package_decision_guard before insert or update of offer on public.comparison_answers
  for each row execute function private.guard_comparison_package_decision();

revoke all on function private.guard_comparison_catalog_criterion(), private.guard_package_criteria(),
  private.guard_comparison_package_decision() from public,anon,authenticated;

alter function private.scoped_vendor_records(uuid,boolean) rename to package_vendor_records;
create function private.scoped_vendor_records(w uuid, see_budget boolean) returns jsonb
language sql stable set search_path='' as $$
  with existing as materialized (select private.package_vendor_records(w,see_budget) as snapshot)
  select snapshot || jsonb_build_object(
    'vendor_criteria_ready',true,
    'criterion_catalog',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'label',c.label,'section',c.section)
      order by c.section,c.label,c.id) from private.vendor_criterion_catalog c where c.wedding_id is null or c.wedding_id=w),'[]'),
    'comparison_criteria',coalesce((select jsonb_agg(entry || jsonb_build_object('catalog_id',c.catalog_id) order by ord)
      from jsonb_array_elements(snapshot->'comparison_criteria') with ordinality as rows(entry,ord)
      join public.comparison_criteria c on c.id=(entry->>'id')::uuid and c.wedding_id=w),'[]')
  ) from existing;
$$;
revoke all on function private.scoped_vendor_records(uuid,boolean) from public,anon,authenticated;

create or replace function private.valid_package_items(items jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare item jsonb;
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>100 then return false; end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object'
      or item - array['label','offer','notes','addon_cents','criterion_id'] <> '{}'
      or jsonb_typeof(item->'label') is distinct from 'string'
      or length(trim(item->>'label')) not between 1 and 160
      or coalesce(item->>'offer','') not in ('included','unavailable','extra','unknown','conditional')
      or jsonb_typeof(item->'notes') is distinct from 'string'
      or length(item->>'notes')>4000
      or (item->>'criterion_id' is not null and jsonb_typeof(item->'criterion_id')<>'string') then return false; end if;
    if item->>'addon_cents' is not null and (
      item->>'offer'<>'extra' or jsonb_typeof(item->'addon_cents')<>'number'
      or item->>'addon_cents' !~ '^[0-9]{1,10}$' or (item->>'addon_cents')::numeric>1000000000
    ) then return false; end if;
  end loop;
  return true;
end $$;
alter table public.quotes add check(private.valid_package_items(package_items));

-- Apply a deliberate selection to one checklist or several packages in one
-- transaction. Existing package answers and comparison decisions stay intact.
create function private.apply_vendor_criteria(w uuid, request jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  target_list uuid;
  packages uuid[];
  selection uuid[];
  title text;
  group_name text;
  chosen uuid;
  criterion private.vendor_criterion_catalog;
  q public.quotes;
  items jsonb;
  existing_index integer;
  existing_count integer;
  position_next integer;
  existing_row uuid;
begin
  perform private.lock_wedding_feature(w,'vendors','edit');
  if jsonb_typeof(request) is distinct from 'object'
    or request - array['list_id','package_ids','criterion_ids','custom_label','custom_section'] <> '{}'
    or jsonb_typeof(request->'criterion_ids') is distinct from 'array'
    or jsonb_array_length(request->'criterion_ids')>100
    or (request ? 'package_ids' and (jsonb_typeof(request->'package_ids') is distinct from 'array'
      or jsonb_array_length(request->'package_ids')>100)) then
    raise exception 'Invalid criterion selection';
  end if;
  target_list := (request->>'list_id')::uuid;
  packages := array(select distinct value::uuid from jsonb_array_elements_text(request->'package_ids'));
  selection := array(select distinct value::uuid from jsonb_array_elements_text(request->'criterion_ids'));
  title := coalesce(trim(request->>'custom_label'),'');
  group_name := coalesce(trim(request->>'custom_section'),'');
  if (target_list is null) = (cardinality(packages)=0)
    or (title='' and cardinality(selection)=0) or length(title)>160 or length(group_name)>80 then
    raise exception 'Choose criteria and a checklist or packages';
  end if;
  if target_list is not null and not exists(select from public.comparison_lists
    where wedding_id=w and id=target_list and is_active) then
    raise exception 'Comparison unavailable' using errcode='42501';
  end if;
  if exists(select from unnest(packages) as chosen_package(id) where not exists(select from public.quotes
    where wedding_id=w and id=chosen_package.id and is_active
      and not private.has_inactive_parent(w,'quotes',id))) then
    raise exception 'Package unavailable' using errcode='42501';
  end if;
  if exists(select from unnest(selection) as picked(id) where not exists(select from private.vendor_criterion_catalog c
    where c.id=picked.id and (c.wedding_id is null or c.wedding_id=w))) then
    raise exception 'Criterion unavailable for this wedding' using errcode='42501';
  end if;

  if title<>'' then
    select c.id into chosen from private.vendor_criterion_catalog c
      where (c.wedding_id is null or c.wedding_id=w) and lower(trim(c.label))=lower(title)
      order by c.wedding_id nulls first limit 1;
    if chosen is null then
      insert into private.vendor_criterion_catalog(wedding_id,label,section) values(w,title,group_name)
      returning id into chosen;
    end if;
    selection := array_append(selection,chosen);
  end if;

  if target_list is not null then
    select coalesce(max(c.position),0) into position_next from public.comparison_criteria c
      where c.list_id=target_list and c.is_active and not c.removed;
    for criterion in select * from private.vendor_criterion_catalog
      where id=any(selection) order by section,label,id loop
      if exists(select from public.comparison_criteria c where c.list_id=target_list
        and c.is_active and not c.removed and c.catalog_id=criterion.id) then continue; end if;
      select count(*),(array_agg(c.id))[1] into existing_count,existing_row from public.comparison_criteria c
        where c.list_id=target_list and c.is_active and not c.removed and c.catalog_id is null
          and lower(trim(c.label))=lower(trim(criterion.label));
      if existing_count=1 then
        update public.comparison_criteria set catalog_id=criterion.id where id=existing_row;
      elsif existing_count=0 then
        position_next := least(position_next+10,1000000);
        insert into public.comparison_criteria(wedding_id,list_id,label,section,position,catalog_id)
          values(w,target_list,criterion.label,criterion.section,position_next,criterion.id);
      else
        raise exception 'More than one row is named %. Rename one before adding this criterion.',criterion.label;
      end if;
    end loop;
    return;
  end if;

  for q in select * from public.quotes where wedding_id=w and id=any(packages) order by id loop
    items := q.package_items;
    for criterion in select * from private.vendor_criterion_catalog
      where id=any(selection) order by section,label,id loop
      if exists(select from jsonb_array_elements(items) item
        where item->>'criterion_id'=criterion.id::text) then continue; end if;
      select count(*),min(ord-1) into existing_count,existing_index
        from jsonb_array_elements(items) with ordinality as item(item,ord)
        where item->>'criterion_id' is null and lower(trim(item->>'label'))=lower(trim(criterion.label));
      if existing_count=1 then
        items := jsonb_set(items,array[existing_index::text,'criterion_id'],to_jsonb(criterion.id));
      elsif existing_count=0 then
        items := items || jsonb_build_array(jsonb_build_object(
          'criterion_id',criterion.id,'label',criterion.label,'offer','unknown','notes',''));
      else
        raise exception 'More than one item in % is named %. Rename one before applying this criterion.',
          q.package_name,criterion.label;
      end if;
    end loop;
    if items is distinct from q.package_items then
      update public.quotes set package_items=items where id=q.id;
    end if;
  end loop;
end $$;

create function public.apply_vendor_criteria(w uuid, request jsonb) returns void
language sql security invoker set search_path='' as $$
  select private.apply_vendor_criteria(w,request);
$$;
revoke all on function private.apply_vendor_criteria(uuid,jsonb),
  public.apply_vendor_criteria(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.apply_vendor_criteria(uuid,jsonb),
  public.apply_vendor_criteria(uuid,jsonb) to authenticated;
