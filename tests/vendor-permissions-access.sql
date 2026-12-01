-- Run through tests/all.sql on a disposable PostgreSQL database.
\set ON_ERROR_STOP on
begin;

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %', message; end if;
end $$;
create function pg_temp.assert_denied(statement text) returns void language plpgsql as $$
begin
  begin execute statement; exception when insufficient_privilege then return; end;
  raise exception 'Expected permission denied';
end $$;

insert into auth.users(id,email,email_confirmed_at)
values(gen_random_uuid(),'vendor-owner@example.invalid',now()) returning id as owner \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as viewer \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as teammate \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as outsider \gset
insert into auth.users(id,email,email_confirmed_at)
values(gen_random_uuid(),'vendor-invitee@example.invalid',now()) returning id as invitee \gset
insert into public.weddings(name) values('Vendor permission test') returning id as w \gset
insert into public.weddings(name) values('Another wedding') returning id as other \gset
insert into public.wedding_members(wedding_id,user_id,display_name)
values(:'w',:'owner','Owner'),(:'other',:'outsider','Other owner');

\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql

insert into public.wedding_members(wedding_id,user_id,display_name)
values(:'w',:'viewer','Viewer'),(:'w',:'teammate','Teammate');

set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
insert into public.vendors(wedding_id,name,contact_name,email,phone,website,notes,next_step)
values(:'w','Private venue','Private contact','venue@example.invalid','555-0100','https://example.invalid/venue',
       'Private contact note','Private follow-up') returning id as vendor \gset
insert into public.vendors(wedding_id,name) values(:'w','Independent florist') returning id as standalone \gset
insert into public.vendors(wedding_id,name) values(:'w','Itinerary-only vendor') returning id as itinerary_vendor \gset
insert into public.categories(wedding_id,name) values(:'w','Private budget category') returning id as category \gset
insert into public.expenses(wedding_id,category_id,vendor_id,title)
values(:'w',:'category',:'vendor','Private booked expense') returning id as booked \gset
insert into public.expenses(wedding_id,category_id,vendor_id,title,target_cents)
values(:'w',:'category',:'vendor','Private planned expense',42000) returning id as planned \gset
insert into public.quotes(wedding_id,expense_id,vendor_id,package_name,pricing_basis,unit_cents,details)
values(:'w',:'planned',:'vendor','Vendor package','fixed',51300,'Vendor package terms') returning id as quote \gset
insert into public.quotes(wedding_id,expense_id,vendor_id,package_name,pricing_basis,unit_cents)
values(:'w',:'booked',:'vendor','Other package','fixed',23100) returning id as agreement_quote \gset
update public.expenses set booked_quote_id=:'agreement_quote',agreed_cents=23100 where id=:'booked';
update public.expenses set preferred_quote_id=:'quote' where id=:'planned';
insert into public.events(wedding_id,vendor_id,title,kind,event_date,location)
values(:'w',:'vendor','Private visit','Tour','2099-01-02','Private visit location') returning id as event \gset
insert into public.itinerary_items(wedding_id,vendor_id,title,start_time)
values(:'w',:'itinerary_vendor','Private itinerary activity','13:00') returning id as activity \gset
insert into public.menu_courses(wedding_id,name) values(:'w','Private course') returning id as course \gset
insert into public.menu_options(wedding_id,course_id,vendor_id,name,pricing_basis)
values(:'w',:'course',:'vendor','Private dish','fixed') returning id as dish \gset
select gen_random_uuid() as list, gen_random_uuid() as photo \gset
select public.create_comparison(:'w',:'list','Shortlist','[{"label":"Venue access"}]',:'vendor',:'quote');
select id as criterion from public.comparison_criteria where list_id=:'list' \gset
select id as option from public.comparison_options where list_id=:'list' and quote_id=:'quote' \gset
insert into public.comparison_answers(wedding_id,list_id,criterion_id,option_id,offer,notes)
values(:'w',:'list',:'criterion',:'option','included','Private comparison notes') returning id as answer \gset
select :'w'||'/'||:'vendor'||'/'||:'photo'||'.jpg' as photo_path \gset
insert into storage.objects(bucket_id,name) values('vendor-photos',:'photo_path');
insert into public.vendor_photos(id,wedding_id,vendor_id,storage_path,caption)
values(:'photo',:'w',:'vendor',:'photo_path','Private vendor photo');
select pg_temp.assert((public.budget_snapshot(:'w')->'vendors'->0) is not null
  and exists(select from storage.objects where name=:'photo_path'),
  'owner can still load vendors and their photos');

select public.update_feature_grant(:'w',:'viewer','schedule','view');
select public.update_feature_grant(:'w',:'viewer','menu','view');
select public.update_feature_grant(:'w',:'viewer','budget','view');
select public.update_feature_grant(:'w',:'viewer','itinerary','view');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'w') doc)
  select not (doc ?| array['vendors','quotes','vendor_photos','comparison_lists',
      'comparison_criteria','comparison_options','comparison_answers'])
    and doc->'events'->0->>'title'='Private visit' and not (doc->'events'->0 ? 'vendor_id')
    and doc->'menu_options'->0->>'name'='Private dish' and not (doc->'menu_options'->0 ? 'vendor_id')
    and doc->'itinerary_items'->0->>'title'='Private itinerary activity'
    and not (doc->'itinerary_items'->0 ? 'vendor_id')
    and exists(select from jsonb_array_elements(doc->'expenses') e where e->>'id'=:'planned'
      and e->'forecast_cents'='null' and not (e ?| array['vendor_id','preferred_quote_id','booked_quote_id']))
  from snapshot), 'Schedule, Menu and Budget grants do not confer access to vendors, quotes or comparisons');
select pg_temp.assert(not exists(select from public.vendors)
  and not exists(select from public.quotes)
  and not exists(select from public.comparison_answers)
  and not exists(select from storage.objects where name=:'photo_path'),
  'a scoped account cannot bypass the vendor boundary through legacy tables or Storage');
select pg_temp.assert_denied(format('insert into public.vendors(wedding_id,name) values(%L,%L)',:'w','Denied'));
select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w') is null
  and not exists(select from storage.objects where name=:'photo_path'),
  'ownership of another wedding confers no vendor or photo access');
set local role anon;
select pg_temp.assert_denied(format('select public.shared_planner_snapshot(%L)',:'w'));
select pg_temp.assert_denied(format('select from storage.objects where name=%L',:'photo_path'));
set local role authenticated;

select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','schedule','none');
select public.update_feature_grant(:'w',:'viewer','menu','none');
select public.update_feature_grant(:'w',:'viewer','budget','none');
select public.update_feature_grant(:'w',:'viewer','itinerary','none');
select public.update_feature_grant(:'w',:'viewer','vendors','view');
select pg_temp.assert(public.planner_access(null)->'available_feature_permissions'->'vendors' =
  '["view","edit","delete","manage"]'::jsonb, 'the invitation form can offer every Vendor level');
select public.issue_scoped_planner_invite(:'w','vendor-invitee@example.invalid','{"vendors":"view"}') as link \gset
select set_config('request.jwt.claim.sub',:'invitee',true);
select public.accept_planner_invite(:'link','Invited viewer',null,null);
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'permissions'->>'vendors'='view',
  'accepting a Vendor View invite grants exactly Vendor View');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'w') doc)
  select jsonb_array_length(doc->'vendors')=3
    and exists(select from jsonb_array_elements(doc->'vendors') v
      where v->>'contact_name'='Private contact' and v->>'next_step'='Private follow-up')
    and exists(select from jsonb_array_elements(doc->'quotes') q
      where q->>'package_name'='Vendor package' and q->>'unit_cents'='51300')
    and jsonb_array_length(doc->'quotes')=2
    and not exists(select from jsonb_array_elements(doc->'quotes') q
      where q ?| array['expense_id','booked','booked_quote_id'])
    and doc->'comparison_answers'->0->>'notes'='Private comparison notes'
    and doc->'vendor_photos'->0->>'caption'='Private vendor photo'
    and not (doc ?| array['events','itinerary_items','menu_options','menu_courses','expenses','payments','installments','amendments'])
  from snapshot), 'Vendor View reveals its package, comparison and photo data, and no Schedule, Menu or Budget data');
select pg_temp.assert(exists(select from storage.objects where name=:'photo_path'),
  'Vendor View can retrieve a registered active vendor photo');
select gen_random_uuid() as new_list, gen_random_uuid() as new_vendor,
  gen_random_uuid() as new_quote, gen_random_uuid() as staged_photo \gset
select :'w'||'/'||:'vendor'||'/'||:'staged_photo'||'.jpg' as staged_path \gset
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,1,%L)',
  :'w','vendors',:'vendor','{"name":"Blocked vendor edit"}'));
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,1,%L)',
  :'w','quotes',:'quote','{"details":"Blocked quote edit"}'));
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,1,%L)',
  :'w','comparison_answers',:'answer','{"notes":"Blocked answer edit"}'));
select pg_temp.assert_denied(format('select public.create_comparison(%L,%L,%L,%L,%L,null)',
  :'w',:'new_list','Blocked checklist','[]',:'vendor'));
select pg_temp.assert_denied(format('insert into storage.objects(bucket_id,name) values(%L,%L)','vendor-photos',:'staged_path'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','vendors',:'standalone'));

select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','vendors','edit');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,null,%L)',
  :'w','quotes',:'new_quote',jsonb_build_object('vendor_id',:'vendor','expense_id',:'planned',
    'package_name','Alternate package','pricing_basis','fixed','unit_cents',45000)));
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','schedule','view');
select public.update_feature_grant(:'w',:'viewer','menu','view');
select public.update_feature_grant(:'w',:'viewer','budget','view');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'w') doc)
  select doc->'events'->0->>'vendor_id'=:'vendor' and doc->'menu_options'->0->>'vendor_id'=:'vendor'
    and exists(select from jsonb_array_elements(doc->'quotes') q where q->>'id'=:'quote' and q->>'expense_id'=:'planned')
    and (doc ? 'payments') from snapshot),
  'each cross-feature relationship appears only with the matching View grant');
select public.save_planning_record(:'w','vendors',:'new_vendor',null,'{"name":"Editor vendor"}');
select public.save_planning_record(:'w','vendors',:'vendor',1,'{"notes":"Edited vendor note"}');
select public.save_planning_record(:'w','quotes',:'quote',1,'{"details":"Edited package terms"}');
select public.save_planning_record(:'w','quotes',:'new_quote',null,
  jsonb_build_object('vendor_id',:'vendor','expense_id',:'planned','package_name','Alternate package',
    'pricing_basis','fixed','unit_cents',45000));
select public.save_planning_record(:'w','comparison_answers',:'answer',1,'{"notes":"Edited answer"}');
select public.create_comparison(:'w',:'new_list','New comparison','[{"label":"New criterion"}]',:'vendor',null);
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'w')->'comparison_lists')=2,
  'Vendor Edit can create and maintain comparisons');
insert into storage.objects(bucket_id,name) values('vendor-photos',:'staged_path');
select pg_temp.assert(not exists(select from storage.objects where name=:'staged_path'),
  'staged upload does not grant a photo download until the attachment is saved');
select set_config('storage.operation','storage.object.upload',true);
select pg_temp.assert(exists(select from storage.objects where name=:'staged_path'),
  'the vendor photo upload probe can recognize a staged path for a safe retry');
select set_config('storage.operation','',true);
select public.save_planning_record(:'w','vendor_photos',:'staged_photo',null,
  jsonb_build_object('vendor_id',:'vendor','storage_path',:'staged_path','caption','Editor upload'));
select pg_temp.assert(exists(select from storage.objects where name=:'staged_path'),
  'an editor can attach a photo to an accessible vendor');
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','comparison_lists',:'new_list'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','vendor_photos',:'staged_photo'));
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'w','expenses',:'planned',jsonb_build_object('booked_quote_id',:'quote','agreed_cents',51300)));
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'w','expenses',:'planned',jsonb_build_object('preferred_quote_id',:'new_quote')));
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,1,%L)',
  :'w','events',:'event','{"location":"Blocked Schedule edit"}'));

select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','vendors','view');
select public.update_feature_grant(:'w',:'viewer','budget','edit');
select public.update_feature_grant(:'w',:'viewer','schedule','edit');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'w','expenses',:'planned',jsonb_build_object('booked_quote_id',:'quote','agreed_cents',51300)));
select gen_random_uuid() as next_event \gset
select public.save_planning_record(:'w','events',:'next_event',null,
  jsonb_build_object('vendor_id',:'vendor','title','Allowed visit','event_date','2099-01-03','kind','Tour'));
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','vendors','delete');
select public.update_feature_grant(:'w',:'viewer','archive','delete');
select set_config('request.jwt.claim.sub',:'viewer',true);
select public.save_planning_record(:'w','expenses',:'planned',2,
  jsonb_build_object('booked_quote_id',:'quote','preferred_quote_id',:'quote','agreed_cents',51300));
select pg_temp.assert(exists(select from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'expenses') e
  where e->>'id'=:'planned' and e->>'agreed_cents'='51300'), 'booking a quote works with both Edit grants');
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,2)','vendors',:'vendor'));
select public.delete_record('vendor_photos',:'staged_photo',1);
select pg_temp.assert(not exists(select from storage.objects where name=:'staged_path'),
  'archiving a vendor photo removes its download access');
select p->>'token' as photo_token
from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'archive_entries') p
where p->>'kind'='vendor_photos' and p->>'label'='Editor upload' \gset
select public.manage_archive(:'w',:'photo_token','preview') as photo_impact \gset
select public.manage_archive(:'w',:'photo_token','purge',:'photo_impact');
select pg_temp.assert(jsonb_array_length(public.pending_archive_files(:'w'))=1,
  'Vendor and Archive Delete can read the pending vendor photo cleanup');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,null,%L)',
  :'w','vendor_photos',:'staged_photo',
  jsonb_build_object('vendor_id',:'vendor','storage_path',:'staged_path','caption','Pending cleanup')));
select set_config('storage.operation','storage.object.upload',true);
with changed as (
  update storage.objects set name=name where bucket_id='vendor-photos' and name=:'staged_path' returning id
)
select pg_temp.assert(not exists(select from changed),'scoped upload cannot update a path pending cleanup');
select set_config('storage.operation','',true);
delete from storage.objects where bucket_id='vendor-photos' and name=:'staged_path';
select pg_temp.assert(jsonb_array_length(public.pending_archive_files(:'w'))=0,
  'scoped cleanup removes the file and clears the receipt');
select public.delete_record('comparison_lists',:'new_list',1);
select public.delete_record('vendors',:'standalone',1);
select public.delete_record('vendors',:'itinerary_vendor',1);
select p->>'token' as itinerary_token
from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'archive_entries') p
where p->>'kind'='vendors' and p->>'label'='Itinerary-only vendor' \gset
select pg_temp.assert_denied(format('select public.manage_archive(%L,%L,%L)',:'w',:'itinerary_token','preview'));
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert((select vendor_id=:'itinerary_vendor' from public.itinerary_items where id=:'activity')
  and exists(select from public.events where id=:'event')
  and exists(select from public.menu_options where id=:'dish')
  and exists(select from public.expenses where id=:'booked'),
  'denied vendor archive and purge preview leave dependent records intact');
select public.update_feature_grant(:'w',:'viewer','itinerary','edit');
select set_config('request.jwt.claim.sub',:'viewer',true);
select public.manage_archive(:'w',:'itinerary_token','preview') as itinerary_impact \gset
select public.manage_archive(:'w',:'itinerary_token','purge',:'itinerary_impact');
select pg_temp.assert(exists(select from jsonb_array_elements(public.shared_planner_snapshot(:'w')->'itinerary_items') i
  where i->>'id'=:'activity' and i->>'vendor_id' is null),
  'purging a vendor with Itinerary Edit clears the link and keeps the activity');

select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','vendors','manage');
select set_config('request.jwt.claim.sub',:'viewer',true);
select public.update_feature_grant(:'w',:'teammate','vendors','edit');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',:'w',:'teammate','vendors','manage'));
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',:'w',:'teammate','budget','view'));
select public.update_feature_grant(:'w',:'teammate','vendors','none');
select set_config('request.jwt.claim.sub',:'teammate',true);
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'w','vendors',:'vendor','{"notes":"Stale editor"}'));
select pg_temp.assert(not (public.shared_planner_snapshot(:'w') ? 'vendors')
  and not exists(select from storage.objects where name=:'photo_path'),
  'revocation removes snapshot, write and photo access for an existing session');

reset role;
rollback;
