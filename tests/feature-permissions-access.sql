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
\ir ../supabase/migrations/20261128155611_wedding_feature_permissions.sql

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
  :'wedding',:'invitee','archive','edit'));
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
reset role;
rollback;
