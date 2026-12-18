\set ON_ERROR_STOP on
begin;
\ir ../supabase/migrations/20261128152502_wedding_archive.sql
\ir ../supabase/migrations/20261128154300_fix_vendor_photo_upload.sql
\ir ../supabase/migrations/20261201133014_wedding_feature_permissions.sql
\ir ../supabase/migrations/20261203131541_shared_reception_floor_plan.sql
\ir ../supabase/migrations/20261207231129_reception_room_expansion.sql
\ir ../supabase/migrations/20261212214414_planner_invitation_email.sql
\ir ../supabase/migrations/20261213054923_menu_service_style.sql

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %',message; end if;
end $$;
\ir ../supabase/migrations/20261213235806_vendor_packages.sql
\ir ../supabase/migrations/20261213235818_reusable_vendor_criteria.sql
\ir ../supabase/migrations/20261214000124_reception_seat_positions.sql
insert into auth.users(id) values(gen_random_uuid()) returning id as owner \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as editor \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as viewer \gset
insert into auth.users(id) values(gen_random_uuid()) returning id as outsider \gset
insert into public.weddings(name,planning_headcount) values('Original colors',70) returning id as w \gset
insert into public.weddings(name) values('Another wedding') returning id as other \gset
insert into public.wedding_members(wedding_id,user_id,display_name,is_owner) values
  (:'w',:'owner','Owner',true),(:'w',:'editor','Vendor editor',false),
  (:'w',:'viewer','Vendor viewer',false),(:'other',:'outsider','Another owner',true);

\ir ../supabase/migrations/20261215042444_wedding_colors.sql
insert into public.weddings(name) values('Fresh wedding') returning id as fresh \gset
select pg_temp.assert((select primary_color='#345471' and accent_color='#974e38' from public.weddings where id=:'fresh'),'new palette');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.budget_snapshot(:'w')#>>'{wedding,primary_color}'='#472f5b','existing palette');
select public.update_feature_grant(:'w',:'viewer','menu','view');
select public.update_feature_grant(:'w',:'editor','vendors','manage');
select version as previous from public.weddings where id=:'w' \gset
update public.weddings set primary_color='#abcdef',accent_color='#123456' where id=:'w' and version=:previous;
update public.weddings set accent_color='#000000' where id=:'w' and version=:previous;
select pg_temp.assert(public.budget_snapshot(:'w')#>>'{wedding,accent_color}'='#123456','owner reload');
do $$begin
  begin
    update public.weddings set primary_color='#fff';
    raise exception 'accepted shorthand';
  exception when check_violation then null; end;
  begin
    update public.weddings set accent_color='invalid';
    raise exception 'accepted invalid accent';
  exception when check_violation then null; end;
end$$;
select set_config('request.jwt.claim.sub',:'editor',true);
update public.weddings set accent_color='#ffffff' where id=:'w';
select pg_temp.assert(public.shared_planner_snapshot(:'w')#>>'{wedding,accent_color}'='#123456','feature manager cannot edit');
select pg_temp.assert(not ((public.shared_planner_snapshot(:'w')->'wedding') ? 'menu_service_style'),'menu stays private');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w')#>>'{wedding,primary_color}'='#abcdef','member sees colors');
update public.weddings set primary_color='#000000' where id=:'w';
select pg_temp.assert(public.shared_planner_snapshot(:'w')#>>'{wedding,primary_color}'='#abcdef','viewer cannot edit');
select set_config('request.jwt.claim.sub',:'outsider',true);
select pg_temp.assert(private.wedding_colors(:'w') is null,'helper rejects outsiders');
select pg_temp.assert(public.shared_planner_snapshot(:'w') is null,'unrelated wedding hidden');
\ir wedding-member-access.sql
rollback;
