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
\ir ../supabase/migrations/20261203131541_shared_reception_floor_plan.sql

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

-- Preserve the footprint of a layout that was already larger than the default.
select public.change_reception_layout(:'wedding',2,gen_random_uuid(),:'table_id',1600,800);
reset role;
insert into public.weddings(name) values('Empty floor plan') returning id as empty \gset
insert into public.wedding_members(wedding_id,user_id,display_name,is_owner) values(:'empty',:'owner','Owner',true);
\ir ../supabase/migrations/20261207231129_reception_room_expansion.sql

set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'room' = '{"width":1884,"height":1168}',
  'existing room bounds survive the migration');
select public.change_reception_layout(:'wedding',3,gen_random_uuid(),:'table_id',1628,828);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'room' = '{"width":1884,"height":1168}',
  'moving a table to the room edge does not grow the room');
select public.change_reception_layout(:'wedding',4,gen_random_uuid(),:'table_id',30,30);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'room' = '{"width":1884,"height":1168}',
  'moving away from both edges does not shrink the room');
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":1448,"height":788}',
  'a wedding with no tables starts with the default floor plan');
select public.resize_reception_room(:'empty',0,gen_random_uuid(),'deeper');
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":1448,"height":1524}'
  and public.budget_snapshot(:'empty')->'reception_layout'->'positions' = '{}','an empty floor plan can grow without adding tables');
select public.resize_reception_room(:'empty',1,gen_random_uuid(),'shallower');
select public.resize_reception_room(:'empty',2,gen_random_uuid(),'shallower');
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":1448,"height":396}',
  'an empty room can be trimmed below its starting size down to a safe minimum');

select gen_random_uuid() as expansion \gset
select public.resize_reception_room(:'wedding',5,:'expansion','wider');
select public.resize_reception_room(:'wedding',5,:'expansion','wider');
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout' @> '{"revision":6,"room":{"width":2452,"height":1168}}',
  'an expansion adds a wide strip once even when retried');
select pg_temp.reject(format('select public.resize_reception_room(%L,5,gen_random_uuid(),%L)',:'wedding','deeper'),
  'floor plan changed');
select pg_temp.reject(format('select public.resize_reception_room(%L,6,gen_random_uuid(),%L)',:'wedding','left'),
  'Choose how to resize');

select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'reception_layout' @> '{"revision":6,"room":{"width":2452,"height":1168}}',
  'a partner reads the expanded room from their own snapshot');
select public.resize_reception_room(:'wedding',6,gen_random_uuid(),'deeper');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'reception_layout'->'positions'->:'table_id' = '{"x":30,"y":30}',
  'expansion preserves table coordinates');

select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'reception_layout' @> '{"revision":7,"room":{"width":2452,"height":1904}}',
  'a view-only member sees the expanded room');
select pg_temp.reject(format('select public.resize_reception_room(%L,7,gen_random_uuid(),%L)',:'wedding','narrower'),
  'Feature access required');
select pg_temp.reject('select * from private.reception_room_sizes','permission denied');
select pg_temp.assert(exists(select from public.reception_layout_changes where wedding_id=:'wedding' and revision=7),
  'a viewer can receive the expansion event');

select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert((public.shared_planner_snapshot(:'wedding')->'reception_layout') is null,
  'a different wedding cannot see the dimensions');
select pg_temp.reject(format('select public.resize_reception_room(%L,7,gen_random_uuid(),%L)',:'wedding','wider'),
  'Feature access required');
select pg_temp.assert(not has_function_privilege('anon','public.resize_reception_room(uuid,bigint,uuid,text)','execute'),
  'signed out resize requests are denied');

select set_config('request.jwt.claim.sub',:'owner',true);
select public.change_reception_layout(:'wedding',7,gen_random_uuid(),:'table_id',1950,1300);
select public.resize_reception_room(:'wedding',8,gen_random_uuid(),'narrower');
select public.resize_reception_room(:'wedding',9,gen_random_uuid(),'shallower');
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'room' = '{"width":2206,"height":1640}',
  'both axes stop at the outermost table even when a full step would clip it');
select pg_temp.reject(format('select public.resize_reception_room(%L,10,gen_random_uuid(),%L)',:'wedding','narrower'),
  'reached its limit');
select public.change_reception_layout(:'wedding',10,gen_random_uuid(),:'table_id',30,30);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'room' = '{"width":2206,"height":1640}',
  'moving a table away from a trimmed edge leaves the room size fixed');
select public.change_reception_layout(:'wedding',11,gen_random_uuid(),:'table_id',1000000,1000000);
select public.resize_reception_room(:'wedding',12,gen_random_uuid(),'wider');
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'room' = '{"width":1000284,"height":1000340}',
  'an expansion stops at the supported coordinate limit');
select pg_temp.reject(format('select public.resize_reception_room(%L,13,gen_random_uuid(),%L)',:'wedding','wider'),
  'reached its limit');
select public.change_seating(:'empty','reception',0,gen_random_uuid(),
  '{"action":"add","quantity":25,"shape":"round","capacity":8}');
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":1448,"height":1868}',
  'new tables can grow the canvas through the last occupied grid slot');

select id as last_table from public.seating_units where wedding_id=:'empty' and label='Table 25' \gset
select public.change_reception_layout(:'empty',3,gen_random_uuid(),:'last_table',2000,1500);
select public.change_seating(:'empty','reception',1,gen_random_uuid(),jsonb_build_object('action','delete','unit_id',:'last_table'));
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":2256,"height":1868}',
  'archiving an outlying table leaves the room size fixed');
select public.resize_reception_room(:'empty',4,gen_random_uuid(),'narrower');
select public.resize_reception_room(:'empty',5,gen_random_uuid(),'narrower');
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":1420,"height":1868}',
  'an explicit trim can remove space formerly occupied by an archived table');
select p->>'token' as last_table_token from jsonb_array_elements(public.budget_snapshot(:'empty')->'archive_entries') p
where p->>'kind'='seating_units' and p->>'label'='Table 25' \gset
select public.manage_archive(:'empty',:'last_table_token','restore');
select pg_temp.assert(public.budget_snapshot(:'empty')->'reception_layout'->'positions'->:'last_table' = '{"x":2000,"y":1500}'
  and public.budget_snapshot(:'empty')->'reception_layout'->'room' = '{"width":2256,"height":1868}',
  'restoring a table after resizing recovers its coordinates and makes room for it');

select (public.budget_snapshot(:'wedding')->'seating_revisions'->>'reception')::bigint as seat_revision \gset
select public.change_seating(:'wedding','reception',:seat_revision,gen_random_uuid(),
  '{"action":"add","quantity":1,"shape":"square","capacity":0}');
select id as display_table from public.seating_units where wedding_id=:'wedding' and event='reception' and capacity=0 \gset
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'positions' ? :'display_table',
  'zero-seat reception tables get ordinary floor positions');
select pg_temp.reject(format('select public.change_seating(%L,%L,%s,gen_random_uuid(),%L)',
  :'wedding','reception',:seat_revision+1,jsonb_build_object('action','assign','household_id',:'household',
  'guest_id',:'guest','split',true,'unit_id',:'display_table')),'needs more open seats');
select pg_temp.reject(format('select public.change_seating(%L,%L,%s,gen_random_uuid(),%L)',
  :'wedding','reception',:seat_revision+1,jsonb_build_object('action','edit','unit_id',:'table_id','position',1,
  'label','Reception table','shape','round','capacity',0)),'Move guests or clear higher seat numbers');
select (public.budget_snapshot(:'wedding')->'seating_revisions'->>'ceremony')::bigint as ceremony_revision \gset
select pg_temp.reject(format('select public.change_seating(%L,%L,%s,gen_random_uuid(),%L)',
  :'wedding','ceremony',:ceremony_revision,'{"action":"add","quantity":1,"shape":"row","capacity":0}'),'seating_units_capacity_check');
reset role;
\ir ../supabase/migrations/20261213054923_menu_service_style.sql
\ir ../supabase/migrations/20261214000124_reception_seat_positions.sql
set local role authenticated;
select set_config('request.jwt.claim.sub',:'editor',true);
select jsonb_build_object('action','edit','unit_id',:'table_id','position',1,'label','Reception table',
  'shape','rectangle','capacity',8,'seat_positions','{"1":0,"2":0}'::jsonb) as edit, gen_random_uuid() as retry \gset
select public.change_seating(:'wedding','reception',:seat_revision+1,:'retry',:'edit');
select public.change_seating(:'wedding','reception',:seat_revision+1,:'retry',:'edit');
select pg_temp.reject(format('select public.change_seating(%L,%L,%s,gen_random_uuid(),%L)',
  :'wedding','reception',:seat_revision+1,:'edit'),'plan changed');
select pg_temp.reject(format('select public.change_seating(%L,%L,%s,gen_random_uuid(),%L)',
  :'wedding','reception',:seat_revision+2,jsonb_set(:'edit','{seat_positions}',bad::jsonb)),'Invalid seat positions')
from unnest(array['{"9":1}','{"1":10000}','{"1":-1}','{"1":"0"}','[]','{"1":0.1}']) bad;
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'seat_positions'->:'table_id'
  ='{"1":0,"2":0}', 'Seating View sees overlapping chairs without guest access');
select pg_temp.reject(format('select public.change_seating(%L,%L,%s,gen_random_uuid(),%L)',
  :'wedding','reception',:seat_revision+2,:'edit'),'Feature access required');
select set_config('request.jwt.claim.sub',:'editor',true);
select public.change_seating(:'wedding','reception',:seat_revision+2,gen_random_uuid(),
  jsonb_set(:'edit','{seat_positions}','{}'));
select pg_temp.assert(public.budget_snapshot(:'wedding')->'reception_layout'->'seat_positions'='{}','reset positions');
reset role;
rollback;
