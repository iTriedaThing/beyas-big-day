\set ON_ERROR_STOP on
-- Run through tests/all.sql on a disposable PostgreSQL database.
begin;
\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %', message; end if;
end $$;
create function pg_temp.reject(statement text, message text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if position(message in sqlerrm)>0 then return; end if;
    raise;
  end;
  raise exception 'Expected error containing %', message;
end $$;

insert into auth.users(id) values(gen_random_uuid()) returning id as owner \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as editor \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as viewer \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as outsider \gset
insert into public.weddings(name) values('Floor plan') returning id as wedding \gset
insert into public.weddings(name) values('Other floor plan') returning id as other \gset
insert into public.wedding_members(wedding_id,user_id,display_name,is_owner) values
  (:'wedding',:'owner','Owner',true),(:'wedding',:'editor','Partner',false),
  (:'wedding',:'viewer','Viewer',false),(:'other',:'outsider','Another wedding',true);
insert into public.seating_units(wedding_id,event,label,shape,capacity,position)
values(:'wedding','reception','Reception table','round',8,1) returning id as table_id \gset
insert into public.seating_units(wedding_id,event,label,shape,capacity,position)
values(:'wedding','ceremony','Ceremony row','row',10,1) returning id as row_id \gset
insert into public.seating_units(wedding_id,event,label,shape,capacity,position)
values(:'other','reception','Other table','square',6,1) returning id as other_table \gset
insert into public.invitations(wedding_id,household_name) values(:'wedding','Private household') returning id as household \gset
insert into public.guests(wedding_id,invitation_id,name,rsvp)
values(:'wedding',:'household','Private guest','yes') returning id as guest \gset
\ir ../supabase/migrations/20261203042342_shared_reception_floor_plan.sql

select pg_temp.assert(exists(select from pg_publication_tables where pubname='supabase_realtime'
  and schemaname='public' and tablename='reception_layout_changes'),'layout events are published');

set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'wedding',:'editor','seating','edit');
select public.update_feature_grant(:'wedding',:'viewer','seating','view');
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'=jsonb_build_object(
  'revision',0,'positions',jsonb_build_object(:'table_id',jsonb_build_object('x',28,'y',28))),
  'an existing table receives a saved default position and a ceremony row receives none');
select gen_random_uuid() as request \gset
select public.change_reception_layout(:'wedding',0,:'request',:'table_id',240,135);
select public.change_reception_layout(:'wedding',0,:'request',:'table_id',240,135);
select pg_temp.assert((select count(*)=1 from public.reception_layout_changes where wedding_id=:'wedding'),
  'a retry reuses the original revision');
select public.change_seating(:'wedding','reception',0,gen_random_uuid(),jsonb_build_object(
  'action','assign','household_id',:'household','guest_id',:'guest','split',true,
  'unit_id',:'table_id','seat',2,'number_guest_id',:'guest'));

select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'reception_layout'->'positions'->:'table_id'
  ='{"x":240,"y":135}', 'a partner reads the saved position from their own snapshot');
select pg_temp.reject(format('select public.change_reception_layout(%L,0,gen_random_uuid(),%L,300,220)',
  :'wedding',:'table_id'),'floor plan changed');
select pg_temp.reject(format('select public.change_reception_layout(%L,1,gen_random_uuid(),%L,300,220)',
  :'wedding',:'row_id'),'table is unavailable');
select pg_temp.reject(format('select public.change_reception_layout(%L,1,gen_random_uuid(),%L,300,220)',
  :'wedding',:'other_table'),'table is unavailable');
select pg_temp.reject(format('select public.change_reception_layout(%L,1,gen_random_uuid(),%L,-1,220)',
  :'wedding',:'table_id'),'within the reception room');
select public.change_reception_layout(:'wedding',1,gen_random_uuid(),:'table_id',300,220);

select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'reception_layout'->'positions'->:'table_id'
  ='{"x":300,"y":220}', 'Seating View sees current positions without Guest list access');
select pg_temp.assert(not (public.shared_planner_snapshot(:'wedding') ? 'guests'), 'geometry exposes no guest data');
select pg_temp.assert((select count(*)=2 from public.reception_layout_changes), 'viewer can receive layout changes');
select pg_temp.reject(format('select public.change_reception_layout(%L,2,gen_random_uuid(),%L,15,15)',
  :'wedding',:'table_id'),'Feature access required');
select pg_temp.reject('select * from private.reception_table_positions','permission denied');

select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert((select count(*)=0 from public.reception_layout_changes), 'another wedding sees no layout events');
select pg_temp.assert((public.shared_planner_snapshot(:'wedding')->'reception_layout') is null,
  'another wedding sees no layout');
select pg_temp.reject(format('select public.change_reception_layout(%L,2,gen_random_uuid(),%L,15,15)',
  :'wedding',:'table_id'),'Feature access required');
select pg_temp.assert(not has_function_privilege('anon','public.change_reception_layout(uuid,bigint,uuid,uuid,integer,integer)','execute'),
  'signed out layout writes are denied');

select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'positions'->:'table_id'
  ='{"x":300,"y":220}', 'owner snapshot sees the partner’s change');
select pg_temp.assert((select seat=2 from public.seating_placements where unit_id=:'table_id' and guest_id=:'guest'),
  'layout changes keep numbered chair assignments');
select public.change_seating(:'wedding','reception',1,gen_random_uuid(),
  '{"action":"add","quantity":1,"shape":"round","capacity":8}');
select pg_temp.assert((select public.budget_snapshot(:'wedding')->'reception_layout'->'positions'->u.id::text
  ='{"x":28,"y":28}' from public.seating_units u where u.wedding_id=:'wedding' and u.label='Table 2'),
  'adding a table uses the next clear default position');
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'positions'->:'table_id'
  ='{"x":300,"y":220}', 'adding a table preserves existing room positions');
select public.change_seating(:'wedding','reception',2,gen_random_uuid(),
  jsonb_build_object('action','delete','unit_id',:'table_id'));
select pg_temp.assert(not (public.budget_snapshot(:'wedding')->'reception_layout'->'positions' ? :'table_id'),
  'archived tables leave the room');
select p->>'token' as archived_table from jsonb_array_elements(public.budget_snapshot(:'wedding')->'archive_entries') p
where p->>'kind'='seating_units' and p->>'label'='Reception table' \gset
select public.manage_archive(:'wedding',:'archived_table','restore');
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'positions'->:'table_id'
  ='{"x":300,"y":220}','restoring an archived table recovers its room position');
reset role;
rollback;
