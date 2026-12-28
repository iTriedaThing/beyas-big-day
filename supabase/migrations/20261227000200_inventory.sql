-- One version per editable record. Components and table selections belong to a
-- single recipe revision. All changes enter through locked commands or Archive.
create table public.inventory_records (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id),
  kind text not null check(kind in ('category','item','arrangement','acquisition','container','packing')),
  name text not null check(length(btrim(name)) between 1 and 200),
  fields jsonb not null check(jsonb_typeof(fields)='object' and octet_length(fields::text)<=100000),
  version integer not null default 1,
  is_active boolean not null default true
);
create index inventory_by_wedding on public.inventory_records(wedding_id,kind) where is_active;
create unique index inventory_category_names on public.inventory_records(wedding_id,lower(name))
  where is_active and kind='category';
alter table public.inventory_records enable row level security;
revoke all on public.inventory_records from public,anon,authenticated;
-- Collaborators only receive redacted snapshots via F06.
create policy owner_inventory on public.inventory_records for select to authenticated
  using (is_active and private.is_member(wedding_id));
grant select on public.inventory_records to authenticated;
-- Keep Realtime payloads free of prices, photos and other source fields.
-- A revision also reaches owners when an archived row stops matching RLS.
create table public.inventory_changes (
  wedding_id uuid primary key references public.weddings(id),
  revision bigint not null default 1
);
alter table public.inventory_changes enable row level security;
revoke all on public.inventory_changes from public,anon,authenticated;
grant select on public.inventory_changes to authenticated;
create policy inventory_notifications on public.inventory_changes for select to authenticated
  using(private.is_member(wedding_id));
alter publication supabase_realtime add table public.inventory_changes;
create function private.inventory_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.inventory_changes(wedding_id) values(coalesce(new.wedding_id,old.wedding_id))
  on conflict (wedding_id) do update set revision=public.inventory_changes.revision+1;
  return null;
end $$;
revoke all on function private.inventory_changed() from public,anon,authenticated;

-- Every registered feature now supports the four non-empty levels.
create or replace function private.supports_feature_permission(feature private.wedding_feature, permission private.feature_permission)
returns boolean language sql immutable set search_path='' as $$
  select feature in ('guests','moodboard','planning','schedule','itinerary','archive','seating','menu','budget','vendors','inventory')
    and permission>'none';
$$;

insert into private.archive_types values ('inventory_records');
alter function private.scoped_record_feature(text) rename to feature_before_inventory;
create function private.scoped_record_feature(kind text) returns private.wedding_feature
language sql immutable set search_path='' as $$
  select case when kind='inventory_records' then 'inventory'::private.wedding_feature
    else private.feature_before_inventory(kind) end;
$$;
revoke all on function private.scoped_record_feature(text) from public,anon,authenticated;
create trigger version_guard before update on public.inventory_records for each row execute function private.guard_edit();
create trigger audit_changes after update on public.inventory_records for each row execute function private.audit_record();
create trigger purge_archive after delete on public.inventory_records for each row execute function private.clear_archive_entry();

create function private.seed_inventory(w uuid) returns void language sql set search_path='' as $$
  insert into public.inventory_records(wedding_id,kind,name,fields)
  select w,'category',label,jsonb_build_object('position',n) from unnest(array[
    'Ceremony décor','Reception décor','Centerpieces','Florals and greenery','Lighting',
    'Signage','Table settings','Linens','Stationery','Wedding favors','Attire and accessories',
    'Personal belongings','Emergency supplies','Assembly supplies','Miscellaneous'
  ]) with ordinality c(label,n);
$$;
create function private.new_inventory() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.seed_inventory(new.id);
  return new;
end $$;
revoke all on function private.new_inventory(),private.seed_inventory(uuid) from public,anon,authenticated;
select private.seed_inventory(id) from public.weddings;
create trigger inventory_revision after insert or update or delete on public.inventory_records
  for each row execute function private.inventory_changed();
create trigger inventory_starters after insert on public.weddings for each row execute function private.new_inventory();

-- Recheck the active graph on save, archive and restore. The wedding lock
-- also serializes changes to different rows drawing on the same materials.
create function private.inventory_integrity() returns trigger language plpgsql security definer set search_path='' as $$
declare
  w uuid:=new.wedding_id;
  f jsonb:=new.fields;
  k text;
  v jsonb;
  allowed text[];
  err text;
begin
  if tg_op='UPDATE' and not old.is_active and new.is_active and f?'expense_id' and exists(
    select from public.expenses e where e.wedding_id=w and e.id::text=f->>'expense_id' and e.agreed_cents <
    (select sum((r.fields->>'cost_cents')::numeric) from public.inventory_records r where r.wedding_id=w
      and r.is_active and r.fields->>'expense_id'=e.id::text)
  ) then raise exception 'Review existing receipt allocations before restoring this record.'; end if;
  if tg_op='UPDATE' and old.kind='arrangement' and coalesce((old.fields->>'completed')::numeric,0)>0
    and (old.fields->'components' is distinct from f->'components' or not new.is_active) then
    raise exception 'Unpack and release completed assemblies before changing or archiving this recipe.';
  end if;
  if tg_op='UPDATE' and old.kind='item' and old.fields->>'unit' is distinct from f->>'unit'
    and exists(select from public.inventory_records r where r.wedding_id=w and
      (r.fields->>'item_id'=new.id::text or r.fields->>'target_id'=new.id::text
       or r.fields->'components' @> jsonb_build_array(jsonb_build_object('id',new.id)))) then
    raise exception 'This unit is already in use. Create a separate item for another unit.';
  end if;
  allowed:=case new.kind
    when 'category' then array['position']
    when 'container' then array['location','person','handling','status']
    when 'packing' then array['target_id','container_id','quantity','released']
    when 'acquisition' then array['item_id','method','quantity','received','damaged','returned','cost_cents',
      'expense_id','supplier','ordered_on','due_on','return_on','return_instructions','done','notes','person']
    else array['quantity','description','person','notes','photo_path','assembly','setup','handling','breakdown',
      'return_on','return_instructions','done','location','event','move_to','move_when','move_person','move_instructions']
      || case new.kind when 'item' then array['category_id','unit','spare','pack','method','supplier','url','vendor_id',
        'unit_cents','wishlist','storage','color','size','tags']
        else array['completed','components','minutes','mode','tables'] end end;
  if f-allowed <> '{}' then raise exception 'Unknown inventory field'; end if;
  for k,v in select * from jsonb_each(f) loop
    if k in ('quantity','received','damaged','returned','unit_cents','cost_cents','completed','spare','pack','minutes','position') then
      if jsonb_typeof(v)<>'number' or v::numeric not between 0 and 1000000000 or round(v::numeric,3)<>v::numeric
        or ((k in ('unit_cents','cost_cents','position','completed') or new.kind='arrangement') and trunc(v::numeric)<>v::numeric)
      then raise exception 'Invalid quantity or amount for %',k; end if;
    elsif k in ('wishlist','done','released') then
      if jsonb_typeof(v)<>'boolean' then raise exception 'Expected a checkbox'; end if;
    elsif k in ('tables','components') then
      if jsonb_typeof(v)<>'array' then raise exception 'Expected a list'; end if;
    elsif jsonb_typeof(v)<>'string' or length(v#>>'{}')>4000 then raise exception 'Invalid inventory text';
    end if;
  end loop;
  if f->>'mode' not in ('manual','all','selected') or f->>'status' not in ('packing','ready','loaded','delivered')
    or f->>'method' not in ('buy','owned','rent','borrow','make','provided')
    or (new.kind='acquisition' and not f?'method')
    or (coalesce(f->>'url','')<>'' and f->>'url' !~* '^https?://')
    or (new.kind in ('acquisition','packing') and coalesce((f->>'quantity')::numeric,0)<=0)
    or (new.kind='acquisition' and (coalesce((f->>'received')::numeric,0)>(f->>'quantity')::numeric
      or coalesce((f->>'damaged')::numeric,0)+coalesce((f->>'returned')::numeric,0)>coalesce((f->>'received')::numeric,0)))
    then raise exception 'Review the method, quantity, delivery and returned amounts.'; end if;

  if exists(select from jsonb_array_elements(f->'tables') t where jsonb_typeof(t)<>'string')
    then raise exception 'Invalid table reference'; end if;
  if exists(select from jsonb_array_elements(f->'components') p
    where jsonb_typeof(p)<>'object' or p-array['id','quantity','consumed']<>'{}'
      or jsonb_typeof(p->'quantity') is distinct from 'number' or jsonb_typeof(p->'consumed')<>'boolean'
      or (p->>'quantity')::numeric not between 0.001 and 1000000
      or round((p->>'quantity')::numeric,3)<>(p->>'quantity')::numeric)
    or exists(select from jsonb_array_elements(f->'components') p group by p->>'id' having count(*)>1)
    then raise exception 'Use one positive quantity per component.'; end if;

  with recursive rows as materialized (
    select id::text id,kind,fields d from public.inventory_records where wedding_id=w and is_active
  ), parts as (
    select r.id parent,p->>'id' child,(p->>'quantity')::numeric units,coalesce((d->>'completed')::numeric,0) finished
    from rows r cross join lateral jsonb_array_elements(d->'components') p
  ), paths(parent,child) as (
    select parent,child from parts union select a.parent,b.child from paths a join parts b on b.parent=a.child
  ), stock(id,delta) as (
    select d->>'item_id', coalesce((d->>'received')::numeric,0)-coalesce((d->>'damaged')::numeric,0)
      -coalesce((d->>'returned')::numeric,0) from rows where kind='acquisition'
    union all select id,(d->>'completed')::numeric from rows where kind='arrangement'
    union all select child,-units*finished from parts
    union all select d->>'target_id',-(d->>'quantity')::numeric from rows where kind='packing' and not coalesce((d->>'released')::boolean,false)
  )
  select case
    when exists(select from paths where parent=child) then 'Remove the circular arrangement link.'
    when exists(select from parts p left join rows r on r.id=p.child and r.kind in ('item','arrangement')
      where r.id is null or (r.kind='arrangement' and trunc(units)<>units))
      then 'Choose active components and whole subassemblies. Remove recipe links before archiving.'
    when exists(select from rows r where
      (r.kind='acquisition' and not exists(select from rows i where i.kind='item' and i.id=r.d->>'item_id'))
      or (r.kind='packing' and not exists(select from rows t where t.id=r.d->>'target_id' and
        (t.kind='item' or (t.kind='arrangement' and trunc((r.d->>'quantity')::numeric)=(r.d->>'quantity')::numeric))))
      or (r.d?'container_id' and not exists(select from rows c where c.id=r.d->>'container_id' and c.kind='container')))
      then 'Review acquisition and packing links. Unpack or archive linked rows first.'
    when exists(select from stock group by id having sum(delta)<0)
      then 'Not enough available. Review packed quantities and completed assemblies.'
  end into err;
  if err is not null then raise exception '%',err; end if;
  return new;
end $$;
revoke all on function private.inventory_integrity() from public,anon,authenticated;
create trigger inventory_integrity after insert or update on public.inventory_records
  for each row execute function private.inventory_integrity();

-- References to other features are optional. Hide inactive links, never delete
-- the inventory row or edit the referenced feature as a side effect.
create function private.save_inventory(w uuid,record_id uuid,kind text,expected integer,changes jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  prior public.inventory_records;
  f jsonb;
  label text;
  cap bigint;
begin
  perform private.lock_wedding_feature(w,'inventory','edit');
  if changes?'name' and jsonb_typeof(changes->'name')<>'string' then raise exception 'Enter a name'; end if;
  if record_id is null or jsonb_typeof(changes) is distinct from 'object' or changes='{}'
    then raise exception 'Inventory changes required'; end if;
  if (changes ?| array['unit_cents','cost_cents','expense_id'] and private.feature_permission_for(w,'budget')<'view')
    or (changes?'vendor_id' and private.feature_permission_for(w,'vendors')<'view')
    or (changes ?| array['tables','mode'] and private.feature_permission_for(w,'seating')<'view')
    then raise exception 'Related feature unavailable' using errcode='42501'; end if;
  select * into prior from public.inventory_records r where r.wedding_id=w and r.id=record_id for update;
  if prior.id is not null and (not prior.is_active or prior.kind is distinct from kind)
    then raise exception 'Record unavailable' using errcode='42501'; end if;
  f:=jsonb_strip_nulls(coalesce(prior.fields,'{}') || (changes-'name'));
  label:=btrim(coalesce(changes->>'name',prior.name));
  if prior.fields=f and prior.name=label then return; end if;
  if expected is distinct from prior.version then raise exception 'This record changed. Refresh and review.'; end if;
  if (changes->>'category_id' is not null and not exists(select from public.inventory_records c
        where c.wedding_id=w and c.kind='category' and c.is_active and c.id::text=f->>'category_id'))
    or (changes->>'vendor_id' is not null and not exists(select from public.vendors v
        where v.wedding_id=w and v.is_active and v.id::text=f->>'vendor_id'))
    or exists(select from jsonb_array_elements_text(changes->'tables') t where not exists(
        select from public.seating_units s where s.wedding_id=w and s.event='reception' and s.is_active and s.id::text=t))
    then raise exception 'Related record unavailable' using errcode='42501'; end if;
  if f?'expense_id' and changes ?| array['expense_id','cost_cents'] then
    select agreed_cents into cap from public.expenses e where e.id::text=f->>'expense_id' and e.wedding_id=w
      and e.is_active and not private.has_inactive_parent(w,'expenses',e.id);
    if not found then raise exception 'Expense unavailable' using errcode='42501'; end if;
    if cap < coalesce((f->>'cost_cents')::bigint,0)+(select coalesce(sum((r.fields->>'cost_cents')::bigint),0)
      from public.inventory_records r where r.wedding_id=w and r.is_active and r.id<>record_id
      and r.fields->>'expense_id'=f->>'expense_id')
      then raise exception 'Line amounts exceed this agreement. Enter only this item’s share.'; end if;
  end if;
  if changes->>'photo_path' is not null and (
    f->>'photo_path' !~ ('^'||w::text||'/'||record_id::text||'/[0-9a-f-]{36}[.](jpg|png|webp)$')
    or not exists(select from storage.objects o where o.bucket_id='inventory-photos' and o.name=f->>'photo_path')
    or exists(select from private.archive_files a where a.bucket='inventory-photos' and a.path=f->>'photo_path'))
    then raise exception 'Photo unavailable' using errcode='42501'; end if;
  if prior.id is null then
    insert into public.inventory_records(id,wedding_id,kind,name,fields) values(record_id,w,kind,label,f);
  else
    update public.inventory_records set name=label,fields=f where id=record_id and wedding_id=w;
  end if;
end $$;
create function public.save_inventory(w uuid,record_id uuid,kind text,expected integer,changes jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.save_inventory(w,record_id,kind,expected,changes);
$$;
revoke all on function public.save_inventory(uuid,uuid,text,integer,jsonb),
  private.save_inventory(uuid,uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.save_inventory(uuid,uuid,text,integer,jsonb),
  private.save_inventory(uuid,uuid,text,integer,jsonb) to authenticated;

create function private.inventory_snapshot(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  budget boolean:=private.feature_permission_for(w,'budget')>='view';
  vendors boolean:=private.feature_permission_for(w,'vendors')>='view';
  seating boolean:=private.feature_permission_for(w,'seating')>='view';
begin
  if private.feature_permission_for(w,'inventory')<'view' then return '{}'; end if;
  return jsonb_build_object('inventory',coalesce((
    select jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'name',r.name,'version',r.version)
      || (r.fields-array['category_id','cost_cents','unit_cents','expense_id','vendor_id','tables'])
      || case when c.id is not null then jsonb_build_object('category_id',c.id) else '{}'::jsonb end
      || case when budget then jsonb_strip_nulls(jsonb_build_object('unit_cents',r.fields->'unit_cents',
          'cost_cents',r.fields->'cost_cents','expense_id',e.id)) else '{}'::jsonb end
      || case when vendors and v.id is not null then jsonb_build_object('vendor_id',v.id) else '{}'::jsonb end
      || case when r.kind='arrangement' then
          (case when seating then jsonb_build_object('tables',array(select s.id from public.seating_units s
            where s.wedding_id=w and s.is_active and s.event='reception' and r.fields->'tables' ? s.id::text order by s.id))
            else '{}'::jsonb end)
          || (case when r.fields->>'mode' in ('all','selected') then jsonb_build_object('table_count',(
            select count(*) from public.seating_units s where s.wedding_id=w and s.is_active and s.event='reception'
              and (coalesce(r.fields->'tables','[]') ? s.id::text)=(r.fields->>'mode'='selected')))
            else '{}'::jsonb end) else '{}'::jsonb end
      order by r.kind,lower(r.name),r.id)
    from public.inventory_records r
    left join public.inventory_records c on c.wedding_id=w and c.is_active and c.id::text=r.fields->>'category_id'
    left join public.vendors v on vendors and v.wedding_id=w and v.is_active and v.id::text=r.fields->>'vendor_id'
    left join public.expenses e on budget and e.wedding_id=w and e.is_active and e.id::text=r.fields->>'expense_id'
      and not private.has_inactive_parent(w,'expenses',e.id)
    where r.wedding_id=w and r.is_active
  ),'[]'::jsonb));
end $$;
revoke all on function private.inventory_snapshot(uuid) from public,anon,authenticated;
grant execute on function private.inventory_snapshot(uuid) to authenticated;
create or replace function public.budget_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.pre_reception_layout_snapshot(w) || private.reception_layout_fields(w)
    || private.owner_vendor_package_records(w) || private.inventory_snapshot(w);
$$;

alter function private.shared_planner_snapshot(uuid) rename to snapshot_before_inventory;
revoke all on function private.snapshot_before_inventory(uuid) from public,anon,authenticated;
create function private.shared_planner_snapshot(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare doc jsonb:=private.snapshot_before_inventory(w);
begin
  if doc is null or private.feature_permission_for(w,'inventory')<'view' then return doc; end if;
  return jsonb_set(doc,'{wedding}',(doc->'wedding') || (select jsonb_build_object('wedding_date',wedding_date)
    from public.weddings where id=w)) || private.inventory_snapshot(w);
end $$;
revoke all on function private.shared_planner_snapshot(uuid) from public,anon;
grant execute on function private.shared_planner_snapshot(uuid) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('inventory-photos','inventory-photos',false,5242880,array['image/jpeg','image/png','image/webp']);
create function private.inventory_photo(path text, staging boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.inventory_records r where r.id::text=split_part(path,'/',2)
    and r.wedding_id::text=split_part(path,'/',1) and r.is_active and r.kind in ('item','arrangement')
    and path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$'
    and case when staging then private.feature_permission_for(r.wedding_id,'inventory')>='edit'
        and r.fields->>'photo_path' is distinct from path
      else private.feature_permission_for(r.wedding_id,'inventory')>='view' and r.fields->>'photo_path'=path end);
$$;
revoke all on function private.inventory_photo(text,boolean) from public,anon;
grant execute on function private.inventory_photo(text,boolean) to authenticated;
create policy inventory_photo_read on storage.objects for select to authenticated using (
  bucket_id='inventory-photos' and (private.inventory_photo(name,false) or
  (storage.allow_only_operation('storage.object.upload') and private.inventory_photo(name,true))));
create policy inventory_photo_insert on storage.objects for insert to authenticated
  with check(bucket_id='inventory-photos' and private.inventory_photo(name,true));

create function private.inventory_file_cleanup() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    if exists(select from public.inventory_records r where r.wedding_id=old.wedding_id and
      (r.fields->>'item_id'=old.id::text or r.fields->>'target_id'=old.id::text
       or r.fields->>'container_id'=old.id::text
       or r.fields->'components' @> jsonb_build_array(jsonb_build_object('id',old.id)))) then
      raise exception 'Permanently remove or relink dependent archived inventory records first.';
    end if;
    insert into private.archive_files select old.wedding_id,'inventory-photos',o.name from storage.objects o
      where o.bucket_id='inventory-photos' and o.name like old.wedding_id::text||'/'||old.id::text||'/%'
      on conflict do nothing;
  elsif old.fields?'photo_path' and old.fields->'photo_path' is distinct from new.fields->'photo_path' then
    insert into private.archive_files values(old.wedding_id,'inventory-photos',old.fields->>'photo_path') on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function private.inventory_file_cleanup() from public,anon,authenticated;
create trigger inventory_cleanup after update or delete on public.inventory_records
  for each row execute function private.inventory_file_cleanup();

-- The impact preview includes every private file that purge will queue.
alter function private.archive_impact(private.archive_entries) rename to impact_before_inventory;
create function private.archive_impact(entry private.archive_entries) returns jsonb language sql stable set search_path='' as $$
  select private.impact_before_inventory(entry) || coalesce((
    select jsonb_build_object('picture_files',jsonb_agg(jsonb_build_object(
      'id',o.bucket_id||'/'||o.name,'label',o.name) order by o.name))
    from storage.objects o where entry.kind='inventory_records' and o.bucket_id='inventory-photos'
      and o.name like entry.wedding_id::text||'/'||entry.record_id::text||'/%' having count(*)>0
  ),'{}'::jsonb);
$$;
revoke all on function private.archive_impact(private.archive_entries) from public,anon,authenticated;
create or replace function private.can_clean_archive_file(w uuid, bucket text) returns boolean
language sql stable set search_path='' as $$
  select private.wedding_owner(w) or (
    private.feature_permission_for(w,'archive') >= 'delete' and
    case bucket when 'menu-photos' then private.feature_permission_for(w,'menu') >= 'delete'
      when 'inventory-photos' then private.feature_permission_for(w,'inventory') >= 'delete'
      when 'vendor-photos' then private.feature_permission_for(w,'vendors') >= 'delete' else false end
  );
$$;
create or replace function private.pending_archive_files(w uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not (private.can_clean_archive_file(w,'menu-photos') or private.can_clean_archive_file(w,'vendor-photos')
    or private.can_clean_archive_file(w,'inventory-photos')) then raise exception 'Archive access required'; end if;
  delete from private.archive_files f where wedding_id=w and private.can_clean_archive_file(w,f.bucket)
    and not exists(select from storage.objects o where o.bucket_id=f.bucket and o.name=f.path);
  return coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'path',path)) from private.archive_files f
    where wedding_id=w and private.can_clean_archive_file(w,f.bucket)),'[]'::jsonb);
end $$;
