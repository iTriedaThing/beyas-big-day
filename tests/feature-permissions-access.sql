-- Exercise the cutover against seeded memberships in a disposable database.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL %',message; end if; end $$;
create function pg_temp.assert_denied(statement text) returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected permission denied';
exception when insufficient_privilege then return;
end $$;

insert into auth.users(id) values (gen_random_uuid()) returning id as owner \gset
insert into auth.users(id) values (gen_random_uuid()) returning id as co_owner \gset
insert into auth.users(id) values (gen_random_uuid()) returning id as manager \gset
insert into auth.users(id) values (gen_random_uuid()) returning id as guest_viewer \gset
insert into auth.users(id,email,email_confirmed_at) values
  (gen_random_uuid(),'scope-smoke@example.invalid',now()) returning id as invitee \gset
update auth.users set email='owner@example.invalid',email_confirmed_at=now() where id=:'owner';
insert into public.weddings(name) values ('Big Day test') returning id as wedding \gset
insert into public.weddings(name) values ('Smoke test') returning id as other \gset
insert into public.wedding_members values
  (:'wedding', :'owner', 'First partner'),
  (:'wedding', :'co_owner', 'Second partner'),
  (:'other', :'manager', 'Other owner');

\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
update public.wedding_members set is_owner = true where user_id = :'owner' and wedding_id = :'wedding';
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql
do $$begin
  if not exists(select from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
\ir ../supabase/migrations/20261212214414_planner_invitation_email.sql

select pg_temp.assert((select count(*) = 3 from public.wedding_members where is_owner),
  'backfill promotes every existing wedding membership');
insert into public.wedding_members(wedding_id,user_id,display_name) values
  (:'wedding', :'manager', 'Feature manager'),
  (:'wedding', :'guest_viewer', 'Guest viewer');

select set_config('request.jwt.claim.sub', :'owner', true);
select pg_temp.assert((
  select count(*) = 10 and bool_and(private.feature_permission_for(:'wedding', feature) = 'manage')
  from unnest(enum_range(null::private.wedding_feature)) as features(feature)
), 'owner has Manage for all ten features');
select pg_temp.assert(private.feature_permission_for(:'other','guests') = 'none',
  'ownership never applies to another wedding');
select private.set_feature_permission(:'wedding', :'manager', 'guests', 'manage');
select pg_temp.assert_denied(format('select private.set_feature_permission(%L,%L,%L,%L)',
  :'wedding', :'co_owner', 'guests', 'none'));

select set_config('request.jwt.claim.sub', :'manager', true);
select pg_temp.assert(private.feature_permission_for(:'other','moodboard') = 'manage'
  and private.feature_permission_for(:'wedding','moodboard') = 'none',
  'same account can own one wedding and manage only one feature in another');
select private.set_feature_permission(:'wedding', :'guest_viewer', 'guests', 'edit');
select private.set_feature_permission(:'wedding', :'guest_viewer', 'guests', 'delete');
select pg_temp.assert_denied(format('select private.set_feature_permission(%L,%L,%L,%L)',
  :'wedding', :'guest_viewer', 'guests', 'manage'));
select pg_temp.assert_denied(format('select private.set_feature_permission(%L,%L,%L,%L)',
  :'wedding', :'manager', 'guests', 'view'));
select pg_temp.assert_denied(format('select private.set_feature_permission(%L,%L,%L,%L)',
  :'wedding', :'guest_viewer', 'moodboard', 'view'));

select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert(private.feature_permission_for(:'wedding','guests') >= 'edit'
  and private.feature_permission_for(:'wedding','guests') < 'manage'
  and private.feature_permission_for(:'wedding','archive') = 'none', 'Delete inherits Edit within its feature');
select pg_temp.assert_denied(format('select private.set_feature_permission(%L,%L,%L,%L)',
  :'wedding', :'guest_viewer', 'guests', 'manage'));

select set_config('request.jwt.claim.sub', :'manager', true);
select private.set_feature_permission(:'wedding', :'guest_viewer', 'guests', 'none');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert(private.feature_permission_for(:'wedding','guests') = 'none',
  'revocation takes effect without a new session');

set local role authenticated;
select pg_temp.assert_denied('select * from private.wedding_feature_grants');
select pg_temp.assert_denied(format('select private.set_feature_permission(%L,%L,%L,%L)',
  :'wedding', :'guest_viewer', 'guests', 'manage'));
reset role;

delete from public.wedding_members where wedding_id = :'wedding' and user_id = :'manager';
select pg_temp.assert(not exists (
  select from private.wedding_feature_grants where wedding_id = :'wedding' and user_id = :'manager'
), 'removing a membership clears its grants');

update public.weddings set pinterest_board_url='https://www.pinterest.com/test/board/' where id=:'wedding';
insert into public.invitations(wedding_id,household_name,mailing_address)
values (:'wedding','Shared household','Test mailing address') returning id as household \gset
insert into public.guests(wedding_id,invitation_id,name,dietary_notes)
values(:'wedding',:'household','Shared guest','Dietary note') returning id as guest \gset
insert into public.categories(wedding_id,name) values(:'wedding','Private budget category');
insert into public.invitations(wedding_id,household_name)
values (:'wedding','Archived household') returning id as archived \gset
insert into public.guests(wedding_id,invitation_id,name)
values(:'wedding',:'archived','Guest hidden by parent');
insert into auth.users(id,email,email_confirmed_at) values
  (gen_random_uuid(),'founder@example.invalid',now()) returning id as founder \gset
insert into private.beta_operators values (:'owner');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner', true);
select public.delete_record('invitations',:'archived',1);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'categories'->0->>'name'='Private budget category',
  'owners retain access through the legacy planner');
select public.issue_planner_invite(null,'founder@example.invalid') as founder_invite \gset
select public.issue_scoped_planner_invite(:'wedding','scope-smoke@example.invalid','{"guests":"view"}') as stale_invite \gset
select public.issue_scoped_planner_invite(:'wedding','scope-smoke@example.invalid',
  '{"guests":"view","moodboard":"view"}') as scoped_invite \gset
select pg_temp.assert(public.issue_scoped_planner_invite(:'wedding','scope-smoke@example.invalid',
  '{"moodboard":"view","guests":"view"}') = :'scoped_invite', 'same grants reuse the pending link');
select public.issue_scoped_planner_invite(:'wedding','other-pending@example.invalid','{}') as other_invite \gset
select pg_temp.assert_denied(format('select public.claim_invitation_mail(%L,%L,false)', :'owner', :'scoped_invite'));
set local role service_role;
select pg_temp.assert(public.claim_invitation_mail(:'manager',:'scoped_invite',false) is null,'manager cannot email');
select pg_temp.assert(public.claim_invitation_mail(:'owner',:'stale_invite',false) is null,'revoked invite cannot send');
select pg_temp.assert(public.claim_invitation_mail(:'owner',:'founder_invite',false)->>'email'='founder@example.invalid','operator can email');
select public.claim_invitation_mail(:'owner',:'scoped_invite',false)->>'attempt' as attempt \gset
select public.finish_invitation_mail(:'attempt','sent');
select pg_temp.assert(public.claim_invitation_mail(:'owner',:'scoped_invite',false)->>'status'='existing','duplicate blocked');
select pg_temp.assert(public.claim_invitation_mail(:'owner',:'scoped_invite',true)->>'status'='limited','cooldown enforced');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'co_owner', true);
select pg_temp.assert(exists(select from jsonb_array_elements(public.planner_access(null)->'outgoing') i
  where i->>'id'=:'scoped_invite' and i->>'mail_status'='sent' and i->>'sent_at' is not null),'shared send status');

select set_config('request.jwt.claim.sub', :'founder', true);
select public.accept_planner_invite(:'founder_invite','Founder','Founded wedding','UTC') as founded \gset
select pg_temp.assert((public.planner_access(null)->'weddings'->0->>'is_owner')::boolean,
  'founders still become owners');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding') is null, 'another wedding owner cannot read scoped data');

select set_config('request.jwt.claim.sub', :'invitee', true);
select pg_temp.assert(public.planner_access(:'scoped_invite')->'incoming'->0->'feature_grants' =
  '{"guests":"view","moodboard":"view"}'::jsonb, 'only current grants appear before joining');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding') is null, 'an unaccepted invite grants no data access');
select public.accept_planner_invite(:'scoped_invite','Invitee',null,null);
select pg_temp.assert(public.accept_planner_invite(:'scoped_invite','Invitee',null,null)=:'wedding',
  'restricted invitation is safe to accept again');
select pg_temp.assert(jsonb_array_length(public.planner_access(null)->'outgoing')=0,
  'restricted member cannot see other pending invitations');
select pg_temp.assert_denied(format('select public.issue_scoped_planner_invite(%L,%L,%L)',
  :'wedding','unavailable@example.invalid','{}'));
select pg_temp.assert(public.budget_snapshot(:'wedding')->>'wedding' is null
  and not exists(select from public.weddings)
  and not exists(select from public.guests)
  and not exists(select from public.categories), 'legacy API and direct tables deny the restricted member');
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'wedding') as doc)
  select jsonb_array_length(doc->'guests') = 1 and jsonb_array_length(doc->'invitations') = 1
    and doc->'invitations'->0->>'mailing_address' = 'Test mailing address'
    and doc->'guests'->0->>'dietary_notes' = 'Dietary note'
    and doc->'wedding'->>'pinterest_board_url' = 'https://www.pinterest.com/test/board/'
    and not (doc->'wedding' ? 'currency') and not (doc ? 'categories')
    and not (doc->'guests'->0 ? 'meal_table')
  from snapshot), 'scoped snapshot includes guest details and board while omitting unrelated and archived data');
update public.guests set rsvp='yes' where id=:'guest';
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'guests'->0->>'rsvp'='pending',
  'direct writes cannot change an RSVP for the restricted viewer');
reset role;
select set_config('request.jwt.claim.sub', :'owner', true);
select private.set_feature_permission(:'wedding', :'invitee', 'moodboard', 'none');
select set_config('request.jwt.claim.sub', :'invitee', true);
set local role authenticated;
select public.accept_planner_invite(:'scoped_invite','Invitee',null,null);
select pg_temp.assert(not (public.shared_planner_snapshot(:'wedding')->'wedding' ? 'pinterest_board_url'),
  'stale invitation retry does not restore a revoked grant');

select pg_temp.assert(public.feature_management(:'wedding') is null, 'ordinary collaborator cannot read management roster');
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','moodboard','edit');
select pg_temp.assert(public.feature_management(:'wedding') @> jsonb_build_object('members',
  jsonb_build_array(jsonb_build_object('user_id',:'invitee','grants',jsonb_build_object('moodboard','edit')))),
  'owner can inspect and update current grants');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',
  :'wedding',:'co_owner','vendors','edit'));
select set_config('request.jwt.claim.sub', :'invitee', true);
select (public.shared_planner_snapshot(:'wedding')->'wedding'->>'board_version')::int as board_version \gset
select public.save_shared_board(:'wedding',:'board_version','https://www.pinterest.com/test/replacement/');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'wedding'->>'pinterest_board_url'
  = 'https://www.pinterest.com/test/replacement/', 'board editor can replace the Pinterest link');
select pg_temp.assert_denied(format('select public.save_shared_board(%L,%L,%L)',:'wedding',:'board_version',''));
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',
  :'wedding',:'guest_viewer','moodboard','view'));

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','moodboard','manage');
select set_config('request.jwt.claim.sub', :'invitee', true);
select pg_temp.assert(public.feature_management(:'wedding')->'members' = jsonb_build_array(
  jsonb_build_object('user_id',:'guest_viewer','display_name','Guest viewer','grants',jsonb_build_object('moodboard','none'))),
  'feature manager receives a roster limited to eligible members and managed features');
select public.update_feature_grant(:'wedding',:'guest_viewer','moodboard','delete');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',
  :'wedding',:'guest_viewer','moodboard','manage'));
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',
  :'wedding',:'guest_viewer','guests','view'));

select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select (public.shared_planner_snapshot(:'wedding')->'wedding'->>'board_version')::int as board_version \gset
select public.save_shared_board(:'wedding',:'board_version','');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'wedding'->>'pinterest_board_url' = '',
  'board Delete can remove the link');
select set_config('request.jwt.claim.sub', :'invitee', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','moodboard','none');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert_denied(format('select public.save_shared_board(%L,%L,%L)',
  :'wedding',:'board_version','https://www.pinterest.com/test/replacement/'));

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','guests','manage');
reset role;
insert into public.seating_units(wedding_id,event,label,shape,capacity,position)
values(:'wedding','reception','Table 1','round',4,1) returning id as seat_unit \gset
insert into public.seating_placements(wedding_id,event,unit_id,guest_id)
values(:'wedding','reception',:'seat_unit',:'guest');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'invitee', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','guests','edit');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select public.save_guest_record(:'wedding','guests',:'guest',1,'{"rsvp":"yes","dietary_flags":["vegan"]}');
select public.save_guest_record(:'wedding','guests',:'guest',1,'{"rsvp":"yes","dietary_flags":["vegan"]}');
select public.save_guest_record(:'wedding','guests',:'guest',2,'{"dietary_flags":[]}');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'guests'->0->'dietary_flags' = '[]',
  'guest editing retries safely and can remove dietary flags');
select pg_temp.assert_denied(format('select public.save_guest_record(%L,%L,%L,3,%L)',
  :'wedding','guests',:'guest','{"rsvp":"no"}'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,3)','guests',:'guest'));
select gen_random_uuid() as new_guest, gen_random_uuid() as new_household, gen_random_uuid() as import_id \gset
select public.create_shared_household(
  jsonb_build_object('id',:'new_household','wedding_id',:'wedding','household_name','Added household'),
  jsonb_build_array(jsonb_build_object('id',:'new_guest','name','Added guest')));
select public.save_guest_record(:'wedding','invitations',:'new_household',1,'{"phone":"555-0100"}');
select public.import_guest_csv(:'wedding',:'import_id',
  '[{"line":2,"household":"Imported household","people":[{"line":2,"name":"Imported guest","companion":false,"rsvp":"pending"}]}]');
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'guests')=3,
  'guest editor can create a household and import a CSV');

select set_config('request.jwt.claim.sub', :'invitee', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','guests','delete');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,3)','guests',:'guest'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','invitations',:'household'));
select public.delete_record('guests',:'new_guest',1);
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'guests')=2,
  'guest Delete can archive an eligible guest without Archive access');

select set_config('request.jwt.claim.sub', :'owner', true);
select pg_temp.assert(exists(select from public.seating_placements where guest_id=:'guest')
  and exists(select from public.guests where id=:'guest' and rsvp='yes'),
  'denied guest changes preserve the RSVP and active placement');
insert into public.menu_courses(wedding_id,name) values(:'wedding','Main') returning id as course \gset
insert into public.guest_meals(wedding_id,guest_id,course_id) values(:'wedding',:'guest',:'course');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert_denied(format('select public.save_guest_record(%L,%L,%L,3,%L)',
  :'wedding','guests',:'guest','{"rsvp":"pending"}'));
select set_config('request.jwt.claim.sub', :'invitee', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','guests','none');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert_denied(format('select public.save_guest_record(%L,%L,%L,3,%L)',
  :'wedding','guests',:'guest','{"name":"Unavailable"}'));

select set_config('request.jwt.claim.sub', :'owner', true);
insert into public.vendors(wedding_id,name) values(:'wedding','Private venue') returning id as venue \gset
insert into public.events(wedding_id,title,kind,event_date,vendor_id)
values(:'wedding','Venue tour','Tour','2027-05-20',:'venue') returning id as event \gset
insert into public.tasks(wedding_id,title,planning_window,due_date,assignee_id)
values(:'wedding','Confirm music','12_plus','2027-05-20',:'co_owner') returning id as task \gset
select public.update_feature_grant(:'wedding',:'guest_viewer','schedule','edit');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'wedding') doc)
  select doc->'events'->0->>'title'='Venue tour' and not (doc->'events'->0 ? 'vendor_id')
    and not (doc ? 'tasks') and not (doc ? 'installments') from snapshot),
  'Schedule access keeps Checklist, payment dates and venue data private');
select public.save_planning_record(:'wedding','events',:'event',1,'{"start_time":"09:00"}');
select public.save_planning_record(:'wedding','events',:'event',1,'{"start_time":"09:00"}');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'wedding','events',:'event','{"vendor_id":null}'));
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,1,%L)',
  :'wedding','tasks',:'task','{"completed":true}'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,2)','events',:'event'));

select set_config('request.jwt.claim.sub', :'owner', true);
select pg_temp.assert((select vendor_id=:'venue' from public.events where id=:'event'),
  'editing an appointment preserves its hidden vendor link');
select public.update_feature_grant(:'wedding',:'guest_viewer','planning','manage');
select public.update_feature_grant(:'wedding',:'guest_viewer','itinerary','delete');
select public.update_feature_grant(:'wedding',:'guest_viewer','schedule','delete');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select public.update_feature_grant(:'wedding',:'invitee','planning','view');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',
  :'wedding',:'invitee','planning','manage'));
select public.save_planning_record(:'wedding','tasks',:'task',1,'{"completed":true}');
select public.seed_shared_checklist(:'wedding','[{"starter_key":"welcome","planning_window":"12_plus","title":"Welcome"}]');
select public.seed_shared_checklist(:'wedding','[{"starter_key":"welcome","planning_window":"12_plus","title":"Welcome"}]');
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'tasks')=2,
  'Checklist starter tasks are safe to retry');
select public.delete_record('tasks',:'task',2);
select public.delete_record('events',:'event',2);
select gen_random_uuid() as activity \gset
select public.save_planning_record(:'wedding','itinerary_items',:'activity',null,'{"title":"Ceremony","start_time":"13:00"}');
select public.save_planning_record(:'wedding','itinerary_items',:'activity',null,'{"title":"Ceremony","start_time":"13:00"}');
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'itinerary_items'->0->>'title'='Ceremony',
  'Itinerary Edit can create activities and retry safely');
select public.delete_record('itinerary_items',:'activity',1);
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'events')=0
  and jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'itinerary_items')=0,
  'Delete moves scheduled events and itinerary activities to Archive');

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','archive','view');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert(not exists(
  select from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
  where p->>'kind' in ('guests','invitations') or (p->>'can_restore')::boolean or (p->>'can_purge')::boolean
), 'Archive View is filtered by source View and exposes no mutation controls');
select p->>'token' as task_token from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
where p->>'kind'='tasks' \gset
select pg_temp.assert_denied(format('select public.manage_archive(%L,%L,%L)',:'wedding',:'task_token','restore'));
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','archive','edit');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select public.manage_archive(:'wedding',:'task_token','restore');
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'tasks')=2,
  'Archive Edit restores a record with matching source Edit');
select p->>'token' as itinerary_token from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
where p->>'kind'='itinerary_items' \gset
select pg_temp.assert_denied(format('select public.manage_archive(%L,%L,%L)',:'wedding',:'itinerary_token','preview'));
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','archive','delete');
select public.update_feature_grant(:'wedding',:'guest_viewer','guests','delete');
select public.delete_record('guests',:'guest',3);
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select p->>'token' as guest_token from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
where p->>'kind'='guests' and p->>'label'='Shared guest' \gset
select pg_temp.assert_denied(format('select public.manage_archive(%L,%L,%L)',:'wedding',:'guest_token','preview'));
select pg_temp.assert_denied(format('select public.manage_archive(%L,%L,%L)',:'wedding',:'guest_token','restore'));
select public.manage_archive(:'wedding',:'itinerary_token','preview') as impact \gset
select public.manage_archive(:'wedding',:'itinerary_token','purge',:'impact');
select pg_temp.assert(not exists(
  select from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
  where p->>'token'=:'itinerary_token'
), 'Archive Delete purges a record with matching source Delete');

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','guests','none');
select public.update_feature_grant(:'wedding',:'guest_viewer','seating','edit');
select id as named_guest,invitation_id as named_household from public.guests
where wedding_id=:'wedding' and name='Imported guest' \gset
reset role;
insert into public.seating_units(wedding_id,event,label,shape,capacity,position)
values(:'wedding','reception','Table 2','round',4,2) returning id as other_unit \gset
insert into public.seating_placements(wedding_id,event,unit_id,guest_id,seat)
values(:'wedding','reception',:'other_unit',:'named_guest',1);
set local role authenticated;
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'wedding') doc)
  select jsonb_array_length(doc->'seating_placements')=1 and not (doc->'seating_placements'->0 ? 'guest_id')
    and not (doc ? 'guests') from snapshot),
  'Seating carries anonymous occupancy when the Guest list is hidden');
select (public.shared_planner_snapshot(:'wedding')->'seating_revisions'->>'reception')::bigint as seating_revision \gset
select pg_temp.assert_denied(format('select public.change_seating(%L,%L,%L,gen_random_uuid(),%L)',
  :'wedding','reception',:'seating_revision',jsonb_build_object('action','assign','household_id',:'named_household')));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','seating_units',:'other_unit'));
select public.change_seating(:'wedding','reception',:'seating_revision',gen_random_uuid(),
  '{"action":"add","quantity":1,"capacity":8,"shape":"round"}');
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'seating_units')=3,
  'Seating Edit can add tables with no Guest list access');
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','seating','delete');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select public.delete_record('seating_units',:'other_unit',1);
select p->>'token' as seating_token from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
where p->>'kind'='seating_units' and p->>'label'='Table 2' \gset
select pg_temp.assert_denied(format('select public.manage_archive(%L,%L,%L)',:'wedding',:'seating_token','preview'));
select public.manage_archive(:'wedding',:'seating_token','restore');
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'seating_placements')=1,
  'restoring a seating unit restores its assignment without disclosing the guest');

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','menu','edit');
select public.update_feature_grant(:'wedding',:'invitee','menu','view');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select gen_random_uuid() as dessert, gen_random_uuid() as dish, gen_random_uuid() as new_choice \gset
select public.save_planning_record(:'wedding','menu_courses',:'dessert',null,'{"name":"Dessert"}');
select public.save_planning_record(:'wedding','menu_options',:'dish',null,
  jsonb_build_object('course_id',:'dessert','name','Cake','unit_cents',2000,'selected',true));
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'wedding') doc)
  select doc->'menu_options'->0->>'name'='Cake'
    and not (doc->'menu_options'->0 ? 'vendor_id') and doc->'guest_meals'='[]'
    and not (doc ? 'guests') and not (doc->'wedding' ? 'menu_expense_id') from snapshot),
  'Menu access omits the guest list, vendor links and catering expense');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,null,%L)',
  :'wedding','guest_meals',:'new_choice',jsonb_build_object('guest_id',:'named_guest','course_id',:'dessert','option_id',:'dish')));
select :'wedding'||'/'||:'dish'||'/'||gen_random_uuid()||'.jpg' as dish_photo \gset
insert into storage.objects(bucket_id,name) values('menu-photos',:'dish_photo');
select pg_temp.assert(not exists(select from storage.objects where name=:'dish_photo'),
  'new dish photos are private until attached');
select public.save_planning_record(:'wedding','menu_options',:'dish',1,jsonb_build_object('photo_path',:'dish_photo'));
select set_config('request.jwt.claim.sub', :'invitee', true);
select pg_temp.assert(exists(select from storage.objects where name=:'dish_photo'),
  'Menu View can read the attached photo');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'wedding','menu_options',:'dish','{"name":"Unexpected"}'));
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','menu','delete');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select public.delete_record('menu_options',:'dish',2);
select p->>'token' as dish_token from jsonb_array_elements(public.shared_planner_snapshot(:'wedding')->'archive_entries') p
where p->>'kind'='menu_options' and p->>'label'='Cake' \gset
select public.manage_archive(:'wedding',:'dish_token','preview') as photo_impact \gset
select public.manage_archive(:'wedding',:'dish_token','purge',:'photo_impact');
select pg_temp.assert(jsonb_array_length(public.pending_archive_files(:'wedding'))=1,
  'Archive and Menu Delete can clean up the purged menu photo');
delete from storage.objects where name=:'dish_photo';
select pg_temp.assert(jsonb_array_length(public.pending_archive_files(:'wedding'))=0,
  'cleaning up the scoped photo clears its queue entry');

-- Budget owns the ledger and categories. The forecast, expense details and
-- dashboard must not disclose records from a feature without its own grant.
select set_config('request.jwt.claim.sub', :'owner', true);
insert into public.categories(wedding_id,name) values(:'wedding','Budget permissions') returning id as budget_cat \gset
insert into public.expenses(wedding_id,category_id,title,target_cents,agreed_cents)
values(:'wedding',:'budget_cat','Budget-only expense',12000,11000) returning id as budget_expense \gset
insert into public.expenses(wedding_id,category_id,title,target_cents,vendor_id)
values(:'wedding',:'budget_cat','Quote-linked expense',9100,:'venue') returning id as quoted_expense \gset
insert into public.quotes(wedding_id,expense_id,vendor_id,package_name,pricing_basis,unit_cents)
values(:'wedding',:'quoted_expense',:'venue','Private package','fixed',8675) returning id as hidden_quote \gset
update public.expenses set preferred_quote_id=:'hidden_quote' where id=:'quoted_expense';
insert into public.expenses(wedding_id,category_id,title,target_cents)
values(:'wedding',:'budget_cat','Catering expense',9900) returning id as linked_expense \gset
update public.weddings set menu_expense_id=:'linked_expense' where id=:'wedding';
insert into public.installments(wedding_id,expense_id,label,amount_cents,due_date)
values(:'wedding',:'budget_expense','Budget-only deposit',2000,'2027-05-21');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert(not (public.shared_planner_snapshot(:'wedding') ?| array['expenses','payments','installments','categories']),
  'other feature grants do not expose Budget data');
select pg_temp.assert(not exists(select from public.expenses),'legacy expense API cannot bypass a Budget grant');

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','guests','none');
select public.update_feature_grant(:'wedding',:'invitee','planning','none');
select public.update_feature_grant(:'wedding',:'invitee','menu','none');
select public.update_feature_grant(:'wedding',:'invitee','budget','view');
select set_config('request.jwt.claim.sub', :'invitee', true);
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'wedding') doc)
  select jsonb_array_length(doc->'expenses')=3 and jsonb_array_length(doc->'installments')=1
    and not (doc ?| array['quotes','vendors','menu_options','guests','tasks'])
    and not (doc->'wedding' ? 'menu_expense_id')
    and not exists (select from jsonb_array_elements(doc->'expenses') e
      where e ?| array['vendor_id','preferred_quote_id','booked_quote_id','menu_estimate_cents','menu_linked'])
    and (select count(*) from jsonb_array_elements(doc->'expenses') e where e->'forecast_cents'='null')=2
  from snapshot), 'Budget View exposes the ledger and hides forecast sources and amounts from restricted features');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,1,%L)',
  :'wedding','expenses',:'budget_expense','{"title":"Blocked edit"}'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','expenses',:'budget_expense'));

select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','budget','edit');
select set_config('request.jwt.claim.sub', :'invitee', true);
select public.save_planning_record(:'wedding','expenses',:'budget_expense',1,'{"title":"Allowed edit"}');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,%L,%L,2,%L)',
  :'wedding','expenses',:'quoted_expense','{"preferred_quote_id":null}'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,2)','expenses',:'budget_expense'));
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','budget','delete');
select set_config('request.jwt.claim.sub', :'invitee', true);
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,2)','expenses',:'quoted_expense'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','expenses',:'linked_expense'));
select pg_temp.assert_denied(format('select public.delete_record(%L,%L,1)','categories',:'budget_cat'));
select public.delete_record('expenses',:'budget_expense',2);
select pg_temp.assert(jsonb_array_length(public.shared_planner_snapshot(:'wedding')->'expenses')=2,
  'Budget Delete archives an eligible expense and its Budget-only installments');

select pg_temp.assert_denied(format('select public.save_shared_menu_link(%L,%L,null)',:'wedding',:'linked_expense'));
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','menu','edit');
select set_config('request.jwt.claim.sub', :'invitee', true);
select public.save_shared_menu_link(:'wedding',:'linked_expense',null);
select public.save_shared_menu_link(:'wedding',:'linked_expense',null);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'wedding'->>'menu_expense_id' is null,
  'changing the catering link requires both Edit grants and can safely be retried');
select gen_random_uuid() as purchase, gen_random_uuid() as payment \gset
select jsonb_build_object('wedding_id',:'wedding','id',:'purchase','category_id',:'budget_cat',
  'title','Purchase and payment','agreed_cents',2500) as purchase_record,
  jsonb_build_object('wedding_id',:'wedding','id',:'payment','expense_id',:'purchase',
    'kind','payment','amount_cents',2500,'paid_on','2027-05-20','payer_id',:'owner') as payment_record \gset
select public.create_shared_expense(:'purchase_record',:'payment_record');
select public.create_shared_expense(:'purchase_record',:'payment_record');
select public.save_planning_record(:'wedding','payments',:'payment',1,'{"notes":"Updated memo"}');
select pg_temp.assert((with snapshot as materialized (select public.shared_planner_snapshot(:'wedding') doc)
  select jsonb_array_length(doc->'payments')=1 and doc->'payments'->0->>'entered_by'=:'invitee'
    and doc->'payments'->0->>'notes'='Updated memo' from snapshot),
  'a shared purchase and payment commit once with the actual recorder');
select pg_temp.assert(jsonb_array_length(public.shared_payment_history(:'wedding',:'payment'))=1,
  'Budget viewers can read authorized payment history');
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert(public.shared_payment_history(:'wedding',:'payment')='[]',
  'payment history remains hidden without Budget View');
select set_config('request.jwt.claim.sub', :'owner', true);
select public.update_feature_grant(:'wedding',:'invitee','budget','manage');
select set_config('request.jwt.claim.sub', :'invitee', true);
select public.update_feature_grant(:'wedding',:'guest_viewer','budget','view');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',
  :'wedding',:'guest_viewer','budget','manage'));
select set_config('request.jwt.claim.sub', :'guest_viewer', true);
select pg_temp.assert(jsonb_array_length(public.shared_payment_history(:'wedding',:'payment'))=1,
  'a Budget manager can grant View to an existing member');
reset role;
rollback;
