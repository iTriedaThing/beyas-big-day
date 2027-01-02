-- The earlier permission suites rolled back. Reapply once with committed enum changes.
\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql
\ir ../supabase/migrations/20261203131541_shared_reception_floor_plan.sql
\ir ../supabase/migrations/20261207231129_reception_room_expansion.sql
\ir ../supabase/migrations/20261212214414_planner_invitation_email.sql
\ir ../supabase/migrations/20261213054923_menu_service_style.sql
\ir ../supabase/migrations/20261213235806_vendor_packages.sql
\ir ../supabase/migrations/20261213235818_reusable_vendor_criteria.sql
\ir ../supabase/migrations/20261214000124_reception_seat_positions.sql
\ir ../supabase/migrations/20261215042444_wedding_colors.sql
\ir ../supabase/migrations/20261218000000_wedding_member_access.sql
\ir ../supabase/migrations/20261220174818_feature_access_member_email.sql
\ir ../supabase/migrations/20261225182209_itinerary_choices.sql
\ir ../supabase/migrations/20261227000100_inventory_feature.sql
\ir ../supabase/migrations/20261227000200_inventory.sql

begin;
create function pg_temp.check_inventory(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL %',message; end if; end $$;
create function pg_temp.reject_inventory(statement text, expected_error text default '42501') returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate=expected_error then return; end if;
    raise;
  end;
  raise exception 'Unexpected success %',statement;
end $$;
insert into auth.users(id) values(gen_random_uuid()) returning id as owner \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as helper \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as outsider \gset
insert into public.weddings(name) values('Inventory rehearsal') returning id as w \gset
insert into public.weddings(name) values('Other wedding') returning id as other \gset
insert into public.wedding_members(wedding_id,user_id,display_name,is_owner) values
  (:'w',:'owner','Iris',true),(:'w',:'helper','Jules',false),(:'other',:'outsider','Robin',true);
insert into public.categories(wedding_id,name) values(:'w','Decor') returning id as cat \gset
insert into public.expenses(wedding_id,category_id,title,agreed_cents)
  values(:'w',:'cat','Receipt',12000) returning id as receipt \gset
insert into public.vendors(wedding_id,name) values(:'other','Other vendor') returning id as foreign_vendor \gset
select gen_random_uuid() item,gen_random_uuid() purchase,gen_random_uuid() recipe,gen_random_uuid() pack \gset
select :'w'||'/'||:'item'||'/'||gen_random_uuid()||'.jpg' as picture \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.check_inventory(jsonb_array_length(public.budget_snapshot(:'w')->'inventory')=15,'starter categories');
select public.save_inventory(:'w',:'item','item',null,'{"name":"Lantern","unit_cents":3000}');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''item'',1,%L)',:'w',:'item',
  jsonb_build_object('vendor_id',:'foreign_vendor')));
select jsonb_build_object('name','Order','item_id',:'item','method','buy','quantity',4,'received',3,
  'cost_cents',12000,'expense_id',:'receipt') as order_data \gset
select public.save_inventory(:'w',:'purchase','acquisition',null,:'order_data');
select public.save_inventory(:'w',:'purchase','acquisition',null,:'order_data');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,gen_random_uuid(),''acquisition'',null,%L)',
  :'w',:'order_data'),'P0001');
select pg_temp.check_inventory((select count(*)=1 from public.inventory_records where kind='acquisition' and wedding_id=:'w')
  and (select agreed_cents=12000 from public.expenses where id=:'receipt'),'retry and receipt unchanged');
select public.save_inventory(:'w',:'recipe','arrangement',null,jsonb_build_object('name','Forest','quantity',8,
  'completed',3,'components',jsonb_build_array(jsonb_build_object('id',:'item','quantity',1))));
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''packing'',null,%L)',:'w',:'pack',
  jsonb_build_object('target_id',:'item','quantity',1,'name','Loose')),'P0001');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''arrangement'',1,%L)',:'w',:'recipe',
  '{"components":[]}'),'P0001');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''acquisition'',1,%L)',:'w',:'purchase',
  '{"received":-1}'),'P0001');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''acquisition'',1,%L)',:'w',:'purchase',
  '{"returned":2}'),'P0001');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,gen_random_uuid(),''arrangement'',null,%L)',
  :'w',jsonb_build_object('name','Invalid','tables',jsonb_build_array(:'foreign_vendor'))));
insert into storage.objects(bucket_id,name) values('inventory-photos',:'picture');
select public.save_inventory(:'w',:'item','item',1,jsonb_build_object('photo_path',:'picture'));
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''item'',1,%L)',:'w',:'item','{"name":"Stale"}'),'P0001');
select set_config('request.jwt.claim.sub',:'helper',true);
select pg_temp.check_inventory(not public.shared_planner_snapshot(:'w')?'inventory','no grants');
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'helper','inventory','view');
select set_config('request.jwt.claim.sub',:'helper',true);
select pg_temp.check_inventory(not exists(select from public.inventory_records) and
  not exists(select from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'inventory') r
    where r ?| array['cost_cents','unit_cents','expense_id','vendor_id','tables']) and
  exists(select from storage.objects where name=:'picture'),'view redacted and attached image readable');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''item'',2,%L)',:'w',:'item','{"name":"Denied"}'));
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'helper','inventory','edit');
select set_config('request.jwt.claim.sub',:'helper',true);
select public.save_inventory(:'w',:'item','item',2,'{"name":"Warm lantern"}');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''item'',3,%L)',:'w',:'item','{"unit_cents":9}'));
select pg_temp.reject_inventory(format('select public.delete_record(''inventory_records'',%L,3)',:'item'));
select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.check_inventory(public.shared_planner_snapshot(:'w') is null and private.inventory_snapshot(:'w')='{}'
  and not exists(select from storage.objects where name=:'picture'),'outsider denial');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''item'',3,%L)',:'w',:'item','{"name":"Denied"}'));
select pg_temp.reject_inventory(format('select public.save_inventory(%L,gen_random_uuid(),''acquisition'',null,%L)',
  :'other',jsonb_build_object('name','Other','item_id',:'item','method','buy','quantity',1)),'P0001');
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'helper','inventory','manage');
select public.update_feature_grant(:'w',:'helper','archive','delete');
select pg_temp.check_inventory(exists(select from public.record_history where record_id=:'item' and entered_by=:'helper')
  and (select fields->>'unit_cents'='3000' from public.inventory_records where id=:'item'),'audit and protected cost retained');
select set_config('request.jwt.claim.sub',:'helper',true);
select pg_temp.reject_inventory(format('select public.delete_record(''inventory_records'',%L,3)',:'item'),'P0001');
select public.save_inventory(:'w',:'pack','packing',null,jsonb_build_object('quantity',2,'name','Packed','target_id',:'recipe'));
select public.save_inventory(:'w',:'pack','packing',1,'{"released":true}');
select public.save_inventory(:'w',:'pack','packing',2,'{"released":false}');
select public.delete_record('inventory_records',:'pack',3);
select public.shared_planner_snapshot(:'w')#>>'{archive_entries,0,token}' as token \gset
select public.manage_archive(:'w',:'token','restore',null);
select pg_temp.check_inventory(exists(select from jsonb_array_elements(private.inventory_snapshot(:'w')->'inventory') r
  where r->>'id'=:'pack' and r->>'version'='5'),'restore');
select public.delete_record('inventory_records',:'pack',5);
select public.shared_planner_snapshot(:'w')#>>'{archive_entries,0,token}' as token \gset
select public.manage_archive(:'w',:'token','preview',null) as impact \gset
select public.manage_archive(:'w',:'token','purge',:'impact');
-- Membership revocation also disables direct private helpers, files and grants.
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.check_inventory(exists(select from public.inventory_changes where wedding_id=:'w' and revision>1),
  'owner revision reflects writes and archive');
select public.set_wedding_member_active(:'w',:'helper',false);
select set_config('request.jwt.claim.sub',:'helper',true);
select pg_temp.check_inventory(public.shared_planner_snapshot(:'w') is null and private.inventory_snapshot(:'w')='{}'
  and not exists(select from storage.objects where name=:'picture'),'removed helper');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''item'',3,%L)',:'w',:'item','{"name":"Denied"}'));
select set_config('request.jwt.claim.sub',:'owner',true);
select public.save_inventory(:'w',:'recipe','arrangement',1,'{"completed":0}');
select pg_temp.reject_inventory(format('select public.save_inventory(%L,%L,''arrangement'',2,%L)',:'w',:'recipe',
  jsonb_build_object('components',jsonb_build_array(jsonb_build_object('id',:'recipe','quantity',1)))),'P0001');
select public.save_inventory(:'w',:'item','item',3,'{"photo_path":null}');
select pg_temp.check_inventory(public.pending_archive_files(:'w') @> jsonb_build_array(
  jsonb_build_object('bucket','inventory-photos','path',:'picture')),'removed photo queued for private cleanup');
select pg_temp.check_inventory(not has_function_privilege('anon','public.save_inventory(uuid,uuid,text,integer,jsonb)','execute')
  and not has_table_privilege('authenticated','public.inventory_records','update'),'restricted grants');
rollback;
