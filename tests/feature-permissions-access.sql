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
insert into public.weddings(name) values ('Big Day test') returning id as wedding \gset
insert into public.weddings(name) values ('Smoke test') returning id as other \gset
insert into public.wedding_members values
  (:'wedding', :'owner', 'First partner'),
  (:'wedding', :'co_owner', 'Second partner'),
  (:'other', :'manager', 'Other owner');

\ir ../supabase/migrations/20261128152502_wedding_archive.sql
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
rollback;
