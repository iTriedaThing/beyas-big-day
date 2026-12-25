-- Continue in the disposable wedding-colors transaction with the full permission stack.
reset role;
\ir ../supabase/migrations/20261218000000_wedding_member_access.sql
\ir ../supabase/migrations/20261220174818_feature_access_member_email.sql

create function pg_temp.assert_denied(statement text) returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected permission denied';
exception when insufficient_privilege then null;
end $$;

update auth.users set email='removed@example.invalid',email_confirmed_at=now() where id=:'editor';
update auth.users set email='viewer@example.invalid',email_confirmed_at=now() where id=:'viewer';
insert into public.wedding_members(wedding_id,user_id,display_name)
values (:'other',:'editor','Other wedding collaborator');
insert into private.planner_invitations(email,issued_by,target_wedding,accepted_by,accepted_wedding,feature_grants)
values ('removed@example.invalid',:'owner',:'w',:'editor',:'w','{"vendors":"manage"}') returning id as used_link \gset
insert into private.planner_invitations(email,issued_by,target_wedding,feature_grants)
values ('removed@example.invalid',:'owner',:'w','{"vendors":"edit"}') returning id as pending_link \gset

set local role authenticated;
select pg_temp.assert(not has_function_privilege('anon','public.set_wedding_member_active(uuid,uuid,boolean)','execute'),'signed-out callers cannot change membership');
select pg_temp.assert(public.feature_management(:'w') is null,'another wedding owner cannot read the roster');
select pg_temp.assert_denied(format('select public.set_wedding_member_active(%L,%L,false)',:'w',:'editor'));
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.feature_management(:'w')->'members'=jsonb_build_array(
  jsonb_build_object('user_id',:'viewer','display_name','Vendor viewer','email','viewer@example.invalid','is_active',true,
    'grants',jsonb_build_object('vendors','none'))),'delegated roster includes emails only for eligible members');
select pg_temp.assert_denied(format('select public.set_wedding_member_active(%L,%L,false)',:'w',:'viewer'));
select public.update_feature_grant(:'w',:'viewer','vendors','edit');

select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.feature_management(:'w')->'members' @> jsonb_build_array(
  jsonb_build_object('user_id',:'editor','email','removed@example.invalid')),'owner roster includes the current account email');
select pg_temp.assert_denied(format('select public.set_wedding_member_active(%L,%L,false)',:'w',:'owner'));
select pg_temp.assert_denied(format('select public.set_wedding_member_active(%L,%L,false)',:'other',:'editor'));
select pg_temp.assert(public.set_wedding_member_active(:'w',:'editor',false) @> jsonb_build_object('members',
  jsonb_build_array(jsonb_build_object('user_id',:'editor','email','removed@example.invalid','is_active',false,'grants','{}'::jsonb))),
  'removal returns a restorable roster entry');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',:'w',:'editor','vendors','view'));
select pg_temp.assert(public.budget_snapshot(:'w')->'members' @> jsonb_build_array(
  jsonb_build_object('user_id',:'editor','is_active',false)),'owner can still resolve membership attribution');

select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.planner_access(:'used_link')->'weddings' @> jsonb_build_array(jsonb_build_object('id',:'other'))
  and jsonb_array_length(public.planner_access(:'used_link')->'weddings')=1,'other wedding stays accessible');
select pg_temp.assert(public.planner_access(:'used_link')->>'accepted_wedding' is null
  and public.planner_access(:'pending_link')->'incoming'='[]'::jsonb,'existing invitation links cannot route to a removed wedding');
select pg_temp.assert_denied(format('select public.accept_planner_invite(%L,%L,null,null)',:'pending_link','Removed member'));
select pg_temp.assert(public.shared_planner_snapshot(:'w') is null and public.feature_management(:'w') is null
  and private.wedding_colors(:'w') is null,'removed session cannot read the planner, roster or palette');
select pg_temp.assert_denied(format('select public.update_feature_grant(%L,%L,%L,%L)',:'w',:'viewer','vendors','none'));

select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.feature_management(:'w') is null,'members without Manage cannot read roster emails');
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'permissions'->>'vendors'='edit','second authorized member retains delegated grant');
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.set_wedding_member_active(:'w',:'editor',true) @> jsonb_build_object('members',
  jsonb_build_array(jsonb_build_object('user_id',:'editor','is_active',true,'grants',jsonb_build_object('vendors','manage')))),
  'restoring reuses the original grants');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w')->'permissions'->>'vendors'='manage','restored session can read with its original grants');
select public.update_feature_grant(:'w',:'viewer','vendors','view');
\ir itinerary-choices.sql
