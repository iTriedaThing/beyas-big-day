\set ON_ERROR_STOP on
begin;
\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql
\ir ../supabase/migrations/20261203131541_shared_reception_floor_plan.sql

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %',message; end if;
end $$;
create function pg_temp.reject(statement text, message text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if position(message in sqlerrm)>0 then return; end if;
    raise;
  end;
  raise exception 'Expected error containing %',message;
end $$;

insert into auth.users(id) values(gen_random_uuid()) returning id as owner \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as editor \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as viewer \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as outsider \gset
insert into public.weddings(name,planning_headcount) values('Package tests',70) returning id as w \gset
insert into public.weddings(name) values('Another wedding') returning id as other \gset
insert into public.wedding_members(wedding_id,user_id,display_name,is_owner) values
  (:'w',:'owner','Owner',true),(:'w',:'editor','Vendor editor',false),
  (:'w',:'viewer','Vendor viewer',false),(:'other',:'outsider','Another owner',true);
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
insert into public.vendors(wedding_id,name) values(:'w','Example catering') returning id as vendor \gset
insert into public.categories(wedding_id,name) values(:'w','Catering') returning id as category \gset
insert into public.expenses(wedding_id,category_id,vendor_id,title,target_cents)
values(:'w',:'category',:'vendor','Existing expense',90000) returning id as expense \gset
insert into public.expenses(wedding_id,category_id,vendor_id,title)
values(:'w',:'category',:'vendor','Existing agreement') returning id as agreement \gset
insert into public.quotes(wedding_id,expense_id,vendor_id,package_name,pricing_basis,unit_cents)
values(:'w',:'agreement',:'vendor','Legacy package','fixed',50500) returning id as legacy \gset
update public.expenses set booked_quote_id=:'legacy',agreed_cents=50500 where id=:'agreement';

reset role;
\ir ../supabase/migrations/20261203133524_vendor_packages.sql
set local role authenticated;
select public.update_feature_grant(:'w',:'viewer','vendors','view');
select public.update_feature_grant(:'w',:'editor','vendors','edit');
select set_config('request.jwt.claim.sub',:'editor',true);
select gen_random_uuid() as package, gen_random_uuid() as board \gset
select jsonb_build_object('vendor_id',:'vendor','package_name','Garden package','pricing_basis','per_person',
  'minimum_spend_cents',120000,'minimum_guests',100,'package_items',
  '[{"label":"Linens","offer":"included","notes":"Thirty colors"},{"label":"Lighting","offer":"extra","notes":"Ask about setup","addon_cents":0}]'::jsonb) as changes \gset
select public.save_vendor_package(:'w',:'package',null,:'changes');
select public.save_vendor_package(:'w',:'package',null,:'changes');
select pg_temp.assert((select q->'unit_cents'='null' and q->'minimum_guests'='100'
  and q->'package_items'->1->'addon_cents'='0' and not q?'expense_id'
  from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'quotes') q where q->>'id'=:'package'),
  'Vendor editor can save standalone terms before knowing price, and can retry');
select public.create_comparison(:'w',:'board','Shortlist','[]',:'vendor',:'package');
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'comparison_options'->0->>'quote_id'=:'package',
  'standalone package can be compared immediately');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,1,%L)',:'w',:'package',
  jsonb_build_object('expense_id',:'expense')),'Expense unavailable');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,1,%L)',:'w',:'legacy',
  '{"notes":"Change booked terms"}'),'Booked quotes are preserved');

select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'quotes' @> jsonb_build_array(jsonb_build_object('id',:'package')),
  'separate Vendor View member sees the shared package');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,1,%L)',:'w',:'package',
  '{"notes":"Denied"}'),'Feature access required');
select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w') is null,'outsider sees no package data');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,1,%L)',:'w',:'package',
  '{"notes":"Denied"}'),'Feature access required');

select set_config('request.jwt.claim.sub',:'owner',true);
select public.save_vendor_package(:'w',:'package',1,jsonb_build_object('expense_id',:'expense'));
select public.save_vendor_package(:'w',:'package',1,jsonb_build_object('expense_id',:'expense'));
select pg_temp.assert((select target_cents=90000 and preferred_quote_id is null and agreed_cents is null
  from public.expenses where id=:'expense'),'linking never selects a quote or changes the planned amount');
select pg_temp.reject(format('select public.save_planning_record(%L,%L,%L,1,%L)',:'w','expenses',:'expense',
  jsonb_build_object('preferred_quote_id',:'package')),'Enter a quote price');
select public.save_vendor_package(:'w',:'package',2,'{"unit_cents":1000,"headcount":70}');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,2,%L)',:'w',:'package',
  '{"notes":"Stale edit"}'),'The package changed');
select public.save_planning_record(:'w','expenses',:'expense',1,jsonb_build_object('preferred_quote_id',:'package'));
select pg_temp.assert((select e->'forecast_cents'='70000' from jsonb_array_elements(
  public.shared_planner_snapshot(:'w')->'expenses') e where e->>'id'=:'expense'),
  'Forecast uses price and saved headcount without minimums or extras');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,3,%L)',:'w',:'package',
  '{"headcount":null}'),'Clear this preferred quote');
select public.delete_record('quotes',:'package',3);
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'w')->'comparison_options')=0,
  'archiving a package hides its comparison columns');
select public.save_planning_record(:'w','expenses',:'agreement',2,'{"agreed_cents":52000,"amendment_reason":"New service"}');
select pg_temp.assert((select booked_quote_id=:'legacy' and agreed_cents=52000 from public.expenses where id=:'agreement'),
  'Legacy booked reference survives explicit contract amendment');

rollback;
