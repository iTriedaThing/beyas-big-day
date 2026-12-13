\set ON_ERROR_STOP on
begin;
\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql
\ir ../supabase/migrations/20261203131541_shared_reception_floor_plan.sql
\ir ../supabase/migrations/20261207231129_reception_room_expansion.sql
\ir ../supabase/migrations/20261212214414_planner_invitation_email.sql
\ir ../supabase/migrations/20261213054923_menu_service_style.sql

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
select public.save_menu_service_style(:'w','plated','buffet',0);
select public.resize_reception_room(:'w',0,gen_random_uuid(),'wider');
select public.budget_snapshot(:'w')->'reception_layout' as saved_layout \gset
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
\ir ../supabase/migrations/20261213235806_vendor_packages.sql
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
select pg_temp.assert((select not (doc ? 'reception_layout') and not (doc->'wedding' ? 'menu_service_style')
  from (select public.shared_planner_snapshot(:'w') as doc) snapshot),
  'Vendor View does not expose the saved menu style or reception layout');
select pg_temp.assert(not coalesce((public.budget_snapshot(:'w')->>'vendor_packages_ready')::boolean,false),
  'the legacy owner snapshot does not expose packages to a scoped member');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,1,%L)',:'w',:'package',
  '{"notes":"Denied"}'),'Feature access required');
select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w') is null,'outsider sees no package data');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,1,%L)',:'w',:'package',
  '{"notes":"Denied"}'),'Feature access required');

select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert((public.budget_snapshot(:'w')->>'vendor_packages_ready')::boolean
  and public.budget_snapshot(:'w')->'quotes' @> jsonb_build_array(jsonb_build_object('id',:'package')),
  'the owners’ full planner also loads the shared standalone package');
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

-- Seed an existing checklist answer and priority before the catalog migration.
select gen_random_uuid() as legacy_board \gset
select public.create_comparison(:'w',:'legacy_board','Existing comparison',
  '[{"label":"Linens","section":"Reception"}]',:'vendor',:'legacy');
select id as legacy_row from public.comparison_criteria where list_id=:'legacy_board' \gset
select id as legacy_option from public.comparison_options where list_id=:'legacy_board' \gset
update public.comparison_criteria set must_have=true where id=:'legacy_row';
insert into public.comparison_answers(wedding_id,list_id,criterion_id,option_id,offer,fit,notes)
values(:'w',:'legacy_board',:'legacy_row',:'legacy_option','included','no','Comparison-specific decision');

reset role;
\ir ../supabase/migrations/20261213235818_reusable_vendor_criteria.sql
set local role authenticated;
select public.shared_planner_snapshot(:'w')->'criterion_catalog' as catalog \gset
select item->>'id' as linens from jsonb_array_elements(:'catalog'::jsonb) item where item->>'label'='Linens' \gset
select pg_temp.assert((public.budget_snapshot(:'w')->>'vendor_criteria_ready')::boolean,'Owner snapshot also carries the catalog');
select pg_temp.assert((select doc->'reception_layout'=:'saved_layout'::jsonb
  and doc->'wedding' @> '{"menu_service_style":"buffet","menu_service_revision":1}'::jsonb
  from (select public.budget_snapshot(:'w') as doc) snapshot),
  'vendor migrations preserve the owner snapshot’s saved menu style and reception layout');
select public.update_feature_grant(:'w',:'editor','menu','view');
select public.update_feature_grant(:'w',:'editor','seating','view');
insert into public.vendors(wedding_id,name) values(:'w','Another example venue') returning id as vendor_b \gset
select gen_random_uuid() as first,gen_random_uuid() as second,gen_random_uuid() as third \gset
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert((select doc->'reception_layout'=:'saved_layout'::jsonb
  and doc->'wedding' @> '{"menu_service_style":"buffet","menu_service_revision":1}'::jsonb
  and (doc->>'vendor_criteria_ready')::boolean
  from (select public.shared_planner_snapshot(:'w') as doc) snapshot),
  'scoped snapshot combines vendor criteria with existing menu and seating fields when granted');
select public.save_vendor_package(:'w',:'first',null,jsonb_build_object('vendor_id',:'vendor','package_name','Garden',
  'package_items','[{"label":"Linens","offer":"included","notes":"30 colors"}]'::jsonb));
select public.save_vendor_package(:'w',:'second',null,jsonb_build_object('vendor_id',:'vendor','package_name','Atrium',
  'package_items','[{"label":"Linens","offer":"included","notes":"Only ivory"}]'::jsonb));
select public.save_vendor_package(:'w',:'third',null,jsonb_build_object('vendor_id',:'vendor_b','package_name','Courtyard',
  'package_items','[{"label":"Linens","offer":"unavailable","notes":"Bring your own"}]'::jsonb));

select jsonb_build_object('package_ids',jsonb_build_array(:'first',:'second',:'third',:'third'),
  'criterion_ids',jsonb_build_array(:'linens',:'linens'),'custom_label','Candle storage','custom_section','Logistics') as bulk \gset
select public.apply_vendor_criteria(:'w',:'bulk');
select public.apply_vendor_criteria(:'w',:'bulk');
select item->>'id' as custom from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'criterion_catalog') item
where item->>'label'='Candle storage' \gset
select pg_temp.assert((select count(*)=3 and bool_and(q->'package_items'->1->>'offer'='unknown' and q->>'version'='2')
  and array_agg(q->'package_items'->0->>'notes' order by q->>'package_name')=array['Only ivory','Bring your own','30 colors']
  from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'quotes') q
  where q->>'id' in (:'first',:'second',:'third') and q->'package_items'->1->>'criterion_id'=:'custom'
  and q->'package_items'->0->>'criterion_id'=:'linens'),
  'one batch deduplicates, retains each package’s own facts, and adds unanswered slots');

select jsonb_build_object('list_id',:'legacy_board','criterion_ids',jsonb_build_array(:'linens',:'custom')) as checklist \gset
select public.apply_vendor_criteria(:'w',:'checklist');
select public.apply_vendor_criteria(:'w',:'checklist');
select pg_temp.assert((select count(*)=2 and bool_or(c->>'id'=:'legacy_row' and c->>'catalog_id'=:'linens' and c->>'must_have'='true')
  from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'comparison_criteria') c where c->>'list_id'=:'legacy_board'),
  'adding criteria reuses the legacy row and preserves its priority');
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'comparison_answers' @>
  jsonb_build_array(jsonb_build_object('criterion_id',:'legacy_row','fit','no','notes','Comparison-specific decision')),
  'bulk add preserves the existing comparison-specific decision');

select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'criterion_catalog' @>
  jsonb_build_array(jsonb_build_object('id',:'custom','label','Candle storage')),
  'a separate Vendor View member reads the shared catalog');
select pg_temp.reject(format('select public.apply_vendor_criteria(%L,%L)',:'w',:'checklist'),'Feature access required');

select set_config('request.jwt.claim.sub',:'outsider',true);
select gen_random_uuid() as other_board \gset
select public.create_comparison(:'other',:'other_board','Other comparison','[]');
select public.apply_vendor_criteria(:'other',jsonb_build_object(
  'list_id',:'other_board','criterion_ids','[]'::jsonb,'custom_label','Other wedding fact'));
select item->>'id' as other_criterion from jsonb_array_elements(public.shared_planner_snapshot(:'other')->'criterion_catalog') item
where item->>'label'='Other wedding fact' \gset
select pg_temp.assert(not (public.shared_planner_snapshot(:'other')->'criterion_catalog' @>
  jsonb_build_array(jsonb_build_object('id',:'custom'))),'custom criteria are private to their wedding');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.reject(format('select public.apply_vendor_criteria(%L,%L)',:'w',
  jsonb_build_object('list_id',:'legacy_board','criterion_ids',jsonb_build_array(:'other_criterion'))),'Criterion unavailable');
select pg_temp.reject(format('select public.save_vendor_package(%L,%L,2,%L)',:'w',:'first',
  jsonb_build_object('package_items',jsonb_build_array(jsonb_build_object(
    'criterion_id',:'other_criterion','label','Foreign criterion','offer','unknown','notes','')))),'Criterion unavailable');

rollback;
