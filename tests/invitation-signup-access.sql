-- Run after the invitation signup check migration on a disposable database.
begin;

create function pg_temp.assert_signup(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %',message; end if;
end $$;

insert into auth.users(id,email,email_confirmed_at)
values(gen_random_uuid(),'existing@example.invalid',now()) returning id as existing_user \gset
insert into public.weddings(name) values('Signup eligibility fixture') returning id as wedding \gset
insert into private.planner_invitations(email,issued_by)
values('invited@example.invalid',:'existing_user') returning id as active_link \gset
insert into private.planner_invitations(email,issued_by)
values('existing@example.invalid',:'existing_user') returning id as active_existing_link \gset
insert into private.planner_invitations(email,issued_by,expires_at)
values('invited@example.invalid',:'existing_user',now()) returning id as expired_link \gset
insert into private.planner_invitations(email,issued_by,revoked_at)
values('invited@example.invalid',:'existing_user',now()) returning id as revoked_link \gset
insert into private.planner_invitations(email,issued_by,accepted_by,accepted_wedding)
values('existing@example.invalid',:'existing_user',:'existing_user',:'wedding') returning id as accepted_link \gset

set local role anon;
select pg_temp.assert_signup(public.check_planner_signup(upper(:'active_link'), '  INVITED@example.invalid ') is true,
  'the anonymous check accepts the active link and normalizes the address');
select pg_temp.assert_signup(public.check_planner_signup(:'active_existing_link','existing@example.invalid') is true,
  'the correct address passes even if its account already exists');
select pg_temp.assert_signup(public.check_planner_signup(:'active_link','existing@example.invalid') is false
  and public.check_planner_signup(:'active_link','unregistered@example.invalid') is false,
  'mismatch is identical regardless of account existence');
select pg_temp.assert_signup(public.check_planner_signup(:'expired_link','invited@example.invalid') is false
  and public.check_planner_signup(:'revoked_link','invited@example.invalid') is false
  and public.check_planner_signup(:'accepted_link','existing@example.invalid') is false,
  'expired, revoked and accepted links are ineligible even with the right address');
select pg_temp.assert_signup(public.check_planner_signup(gen_random_uuid()::text,'invited@example.invalid') is false
  and public.check_planner_signup(null,'invited@example.invalid') is false
  and public.check_planner_signup('bad-link','invited@example.invalid') is false
  and public.check_planner_signup(:'active_link',null) is false
  and public.check_planner_signup(:'active_link',' ') is false,
  'unknown, missing and malformed inputs return false');

reset role;
select pg_temp.assert_signup(not has_schema_privilege('anon','private','usage')
  and not has_table_privilege('anon','private.planner_invitations','select')
  and not has_table_privilege('authenticated','private.planner_invitations','select')
  and not has_table_privilege('anon','auth.users','select')
  and not has_function_privilege('authenticated','public.check_planner_signup(text,text)','execute')
  and not has_function_privilege('anon','public.before_beta_signup(jsonb)','execute')
  and not has_function_privilege('anon','public.accept_planner_invite(uuid,text,text,text)','execute'),
  'anonymous eligibility adds no table, hook or acceptance access');

rollback;
