-- Continue in the disposable member access transaction.
reset role;
\ir ../supabase/migrations/20261225182209_itinerary_choices.sql
insert into public.vendors(wedding_id,name) values(:'w','Venue') returning id as hall \gset
insert into public.vendors(wedding_id,name) values(:'w','Photographer') returning id as photo \gset
insert into public.vendors(wedding_id,name) values(:'other','Other venue') returning id as foreign_vendor \gset
select gen_random_uuid() as activity \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','itinerary','edit');
select public.update_feature_grant(:'w',:'editor','itinerary','view');
select public.save_planning_record(:'w','itinerary_items',:'activity',null,jsonb_build_object(
  'title','Portraits','track','Together','custom_track','Family','start_time','12:05',
  'vendor_id',:'hall'::uuid,'extra_vendor_ids',jsonb_build_array(:'photo'::uuid)));
select pg_temp.assert(public.budget_snapshot(:'w')#>>'{itinerary_items,0,extra_vendor_ids,0}'=:'photo','owner retains both vendors');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.assert(public.shared_planner_snapshot(:'w')#>>'{itinerary_items,0,extra_vendor_ids,0}'=:'photo','vendor viewer sees second link');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,''itinerary_items'',%L,1,%L)',
  :'w',:'activity','{"custom_track":"Test"}'));
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert_denied(format('select public.save_planning_record(%L,''itinerary_items'',%L,1,%L)',
  :'w',:'activity',jsonb_build_object('extra_vendor_ids',jsonb_build_array(:'foreign_vendor'::uuid))));
select set_config('request.jwt.claim.sub',:'owner',true);
select public.update_feature_grant(:'w',:'viewer','vendors','none');
select set_config('request.jwt.claim.sub',:'viewer',true);
select pg_temp.assert(not ((public.shared_planner_snapshot(:'w')#>'{itinerary_items,0}') ?| array['vendor_id','extra_vendor_ids']),'links hidden');
select pg_temp.assert_denied(format('select public.save_planning_record(%L,''itinerary_items'',%L,1,%L)',
  :'w',:'activity','{"extra_vendor_ids":[]}'));
select public.save_planning_record(:'w','itinerary_items',:'activity',1,'{"custom_track":"Friends"}');
select set_config('request.jwt.claim.sub',:'owner',true);
select pg_temp.assert(public.budget_snapshot(:'w')#>>'{itinerary_items,0,extra_vendor_ids,0}'=:'photo','restricted edit retained links');
