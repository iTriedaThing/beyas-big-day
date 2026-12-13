-- Run through tests/all.sql on a disposable PostgreSQL database.
\set ON_ERROR_STOP on
begin;
\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql
\ir ../supabase/migrations/20261203131541_shared_reception_floor_plan.sql
\ir ../supabase/migrations/20261207231129_reception_room_expansion.sql

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %',message; end if;
end;
$$;
create function pg_temp.reject(statement text, expected_state text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate=expected_state then return; end if;
    raise;
  end;
  raise exception 'Expected SQLSTATE %',expected_state;
end;
$$;

insert into auth.users(id) values(gen_random_uuid()) returning id as owner \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as editor \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as viewer \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as outsider \gset
insert into public.weddings(name) values('Existing menu') returning id as wedding \gset
insert into public.weddings(name) values('Another wedding') returning id as other \gset
insert into public.wedding_members(wedding_id,user_id,display_name,is_owner) values
  (:'wedding',:'owner','Owner',true),(:'wedding',:'editor','Editor',false),
  (:'wedding',:'viewer','Viewer',false),(:'other',:'outsider','Other owner',true);
select set_config('request.jwt.claim.sub',:'owner',true);
insert into public.invitations(wedding_id,household_name)
values(:'wedding','Our friends') returning id as household \gset
insert into public.guests(wedding_id,invitation_id,name,rsvp,dietary_notes,caterer_confirmation)
values(:'wedding',:'household','Guest','yes','No nuts','Chef confirmed') returning id as guest \gset
insert into public.menu_courses(wedding_id,name,choices_offered)
values(:'wedding','Mains',true) returning id as course \gset
insert into public.menu_options(wedding_id,course_id,name,pricing_basis,unit_cents,selected)
values(:'wedding',:'course','Tart','per_choice',2500,true) returning id as dish \gset
insert into public.guest_meals(wedding_id,guest_id,course_id,option_id)
values(:'wedding',:'guest',:'course',:'dish');
select public.budget_snapshot(:'wedding') as original \gset

\ir ../supabase/migrations/20261213054923_menu_service_style.sql

set local role authenticated;
select pg_temp.assert(public.budget_snapshot(:'wedding')->'wedding'->>'menu_service_style'='plated',
  'existing wedding starts plated');
select public.update_feature_grant(:'wedding',:'editor','menu','edit');
select public.update_feature_grant(:'wedding',:'viewer','menu','view');
select public.save_menu_service_style(:'wedding','plated','buffet',0);
select public.save_menu_service_style(:'wedding','plated','buffet',0);
select public.budget_snapshot(:'wedding') as switched \gset
select pg_temp.assert(:'switched'::jsonb->'wedding'->>'menu_service_revision'='1',
  'retry preserves revision');
select pg_temp.assert(:'switched'::jsonb->'menu_courses'=:'original'::jsonb->'menu_courses'
  and :'switched'::jsonb->'menu_options'=:'original'::jsonb->'menu_options'
  and :'switched'::jsonb->'guest_meals'=:'original'::jsonb->'guest_meals'
  and :'switched'::jsonb->'guests'=:'original'::jsonb->'guests'
  and :'switched'::jsonb->'menu_estimate'=:'original'::jsonb->'menu_estimate',
  'switch keeps choices, dishes, dietary data and estimate');
select pg_temp.reject(format('update public.weddings set menu_service_style=%L where id=%L','invalid',:'wedding'),'23514');

select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'wedding'->>'menu_service_style'='buffet',
  'Menu View reads the shared style');
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,%L,1)',:'wedding','buffet','plated'),'42501');
update public.weddings set menu_service_style='plated' where id=:'wedding';
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'wedding'->>'menu_service_style'='buffet',
  'direct owner API does not let a viewer bypass the Menu Edit grant');

select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding')->'wedding'->>'menu_service_revision'='1',
  'Menu Edit reads the expected revision');
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,null,1)',:'wedding','buffet'),'22023');
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,%L,1)',:'wedding','buffet','invalid'),'22023');
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,%L,null)',:'wedding','buffet','plated'),'22023');
select public.save_menu_service_style(:'wedding','buffet','plated',1);
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,%L,0)',:'wedding','plated','buffet'),'P0001');
select public.save_menu_service_style(:'wedding','plated','buffet',2);

select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.budget_snapshot(:'wedding')->'wedding'->>'menu_service_style'='buffet',
  'owner reads a scoped editor’s saved style');
select public.update_feature_grant(:'wedding',:'viewer','menu','none');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(not (public.shared_planner_snapshot(:'wedding')->'wedding' ?| array['menu_service_style','menu_service_revision'])
  and private.menu_service_fields(:'wedding')='{}'::jsonb,
  'membership without Menu View cannot read the style');

select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert(public.shared_planner_snapshot(:'wedding') is null,'outsider gets no snapshot');
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,%L,3)',:'wedding','buffet','plated'),'42501');
select pg_temp.assert(public.budget_snapshot(:'other')->'wedding'->>'menu_service_style'='plated',
  'saving style in one wedding leaves the other unchanged');
reset role;
set local role anon;
select pg_temp.reject(format('select public.save_menu_service_style(%L,%L,%L,3)',:'wedding','buffet','plated'),'42501');
rollback;
