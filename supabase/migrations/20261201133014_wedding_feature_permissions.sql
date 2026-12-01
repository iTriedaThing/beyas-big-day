-- Run the ownership backfill once, at the feature-permissions cutover.
update public.wedding_members set is_owner = true where not is_owner;

create type private.wedding_feature as enum (
  'budget', 'vendors', 'guests', 'planning', 'schedule',
  'moodboard', 'itinerary', 'menu', 'archive', 'seating'
);

-- Enum order defines inheritance. Store no row for 'none'.
create type private.feature_permission as enum ('none', 'view', 'edit', 'delete', 'manage');

create table private.wedding_feature_grants (
  wedding_id uuid not null,
  user_id uuid not null,
  feature private.wedding_feature not null,
  permission private.feature_permission not null check (permission > 'none'),
  primary key (wedding_id, user_id, feature),
  foreign key (wedding_id, user_id)
    references public.wedding_members (wedding_id, user_id) on delete cascade
);

alter table private.wedding_feature_grants enable row level security;
revoke all on private.wedding_feature_grants from public, anon, authenticated;

-- Called by trusted SQL entry points. Identity always comes from the session.
create function private.feature_permission_for(w uuid, selected_feature private.wedding_feature)
returns private.feature_permission
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when member.is_owner then 'manage'::private.feature_permission
                else grant_row.permission end
    from public.wedding_members member
    left join private.wedding_feature_grants grant_row
      on grant_row.wedding_id = member.wedding_id and grant_row.user_id = member.user_id
      and grant_row.feature = selected_feature
    where member.wedding_id = w and member.user_id = auth.uid() and selected_feature is not null
  ), 'none'::private.feature_permission);
$$;

create function private.set_feature_permission(
  w uuid, target_user uuid, selected_feature private.wedding_feature, new_permission private.feature_permission
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor_is_owner boolean;
  target_is_owner boolean;
  target_permission private.feature_permission;
begin
  if new_permission is null or selected_feature is null
     or private.feature_permission_for(w, selected_feature) <> 'manage' then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  -- Serialize grant changes within a wedding, including manager revocation.
  -- Membership and ownership mutations must take the same lock.
  perform 1 from public.weddings where id = w for update;

  if private.feature_permission_for(w, selected_feature) <> 'manage' then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  select is_owner into actor_is_owner
  from public.wedding_members where wedding_id = w and user_id = auth.uid();

  select is_owner into target_is_owner
  from public.wedding_members where wedding_id = w and user_id = target_user;

  if not found or target_is_owner then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  select permission into target_permission
  from private.wedding_feature_grants
  where wedding_id = w and user_id = target_user and feature = selected_feature;

  if not actor_is_owner and (new_permission = 'manage' or target_permission = 'manage') then
    raise exception 'Feature grant unavailable' using errcode = '42501';
  end if;

  if new_permission = 'none' then
    delete from private.wedding_feature_grants
    where wedding_id = w and user_id = target_user and feature = selected_feature;
  else
    insert into private.wedding_feature_grants (wedding_id, user_id, feature, permission)
    values (w, target_user, selected_feature, new_permission)
    on conflict (wedding_id, user_id, feature) do update set permission = excluded.permission;
  end if;
end;
$$;

revoke all on function private.feature_permission_for(uuid, private.wedding_feature)
  from public, anon, authenticated;
revoke all on function private.set_feature_permission(uuid, uuid, private.wedding_feature, private.feature_permission)
  from public, anon, authenticated;

-- Legacy policies and privileged commands use this predicate to authorize the
-- full planner. Scoped collaborators use separately authorized entry points.
-- Keep the existing function identity so dependent policies use this check.
create or replace function private.is_member(w uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.wedding_members
    where wedding_id = w and user_id = auth.uid() and is_owner
  );
$$;

create function private.scoped_record_feature(kind text) returns private.wedding_feature
language sql immutable set search_path = '' as $$
  select case kind
    when 'invitations' then 'guests'
    when 'guests' then 'guests'
    when 'tasks' then 'planning'
    when 'events' then 'schedule'
    when 'itinerary_items' then 'itinerary'
    when 'seating_units' then 'seating'
    when 'menu_courses' then 'menu'
    when 'menu_options' then 'menu'
    when 'guest_meals' then 'menu'
    when 'categories' then 'budget'
    when 'expenses' then 'budget'
    when 'installments' then 'budget'
    when 'payments' then 'budget'
    when 'contract_amendments' then 'budget'
    when 'vendors' then 'vendors'
    when 'quotes' then 'vendors'
    when 'vendor_photos' then 'vendors'
    when 'comparison_lists' then 'vendors'
    when 'comparison_criteria' then 'vendors'
    when 'comparison_options' then 'vendors'
    when 'comparison_answers' then 'vendors'
  end::private.wedding_feature;
$$;
revoke all on function private.scoped_record_feature(text) from public,anon,authenticated;

create function private.budget_dependencies_allowed(w uuid, kind text, record_id uuid,
  minimum private.feature_permission, purge boolean) returns boolean
language sql stable set search_path = '' as $$
  with affected as (
    select e.id from public.expenses e where e.wedding_id=w and (
      (kind='expenses' and e.id=record_id) or (kind='categories' and e.category_id=record_id)
    ) and (purge or kind='expenses' or e.is_active)
  )
  select (
    private.feature_permission_for(w,'vendors') >= minimum or not exists (
      select from public.quotes q join affected e on e.id=q.expense_id
      where q.wedding_id=w and (purge or q.is_active)
    )
  ) and (
    private.feature_permission_for(w,'menu') >= 'edit' or not exists (
      select from public.weddings wedding join affected e on e.id=wedding.menu_expense_id where wedding.id=w
    )
  );
$$;
revoke all on function private.budget_dependencies_allowed(uuid,text,uuid,private.feature_permission,boolean)
  from public,anon,authenticated;

create function private.vendor_dependencies_allowed(w uuid, kind text, record_id uuid,
  minimum private.feature_permission, purge boolean) returns boolean
language sql stable set search_path='' as $$
  with recursive independently_archived(kind,id) as (
    select 'expenses',id::text from public.expenses where wedding_id=w and not is_active
    union all select 'events',id::text from public.events where wedding_id=w and not is_active
    union all select 'menu_options',id::text from public.menu_options where wedding_id=w and not is_active
    union all select 'quotes',id::text from public.quotes where wedding_id=w and not is_active
  ), affected(kind,id) as (
    select kind,record_id::text
    union select d.child,d.child_id from affected a
      join private.archive_dependencies d on d.wedding_id=w and d.parent=a.kind and d.parent_id=a.id
    where purge or not exists(select from independently_archived x where x.kind=d.child and x.id=d.child_id)
  )
  select not exists (
    select from affected a where private.feature_permission_for(w,private.scoped_record_feature(a.kind)) < minimum
  ) and (
    private.feature_permission_for(w,'menu') >= 'edit' or not exists (
      select from public.weddings wedding join affected a on a.kind='expenses' and a.id=wedding.menu_expense_id::text
      where wedding.id=w
    )
  ) and (not purge or (
    (private.feature_permission_for(w,'itinerary') >= 'edit' or not exists (
      select from public.itinerary_items i join affected a on a.kind='vendors' and a.id=i.vendor_id::text where i.wedding_id=w
    )) and
    (private.feature_permission_for(w,'budget') >= 'edit' or not exists (
      select from public.expenses e join affected a on a.kind='quotes' and a.id=e.preferred_quote_id::text
      where e.wedding_id=w and not exists(select from affected x where x.kind='expenses' and x.id=e.id::text)
    )) and
    (private.feature_permission_for(w,'guests') >= 'view' or not exists (
      select from public.guest_meals m join affected a on a.kind='guest_meals' and a.id=m.id::text where m.wedding_id=w
    ))
  ));
$$;
revoke all on function private.vendor_dependencies_allowed(uuid,text,uuid,private.feature_permission,boolean)
  from public,anon,authenticated;

-- Scoped Archive actions currently operate on records from the scoped cards.
-- Guest and household actions also check dependent seats and choices.
create function private.scoped_archive_allowed(entry private.archive_entries, minimum private.feature_permission)
returns boolean language sql stable set search_path = '' as $$
  with guests as materialized (
    select g.id, g.is_active from public.guests g where g.wedding_id=entry.wedding_id
      and ((entry.kind='guests' and g.id=entry.record_id)
        or (entry.kind='invitations' and g.invitation_id=entry.record_id))
  )
  select private.feature_permission_for(entry.wedding_id,'archive') >= minimum
    and private.feature_permission_for(entry.wedding_id,private.scoped_record_feature(entry.kind)) >= minimum
    and (minimum='view' or entry.kind not in ('categories','expenses')
      or private.budget_dependencies_allowed(entry.wedding_id,entry.kind,entry.record_id,minimum,minimum='delete'))
    and (minimum='view' or private.scoped_record_feature(entry.kind)<>'vendors'
      or private.vendor_dependencies_allowed(entry.wedding_id,entry.kind,entry.record_id,minimum,minimum='delete'))
    and (minimum <> 'delete' or entry.kind <> 'seating_units'
      or private.feature_permission_for(entry.wedding_id,'guests') >= 'view'
      or not exists(select from private.held_seats h where h.wedding_id=entry.wedding_id and h.unit_id=entry.record_id))
    and (minimum <> 'delete' or entry.kind not in ('menu_courses','menu_options')
      or private.feature_permission_for(entry.wedding_id,'guests') >= 'view'
      or not exists(select from public.guest_meals m where m.wedding_id=entry.wedding_id
        and ((entry.kind='menu_courses' and m.course_id=entry.record_id)
          or (entry.kind='menu_options' and m.option_id=entry.record_id))))
    and case when minimum = 'view' then true else (
      (private.feature_permission_for(entry.wedding_id,'menu') >= minimum or not exists (
        select from public.guest_meals m join guests g on g.id=m.guest_id
        join public.menu_courses c on c.wedding_id=m.wedding_id and c.id=m.course_id
        where m.wedding_id=entry.wedding_id
          and (minimum='delete' or (not m.deleted and c.is_active and (entry.kind='guests' or g.is_active)))
      )) and
      (private.feature_permission_for(entry.wedding_id,'seating') >= minimum or not exists (
        select from private.held_seats h join guests g on g.id=h.guest_id
        join public.seating_units u on u.wedding_id=h.wedding_id and u.id=h.unit_id
        where h.wedding_id=entry.wedding_id
          and (minimum='delete' or (u.is_active and (entry.kind='guests' or g.is_active)))
        union all
        select from public.seating_placements p join guests g on g.id=p.guest_id
        where p.wedding_id=entry.wedding_id and minimum='delete'
      ))
    ) end;
$$;

create function private.scoped_archive_entries(w uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'token',e.token,'kind',e.kind,'label',e.label,'archived_at',e.archived_at,
    'can_restore',private.scoped_archive_allowed(e,'edit'),
    'can_purge',private.scoped_archive_allowed(e,'delete')
  ) order by e.archived_at desc nulls last,e.label,e.token),'[]'::jsonb)
  from private.archive_entries e
  where e.wedding_id=w and private.scoped_archive_allowed(e,'view');
$$;
revoke all on function private.scoped_archive_allowed(private.archive_entries,private.feature_permission),
  private.scoped_archive_entries(uuid) from public,anon,authenticated;

-- Keep linked amounts opaque when their source feature is unavailable. All
-- financial rows and their dependents are read under the same MVCC snapshot.
create function private.scoped_budget_records(w uuid, see_vendors boolean, see_menu boolean) returns jsonb
language sql stable set search_path = '' as $$
  with expenses as materialized (
    select e.* from public.expenses e
    join public.categories c on c.wedding_id=e.wedding_id and c.id=e.category_id
    left join public.vendors v on v.wedding_id=e.wedding_id and v.id=e.vendor_id
    where e.wedding_id=w and e.is_active and c.is_active and (e.vendor_id is null or v.is_active)
  ), active_quotes as materialized (
    select q.* from public.quotes q join expenses e on e.id=q.expense_id
    join public.vendors v on v.wedding_id=q.wedding_id and v.id=q.vendor_id
    where q.wedding_id=w and q.is_active and v.is_active
  )
  select jsonb_build_object(
    'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'version',c.version) order by c.name,c.id)
      from public.categories c where c.wedding_id=w and c.is_active),'[]'),
    'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'category_id',e.category_id,
      'title',e.title,'target_cents',e.target_cents,'agreed_cents',e.agreed_cents,'notes',e.notes,'version',e.version,
      'forecast_cents',case
        when e.agreed_cents is not null then e.agreed_cents
        when e.id=wedding.menu_expense_id then null
        when q.id is not null then case when see_vendors then q.unit_cents * case when q.pricing_basis='per_person' then q.headcount else 1 end end
        else e.target_cents end)
      || case when see_vendors then jsonb_build_object('vendor_id',e.vendor_id,
        'preferred_quote_id',q.id,'booked_quote_id',booked.id) else '{}'::jsonb end
      || case when see_menu and e.id=wedding.menu_expense_id then '{"menu_linked":true}'::jsonb else '{}'::jsonb end
      order by e.title,e.id)
      from expenses e join public.weddings wedding on wedding.id=w
      left join active_quotes q on q.id=e.preferred_quote_id
      left join active_quotes booked on booked.id=e.booked_quote_id),'[]'),
    'installments',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'expense_id',i.expense_id,
      'label',i.label,'amount_cents',i.amount_cents,'due_date',i.due_date,'version',i.version) order by i.due_date,i.id)
      from public.installments i join expenses e on e.id=i.expense_id
      where i.wedding_id=w and i.is_active and e.agreed_cents is not null),'[]'),
    'payments',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'expense_id',p.expense_id,
      'installment_id',case when i.is_active then p.installment_id end,'kind',p.kind,'amount_cents',p.amount_cents,
      'paid_on',p.paid_on,'payer_id',p.payer_id,'entered_by',p.entered_by,'notes',p.notes,'version',p.version)
      order by p.paid_on,p.created_at,p.id) from public.payments p join expenses e on e.id=p.expense_id
      left join public.installments i on i.wedding_id=p.wedding_id and i.id=p.installment_id
      where p.wedding_id=w and p.is_active),'[]'),
    'amendments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'expense_id',a.expense_id,
      'previous_cents',a.previous_cents,'agreed_cents',a.agreed_cents,'reason',a.reason,'entered_by',a.entered_by,
      'created_at',a.created_at) order by a.created_at,a.id)
      from public.contract_amendments a join expenses e on e.id=a.expense_id where a.wedding_id=w),'[]')
  );
$$;
revoke all on function private.scoped_budget_records(uuid,boolean,boolean) from public,anon,authenticated;

create function private.scoped_vendor_records(w uuid, see_budget boolean) returns jsonb
language sql stable set search_path='' as $$
  with vendors as materialized (
    select * from public.vendors where wedding_id=w and is_active
  ), quotes as materialized (
    select q.* from public.quotes q join vendors v on v.id=q.vendor_id
    join public.expenses e on e.wedding_id=q.wedding_id and e.id=q.expense_id
    join public.categories c on c.wedding_id=e.wedding_id and c.id=e.category_id
    left join public.vendors ev on ev.wedding_id=e.wedding_id and ev.id=e.vendor_id
    where q.wedding_id=w and q.is_active and e.is_active and c.is_active and (e.vendor_id is null or ev.is_active)
  ), lists as materialized (
    select * from public.comparison_lists where wedding_id=w and is_active
  ), criteria as materialized (
    select c.* from public.comparison_criteria c join lists l on l.id=c.list_id
    where c.wedding_id=w and c.is_active and not c.removed
  ), options as materialized (
    select o.* from public.comparison_options o join lists l on l.id=o.list_id join vendors v on v.id=o.vendor_id
    left join quotes q on q.id=o.quote_id where o.wedding_id=w and (o.quote_id is null or q.id is not null)
  )
  select jsonb_build_object(
    'comparison_ready',true,
    'vendors',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'contact_name',v.contact_name,
      'email',v.email,'phone',v.phone,'website',v.website,'notes',v.notes,'next_step',v.next_step,
      'vendor_kind',v.vendor_kind,'rating',v.rating,'version',v.version) order by v.name,v.id) from vendors v),'[]'),
    'quotes',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'vendor_id',q.vendor_id,'package_name',q.package_name,
      'pricing_basis',q.pricing_basis,'unit_cents',q.unit_cents,'headcount',q.headcount,'details',q.details,
      'rating',q.rating,'notes',q.notes,'version',q.version)
      || case when see_budget then jsonb_build_object('expense_id',q.expense_id) else '{}'::jsonb end
      order by q.package_name,q.id) from quotes q),'[]'),
    'vendor_photos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'vendor_id',p.vendor_id,
      'storage_path',p.storage_path,'caption',p.caption,'version',p.version) order by p.id)
      from public.vendor_photos p join vendors v on v.id=p.vendor_id where p.wedding_id=w and p.is_active),'[]'),
    'comparison_lists',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'version',l.version) order by l.name,l.id) from lists l),'[]'),
    'comparison_criteria',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'list_id',c.list_id,'label',c.label,
      'section',c.section,'position',c.position,'must_have',c.must_have,'version',c.version) order by c.position,c.id) from criteria c),'[]'),
    'comparison_options',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'list_id',o.list_id,'vendor_id',o.vendor_id,
      'quote_id',o.quote_id,'selected',o.selected,'version',o.version) order by o.id) from options o),'[]'),
    'comparison_answers',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'list_id',a.list_id,'criterion_id',a.criterion_id,
      'option_id',a.option_id,'offer',a.offer,'fit',a.fit,'notes',a.notes,'version',a.version) order by a.id)
      from public.comparison_answers a join options o on o.id=a.option_id join criteria c on c.id=a.criterion_id
      where a.wedding_id=w),'[]')
  );
$$;
revoke all on function private.scoped_vendor_records(uuid,boolean) from public,anon,authenticated;

-- Explicit field lists keep new wedding settings and cross-feature data out of
-- the scoped response by default. The caller's grants and data share a snapshot.
create function private.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with membership as (
    select m.wedding_id, m.is_owner
    from public.wedding_members m
    where m.wedding_id = w and m.user_id = auth.uid()
  ), access as materialized (
    select m.wedding_id, m.is_owner,
           private.feature_permission_for(w, 'guests') as guest_permission,
           private.feature_permission_for(w, 'planning') as checklist_permission,
           private.feature_permission_for(w, 'schedule') >= 'view' as see_schedule,
           private.feature_permission_for(w, 'itinerary') >= 'view' as see_itinerary,
           private.feature_permission_for(w, 'archive') >= 'view' as see_archive,
           private.feature_permission_for(w, 'seating') >= 'view' as see_seating,
           private.feature_permission_for(w, 'menu') >= 'view' as see_menu,
           private.feature_permission_for(w, 'budget') as budget_permission,
           private.feature_permission_for(w, 'vendors') >= 'view' as see_vendors,
           private.feature_permission_for(w, 'moodboard') >= 'view' as see_moodboard,
           (select jsonb_object_agg(f.feature, private.feature_permission_for(w, f.feature))
            from unnest(enum_range(null::private.wedding_feature)) as f(feature)) as permissions
    from membership m
  )
  select jsonb_build_object(
    'owner', a.is_owner,
    'permissions', a.permissions,
    'wedding', jsonb_build_object('id', wedding.id, 'name', wedding.name)
      || case when a.guest_permission >= 'view' then jsonb_build_object('planning_headcount', wedding.planning_headcount) else '{}'::jsonb end
      || case when a.see_menu or a.see_vendors or a.budget_permission >= 'view' then jsonb_build_object('currency',wedding.currency) else '{}'::jsonb end
      || case when a.budget_permission >= 'view' then jsonb_build_object('cap_cents',wedding.cap_cents) else '{}'::jsonb end
      || case when a.budget_permission >= 'view' and a.see_menu then jsonb_build_object(
        'menu_expense_id',case when exists (
          select from public.expenses e where e.wedding_id=w and e.id=wedding.menu_expense_id and e.is_active
            and not private.has_inactive_parent(w,'expenses',e.id)
        ) then wedding.menu_expense_id end
      ) else '{}'::jsonb end
      || case when a.see_moodboard then jsonb_build_object(
        'pinterest_board_url', wedding.pinterest_board_url, 'board_version', wedding.version
      ) else '{}'::jsonb end
      || case when a.checklist_permission >= 'view' or a.see_schedule or a.see_itinerary then jsonb_build_object(
        'wedding_date', wedding.wedding_date
      ) else '{}'::jsonb end
      || case when a.checklist_permission >= 'view' or a.see_schedule or a.see_itinerary or a.see_archive
          or a.budget_permission >= 'view' then jsonb_build_object(
        'time_zone', wedding.time_zone
      ) else '{}'::jsonb end,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'display_name', m.display_name) order by m.display_name, m.user_id)
      from public.wedding_members m
      where m.wedding_id = a.wedding_id and (
        a.guest_permission >= 'edit' or a.checklist_permission >= 'edit' or a.budget_permission >= 'edit'
        or (a.guest_permission >= 'view' and exists (
          select from public.guests g
          join public.invitations i on i.wedding_id = g.wedding_id and i.id = g.invitation_id
          where g.wedding_id = a.wedding_id and g.invited_by = m.user_id and g.is_active and i.is_active
        ))
        or (a.checklist_permission >= 'view' and exists (
          select from public.tasks t where t.wedding_id = a.wedding_id and t.assignee_id = m.user_id and t.is_active
        ))
        or (a.budget_permission >= 'view' and (
          exists(select from public.payments p where p.wedding_id=a.wedding_id and p.is_active
            and m.user_id in (p.payer_id,p.entered_by) and not private.has_inactive_parent(a.wedding_id,'payments',p.id))
          or exists(select from public.contract_amendments x where x.wedding_id=a.wedding_id
            and x.entered_by=m.user_id and not private.has_inactive_parent(a.wedding_id,'contract_amendments',x.id))
        ))
      )
    ), '[]'::jsonb)
  ) || case when a.see_archive then jsonb_build_object('archive_entries',private.scoped_archive_entries(a.wedding_id))
    else '{}'::jsonb end
  || case when a.budget_permission >= 'view' then private.scoped_budget_records(a.wedding_id,a.see_vendors,a.see_menu)
    else '{}'::jsonb end
  || case when a.see_vendors then private.scoped_vendor_records(a.wedding_id,a.budget_permission >= 'view')
    || jsonb_build_object('archive_files_pending',private.has_archive_files(a.wedding_id)) else '{}'::jsonb end
  || case when a.guest_permission >= 'view' then jsonb_build_object(
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'household_name', i.household_name, 'contact_email', i.contact_email,
        'phone', i.phone, 'mailing_address', i.mailing_address, 'notes', i.notes,
        'save_the_date_sent_on', i.save_the_date_sent_on, 'invitation_sent_on', i.invitation_sent_on,
        'version', i.version
      ) order by i.household_name, i.id)
      from public.invitations i where i.wedding_id = a.wedding_id and i.is_active
    ), '[]'::jsonb),
    'guests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'invitation_id', g.invitation_id, 'name', g.name,
        'is_companion', g.is_companion, 'rsvp', g.rsvp, 'tag', g.tag,
        'gift_received', g.gift_received, 'dietary_flags', g.dietary_flags,
        'dietary_notes', g.dietary_notes, 'caterer_confirmation', g.caterer_confirmation,
        'invited_by', g.invited_by, 'version', g.version
      ) || case when a.see_seating then jsonb_build_object('meal_table',coalesce((
        select u.label from public.seating_placements p join public.seating_units u on u.wedding_id=p.wedding_id and u.id=p.unit_id
        where p.wedding_id=g.wedding_id and p.guest_id=g.id and p.event='reception' and u.is_active
      ),'')) else '{}'::jsonb end order by g.name, g.id)
      from public.guests g
      join public.invitations i on i.wedding_id = g.wedding_id and i.id = g.invitation_id
      where g.wedding_id = a.wedding_id and g.is_active and i.is_active
    ), '[]'::jsonb)
  ) else '{}'::jsonb end
  || case when a.checklist_permission >= 'view' then jsonb_build_object('tasks',coalesce((
    select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'planning_window',t.planning_window,
      'due_date',t.due_date,'assignee_id',t.assignee_id,'completed',t.completed,'notes',t.notes,'version',t.version)
      order by t.title,t.id) from public.tasks t where t.wedding_id=a.wedding_id and t.is_active
  ),'[]'::jsonb)) else '{}'::jsonb end
  || case when a.see_schedule then jsonb_build_object('events',coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'kind',e.kind,'event_date',e.event_date,
      'start_time',e.start_time,'location',e.location,'notes',e.notes,'completed',e.completed,'version',e.version)
      || case when a.see_vendors then jsonb_build_object('vendor_id',e.vendor_id) else '{}'::jsonb end
      order by e.event_date,e.start_time,e.id)
    from public.events e left join public.vendors v on v.wedding_id=e.wedding_id and v.id=e.vendor_id
    where e.wedding_id=a.wedding_id and e.is_active and (e.vendor_id is null or v.is_active)
  ),'[]'::jsonb)) else '{}'::jsonb end
  || case when a.see_itinerary then jsonb_build_object('itinerary_items',coalesce((
    select jsonb_agg(jsonb_build_object('id',i.id,'title',i.title,'track',i.track,'start_time',i.start_time,
      'end_time',i.end_time,'day_offset',i.day_offset,'location',i.location,'notes',i.notes,'version',i.version)
      || case when a.see_vendors and v.is_active then jsonb_build_object('vendor_id',i.vendor_id) else '{}'::jsonb end
      order by i.day_offset,i.start_time,i.id)
    from public.itinerary_items i left join public.vendors v on v.wedding_id=i.wedding_id and v.id=i.vendor_id
    where i.wedding_id=a.wedding_id and i.is_active
  ),'[]'::jsonb)) else '{}'::jsonb end
  || case when a.see_seating then jsonb_build_object(
    'seating_units',coalesce((
      select jsonb_agg(jsonb_build_object('id',u.id,'event',u.event,'label',u.label,'shape',u.shape,
        'capacity',u.capacity,'position',u.position,'reserved',u.reserved,'version',u.version) order by u.event,u.position)
      from public.seating_units u where u.wedding_id=a.wedding_id and u.is_active
    ),'[]'::jsonb),
    'seating_placements',coalesce((
      select jsonb_agg(jsonb_build_object('event',p.event,'unit_id',p.unit_id,'seat',p.seat)
        || case when a.guest_permission >= 'view' then jsonb_build_object('guest_id',p.guest_id) else '{}'::jsonb end
        order by p.unit_id,p.seat)
      from public.seating_placements p join public.seating_units u on u.wedding_id=p.wedding_id and u.id=p.unit_id
      where p.wedding_id=a.wedding_id and u.is_active
    ),'[]'::jsonb),
    'seating_revisions',coalesce((
      select jsonb_object_agg(event,revision) from (
        select c.event,max(c.revision) as revision from public.seating_changes c
        where c.wedding_id=a.wedding_id group by c.event
      ) revisions
    ),'{}'::jsonb)
  ) else '{}'::jsonb end
  || case when a.see_menu then jsonb_build_object(
    'archive_files_pending',private.has_archive_files(a.wedding_id),
    'menu_courses',coalesce((
      select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'sort_order',c.sort_order,
        'choices_offered',c.choices_offered,'version',c.version) order by c.sort_order,c.name,c.id)
      from public.menu_courses c where c.wedding_id=a.wedding_id and c.is_active
    ),'[]'::jsonb),
    'menu_options',coalesce((
      select jsonb_agg(jsonb_build_object('id',o.id,'course_id',o.course_id,'name',o.name,'selected',o.selected,
        'rating',o.rating,'pricing_basis',o.pricing_basis,'unit_cents',o.unit_cents,'quantity',o.quantity,
        'unit',o.unit,'notes',o.notes,'photo_path',o.photo_path,'version',o.version)
        || case when a.see_vendors then jsonb_build_object('vendor_id',o.vendor_id) else '{}'::jsonb end
        order by o.name,o.id)
      from public.menu_options o join public.menu_courses c on c.wedding_id=o.wedding_id and c.id=o.course_id
      left join public.vendors v on v.wedding_id=o.wedding_id and v.id=o.vendor_id
      where o.wedding_id=a.wedding_id and o.is_active and c.is_active and (o.vendor_id is null or v.is_active)
    ),'[]'::jsonb),
    'guest_meals',case when a.guest_permission >= 'view' then coalesce((
      select jsonb_agg(jsonb_build_object('id',m.id,'course_id',m.course_id,'guest_id',m.guest_id,'version',m.version,
        'option_id',case when o.is_active and (o.vendor_id is null or v.is_active) then m.option_id end)
        order by m.course_id,m.guest_id)
      from public.guest_meals m
      join public.guests g on g.wedding_id=m.wedding_id and g.id=m.guest_id
      join public.invitations i on i.wedding_id=g.wedding_id and i.id=g.invitation_id
      join public.menu_courses c on c.wedding_id=m.wedding_id and c.id=m.course_id
      left join public.menu_options o on o.wedding_id=m.wedding_id and o.id=m.option_id
      left join public.vendors v on v.wedding_id=o.wedding_id and v.id=o.vendor_id
      where m.wedding_id=a.wedding_id and not m.deleted and g.is_active and i.is_active and c.is_active
    ),'[]'::jsonb) else '[]'::jsonb end
  ) else '{}'::jsonb end
  from access a join public.weddings wedding on wedding.id = a.wedding_id;
$$;

create function public.shared_planner_snapshot(w uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.shared_planner_snapshot(w);
$$;

revoke all on function private.shared_planner_snapshot(uuid), public.shared_planner_snapshot(uuid)
  from public, anon, authenticated;
grant execute on function private.shared_planner_snapshot(uuid), public.shared_planner_snapshot(uuid)
  to authenticated;

alter table private.planner_invitations add column feature_grants jsonb;

-- A feature is selectable once its backing operations enforce the level.
create function private.supports_feature_permission(feature private.wedding_feature, permission private.feature_permission)
returns boolean language sql immutable set search_path = '' as $$
  select case feature
    when 'guests' then permission > 'none'
    when 'moodboard' then permission > 'none'
    when 'planning' then permission > 'none'
    when 'schedule' then permission > 'none'
    when 'itinerary' then permission > 'none'
    when 'archive' then permission > 'none'
    when 'seating' then permission > 'none'
    when 'menu' then permission > 'none'
    when 'budget' then permission > 'none'
    when 'vendors' then permission > 'none'
    else false end;
$$;
revoke all on function private.supports_feature_permission(private.wedding_feature,private.feature_permission)
  from public,anon,authenticated;

-- Existing links have no recorded grant selection. Founder links and accepted
-- invitations keep their original meaning.
update private.planner_invitations
set revoked_at = now()
where target_wedding is not null and accepted_by is null and revoked_at is null;

create function private.issue_scoped_planner_invite(w uuid, recipient text, grants jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  address text := lower(trim(recipient));
  invitation private.planner_invitations;
  issued_id uuid;
begin
  if actor is null or private.verified_planner_email() is null then
    raise exception 'Confirm your email before inviting anyone';
  end if;
  if w is null or not private.is_member(w) then
    raise exception 'Wedding owner access required' using errcode = '42501';
  end if;
  if jsonb_typeof(grants) is distinct from 'object' then
    raise exception 'Choose feature permissions for this invitation';
  end if;
  if exists (
    select from jsonb_each_text(grants) as g(feature, permission)
    where not exists (
      select from unnest(enum_range(null::private.wedding_feature)) as f(feature)
      cross join unnest(enum_range(null::private.feature_permission)) as p(permission)
      where f.feature::text = g.feature and p.permission::text = g.permission
        and private.supports_feature_permission(f.feature,p.permission)
    )
  ) then
    raise exception 'Invalid feature permissions';
  end if;
  if address is null or length(address)>254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(w::text||':'||address,0));
  select * into invitation from private.planner_invitations
  where target_wedding = w and email = address and accepted_by is null
    and revoked_at is null and expires_at > clock_timestamp() for update;

  if exists (
    select from auth.users u join public.wedding_members m on m.user_id = u.id
    where m.wedding_id = w and lower(u.email) = address and u.email_confirmed_at is not null
  ) then
    raise exception 'That person already belongs to this wedding';
  end if;

  if invitation.id is not null then
    if invitation.feature_grants = grants then return invitation.id; end if;
    update private.planner_invitations set revoked_at = now() where id = invitation.id;
  end if;

  insert into private.planner_invitations(email,target_wedding,issued_by,feature_grants)
  values (address,w,actor,grants) returning id into issued_id;
  return issued_id;
end $$;

create or replace function private.planner_access(link_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with caller as materialized (select auth.uid() uid, private.verified_planner_email() email),
  member_weddings as materialized (
    select w.id, w.name, m.is_owner, (m.is_owner or exists (
      select from private.wedding_feature_grants g
      where g.wedding_id = m.wedding_id and g.user_id = m.user_id and g.permission = 'manage'
    )) as can_manage_features
    from public.weddings w join public.wedding_members m on m.wedding_id = w.id
    where m.user_id = (select uid from caller)
  ), operator as materialized (
    select exists(select from private.beta_operators where user_id = (select uid from caller)) as allowed
  ), active as materialized (
    select i.*, w.name wedding_name,
           case when i.target_wedding is null then (select allowed from operator)
                else i.target_wedding in (select id from member_weddings where is_owner) end as can_manage
    from private.planner_invitations i left join public.weddings w on w.id = i.target_wedding
    where i.revoked_at is null and i.accepted_by is null and i.expires_at > now()
  )
  select jsonb_build_object(
    'operator', email is not null and (select allowed from operator),
    'feature_permissions_ready', true,
    'available_feature_permissions', (
      select jsonb_object_agg(feature, levels) from (
        select feature, jsonb_agg(permission order by permission) as levels
        from unnest(enum_range(null::private.wedding_feature)) as f(feature)
        cross join unnest(enum_range(null::private.feature_permission)) as p(permission)
        where private.supports_feature_permission(feature,permission)
        group by feature
      ) supported
    ),
    'weddings', coalesce((select jsonb_agg(m order by name,id) from member_weddings m), '[]'),
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'wedding',a.wedding_name,
      'feature_grants',a.feature_grants) order by a.expires_at) from active a where a.email = caller.email), '[]'),
    'outgoing', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'email',a.email,'target',a.target_wedding,
      'wedding',a.wedding_name,'expires_at',a.expires_at,'feature_grants',a.feature_grants) order by a.expires_at)
      from active a where a.can_manage), '[]'),
    'accepted_wedding', (select accepted_wedding from private.planner_invitations
      where id = link_id and accepted_by = uid and accepted_wedding in (select id from member_weddings))
  ) from caller where uid is not null;
$$;

create function public.issue_scoped_planner_invite(w uuid, recipient text, grants jsonb) returns uuid
language sql security invoker set search_path = '' as $$
  select private.issue_scoped_planner_invite(w,recipient,grants);
$$;

revoke all on function private.issue_scoped_planner_invite(uuid,text,jsonb),
  public.issue_scoped_planner_invite(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function private.issue_scoped_planner_invite(uuid,text,jsonb),
  public.issue_scoped_planner_invite(uuid,text,jsonb) to authenticated;

-- Keep the existing founder flow and retire the old collaborator signature.
alter function private.issue_planner_invite(uuid,text) rename to issue_legacy_planner_invite;
revoke all on function private.issue_legacy_planner_invite(uuid,text) from public,anon,authenticated;
create function private.issue_planner_invite(w uuid, recipient text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if w is not null then raise exception 'Choose feature permissions for this invitation'; end if;
  return private.issue_legacy_planner_invite(null, recipient);
end $$;

create function private.feature_management(w uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with actor as (
    select is_owner from public.wedding_members where wedding_id = w and user_id = auth.uid()
  ), manageable as materialized (
    select f.feature, actor.is_owner
    from actor cross join unnest(enum_range(null::private.wedding_feature)) as f(feature)
    where private.supports_feature_permission(f.feature,'view')
      and private.feature_permission_for(w,f.feature) = 'manage'
  ), recipients as (
    select member.user_id, member.display_name,
           jsonb_object_agg(f.feature,coalesce(g.permission,'none')) as grants
    from public.wedding_members member
    cross join manageable f
    left join private.wedding_feature_grants g
      on g.wedding_id = member.wedding_id and g.user_id = member.user_id and g.feature = f.feature
    where member.wedding_id = w and not member.is_owner
      and (f.is_owner or g.permission is distinct from 'manage')
    group by member.user_id, member.display_name
  )
  select jsonb_build_object(
    'owner',(select is_owner from actor),
    'members',coalesce((select jsonb_agg(r order by display_name,user_id) from recipients r),'[]')
  )
  where exists(select from manageable);
$$;

create function public.feature_management(w uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.feature_management(w);
$$;

create function private.update_feature_grant(w uuid, recipient uuid, feature text, level text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  selected private.wedding_feature := feature::private.wedding_feature;
  permission private.feature_permission := level::private.feature_permission;
begin
  if permission <> 'none' and not private.supports_feature_permission(selected,permission) then
    raise exception 'Feature permission unavailable' using errcode = '42501';
  end if;
  perform private.set_feature_permission(w,recipient,selected,permission);
end $$;

create function public.update_feature_grant(w uuid, recipient uuid, feature text, level text) returns void
language sql security invoker set search_path = '' as $$
  select private.update_feature_grant(w,recipient,feature,level);
$$;

create function private.save_shared_board(w uuid, expected integer, board_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  current_url text;
  current_version integer;
  required private.feature_permission;
begin
  if board_url is null then raise exception 'Provide a board URL or an empty string'; end if;
  required := case when board_url = '' then 'delete' else 'edit' end;
  if private.feature_permission_for(w,'moodboard') < required then
    raise exception 'Mood board access required' using errcode = '42501';
  end if;
  select pinterest_board_url,version into current_url,current_version from public.weddings where id = w for update;
  if private.feature_permission_for(w,'moodboard') < required then
    raise exception 'Mood board access required' using errcode = '42501';
  end if;
  if current_url = board_url then return; end if;
  if current_version is distinct from expected then raise exception 'The board changed. Refresh and try again.'; end if;
  update public.weddings set pinterest_board_url = board_url where id = w;
end $$;

create function public.save_shared_board(w uuid, expected integer, board_url text) returns void
language sql security invoker set search_path = '' as $$
  select private.save_shared_board(w,expected,board_url);
$$;

revoke all on function private.feature_management(uuid), public.feature_management(uuid),
  private.update_feature_grant(uuid,uuid,text,text), public.update_feature_grant(uuid,uuid,text,text),
  private.save_shared_board(uuid,integer,text), public.save_shared_board(uuid,integer,text)
  from public,anon,authenticated;
grant execute on function private.feature_management(uuid), public.feature_management(uuid),
  private.update_feature_grant(uuid,uuid,text,text), public.update_feature_grant(uuid,uuid,text,text),
  private.save_shared_board(uuid,integer,text), public.save_shared_board(uuid,integer,text)
  to authenticated;

-- Guest writes and permission changes take the same wedding lock as seating
-- and Archive changes. Check permissions again after waiting for the lock.
create function private.lock_wedding_feature(w uuid, feature private.wedding_feature, minimum private.feature_permission) returns void
language plpgsql set search_path = '' as $$
begin
  if private.feature_permission_for(w,feature) < minimum then
    raise exception 'Feature access required' using errcode = '42501';
  end if;
  perform 1 from public.weddings where id = w for update;
  if private.feature_permission_for(w,feature) < minimum then
    raise exception 'Feature access required' using errcode = '42501';
  end if;
end $$;

-- The trigger retains the actor and before/after rows for scoped guest edits.
create or replace function private.audit_record() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w uuid := new.wedding_id;
begin
  if not private.is_member(w) and not (
    private.feature_permission_for(w,private.scoped_record_feature(tg_table_name)) >= 'edit'
  ) then raise exception 'Wedding membership required' using errcode = '42501'; end if;
  insert into public.record_history(wedding_id,table_name,record_id,previous,current_record,entered_by)
  values(w,tg_table_name,new.id,to_jsonb(old),to_jsonb(new),auth.uid());
  return new;
end $$;

create function private.save_guest_record(w uuid, kind text, record_id uuid, expected integer, changes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  saved_household public.invitations;
  saved_guest public.guests;
  next_guest public.guests;
  guest_exists boolean;
  current_rsvp text;
begin
  perform private.lock_wedding_feature(w,'guests','edit');
  if jsonb_typeof(changes) is distinct from 'object' or record_id is null then
    raise exception 'Invalid guest list change';
  end if;

  if kind = 'invitations' then
    if changes - array['household_name','contact_email','phone','mailing_address',
      'save_the_date_sent_on','invitation_sent_on','notes'] <> '{}'::jsonb then
      raise exception 'Invalid household fields';
    end if;
    select * into saved_household from public.invitations where wedding_id = w and id = record_id and is_active;
    if not found then raise exception 'Household unavailable' using errcode = '42501'; end if;
    if not exists(select from jsonb_each(changes) where to_jsonb(saved_household)->key is distinct from value) then return; end if;
    if saved_household.version is distinct from expected then raise exception 'The household changed. Refresh and review.'; end if;
    saved_household := jsonb_populate_record(saved_household,changes);
    update public.invitations set household_name = saved_household.household_name,
      contact_email = saved_household.contact_email, phone = saved_household.phone,
      mailing_address = saved_household.mailing_address, save_the_date_sent_on = saved_household.save_the_date_sent_on,
      invitation_sent_on = saved_household.invitation_sent_on, notes = saved_household.notes
    where id = record_id and wedding_id = w;
    return;
  end if;

  if kind is distinct from 'guests' or changes - array['invitation_id','name','is_companion',
    'rsvp','tag','gift_received','dietary_flags','dietary_notes','caterer_confirmation','invited_by'] <> '{}'::jsonb then
    raise exception 'Invalid guest fields';
  end if;
  select g.* into saved_guest from public.guests g
  join public.invitations i on i.wedding_id = g.wedding_id and i.id = g.invitation_id
  where g.wedding_id = w and g.id = record_id and g.is_active and i.is_active;
  guest_exists := found;
  if guest_exists then
    if not exists(select from jsonb_each(changes) where to_jsonb(saved_guest)->key is distinct from value) then return; end if;
    if saved_guest.version is distinct from expected then raise exception 'The guest changed. Refresh and review.'; end if;
  elsif expected is not null or exists(select from public.guests where id = record_id) then
    raise exception 'Guest unavailable' using errcode = '42501';
  else
    saved_guest := jsonb_populate_record(null::public.guests,
      '{"rsvp":"pending","is_companion":false,"tag":"","gift_received":false,"dietary_flags":[],"dietary_notes":"","caterer_confirmation":""}');
  end if;

  next_guest := jsonb_populate_record(saved_guest,changes);
  if not exists(select from public.invitations where wedding_id = w and id = next_guest.invitation_id and is_active) then
    raise exception 'Household unavailable' using errcode = '42501';
  end if;
  if guest_exists then
    current_rsvp := saved_guest.rsvp;
    if (current_rsvp = 'yes') is distinct from (next_guest.rsvp = 'yes')
       and private.feature_permission_for(w,'menu') < 'edit'
       and exists(select from public.guest_meals where wedding_id = w and guest_id = record_id and not deleted) then
      raise exception 'This change requires additional feature access' using errcode = '42501';
    end if;
    if next_guest.rsvp = 'no' and private.feature_permission_for(w,'seating') < 'edit'
       and exists(select from public.seating_placements where wedding_id = w and guest_id = record_id) then
      raise exception 'This change requires additional feature access' using errcode = '42501';
    end if;
    update public.guests set invitation_id = next_guest.invitation_id, name = next_guest.name,
      is_companion = next_guest.is_companion, rsvp = next_guest.rsvp, tag = next_guest.tag, gift_received = next_guest.gift_received,
      dietary_flags = next_guest.dietary_flags, dietary_notes = next_guest.dietary_notes,
      caterer_confirmation = next_guest.caterer_confirmation, invited_by = next_guest.invited_by
    where id = record_id and wedding_id = w;
  else
    insert into public.guests(id,wedding_id,invitation_id,name,is_companion,rsvp,tag,gift_received,
      dietary_flags,dietary_notes,caterer_confirmation,invited_by)
    values(record_id,w,next_guest.invitation_id,next_guest.name,next_guest.is_companion,next_guest.rsvp,
      next_guest.tag,next_guest.gift_received,next_guest.dietary_flags,next_guest.dietary_notes,
      next_guest.caterer_confirmation,next_guest.invited_by);
  end if;
end $$;

create function public.save_guest_record(w uuid, kind text, record_id uuid, expected integer, changes jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.save_guest_record(w,kind,record_id,expected,changes);
$$;

create function private.create_shared_household(i jsonb, g jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare w uuid := (i->>'wedding_id')::uuid;
begin
  perform private.lock_wedding_feature(w,'guests','edit');
  if exists(select from public.invitations where id = (i->>'id')::uuid and (wedding_id <> w or not is_active)) then
    raise exception 'Household unavailable' using errcode = '42501';
  end if;
  if jsonb_typeof(g) = 'array' and exists (
    select from jsonb_array_elements(g) person
    join public.guests prior on prior.id = (person->>'id')::uuid
    where prior.wedding_id <> w or not prior.is_active
  ) then raise exception 'Guest unavailable' using errcode = '42501'; end if;
  return public.create_household(i,g);
end $$;

create function public.create_shared_household(i jsonb, g jsonb) returns uuid
language sql security invoker set search_path = '' as $$
  select private.create_shared_household(i,g);
$$;

revoke all on function private.lock_wedding_feature(uuid,private.wedding_feature,private.feature_permission),
  private.save_guest_record(uuid,text,uuid,integer,jsonb), public.save_guest_record(uuid,text,uuid,integer,jsonb),
  private.create_shared_household(jsonb,jsonb), public.create_shared_household(jsonb,jsonb) from public,anon,authenticated;
grant execute on function private.save_guest_record(uuid,text,uuid,integer,jsonb),
  public.save_guest_record(uuid,text,uuid,integer,jsonb), private.create_shared_household(jsonb,jsonb),
  public.create_shared_household(jsonb,jsonb) to authenticated;

-- Restrict record types and editable columns before using typed dynamic SQL.
-- Database defaults, foreign keys, version triggers and audit triggers still apply.
create function private.save_planning_record(w uuid, kind text, record_id uuid, expected integer, changes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  allowed text[];
  fields text;
  prior jsonb;
  proposed jsonb;
begin
  allowed := case kind
    when 'tasks' then array['title','planning_window','due_date','assignee_id','completed','notes']
    when 'events' then array['title','kind','event_date','start_time','location','notes','completed','vendor_id']
    when 'itinerary_items' then array['title','track','start_time','end_time','day_offset','location','notes','vendor_id']
    when 'menu_courses' then array['name','sort_order','choices_offered']
    when 'menu_options' then array['course_id','name','selected','rating','vendor_id','pricing_basis','unit_cents','quantity','unit','notes','photo_path']
    when 'guest_meals' then array['guest_id','course_id','option_id']
    when 'categories' then array['name']
    when 'expenses' then array['category_id','vendor_id','title','target_cents','agreed_cents','notes',
      'preferred_quote_id','booked_quote_id','amendment_reason']
    when 'installments' then array['expense_id','label','amount_cents','due_date']
    when 'payments' then array['expense_id','installment_id','kind','amount_cents','paid_on','payer_id','notes']
    when 'vendors' then array['name','contact_name','email','phone','website','notes','next_step','vendor_kind','rating']
    when 'quotes' then array['vendor_id','expense_id','package_name','pricing_basis','unit_cents','headcount','details','rating','notes']
    when 'vendor_photos' then array['vendor_id','storage_path','caption']
    when 'comparison_criteria' then array['list_id','label','section','position','must_have']
    when 'comparison_options' then array['list_id','vendor_id','quote_id','selected']
    when 'comparison_answers' then array['list_id','criterion_id','option_id','offer','fit','notes']
  end;
  if allowed is null or record_id is null or jsonb_typeof(changes) is distinct from 'object'
     or changes = '{}'::jsonb or changes - allowed <> '{}'::jsonb then
    raise exception 'Invalid planning record fields';
  end if;

  perform private.lock_wedding_feature(w,private.scoped_record_feature(kind),'edit');
  if kind = 'guest_meals' and private.feature_permission_for(w,'guests') < 'view' then
    raise exception 'Guest list access required for individual meal choices' using errcode = '42501';
  end if;
  if changes ? 'vendor_id' and (
    private.feature_permission_for(w,'vendors') < 'view'
    or (changes->>'vendor_id' is not null and not exists (
      select from public.vendors where wedding_id=w and id=(changes->>'vendor_id')::uuid and is_active
    ))
  ) then raise exception 'Related vendor is unavailable' using errcode = '42501'; end if;

  execute format('select to_jsonb(r) from public.%I r where id=$1 and wedding_id=$2 and %s',
    kind,case when kind='guest_meals' then 'not deleted'
      when kind in ('comparison_options','comparison_answers') then 'true' else 'is_active' end)
    into prior using record_id,w;
  if prior is not null and private.has_inactive_parent(w,kind,record_id) then
    raise exception 'Record unavailable' using errcode = '42501';
  end if;
  if kind='quotes' and (prior is null or changes ? 'expense_id') then
    if private.feature_permission_for(w,'budget') < 'view' or not exists (
      select from public.expenses e where e.wedding_id=w and e.id=(changes->>'expense_id')::uuid and e.is_active
        and not private.has_inactive_parent(w,'expenses',e.id)
    ) then raise exception 'Expense unavailable for this quote' using errcode='42501'; end if;
  end if;
  if kind='quotes' and prior is not null and private.feature_permission_for(w,'budget') < 'view'
    and exists(select from public.expenses e where e.wedding_id=w and e.booked_quote_id=record_id and e.is_active) then
    raise exception 'Package change unavailable' using errcode='42501';
  end if;
  if kind='vendor_photos' and changes ? 'storage_path' and (
    not exists(select from storage.objects where bucket_id='vendor-photos' and name=changes->>'storage_path')
    or exists(select from private.archive_files where bucket='vendor-photos' and path=changes->>'storage_path')
  ) then raise exception 'Vendor photo unavailable' using errcode='42501'; end if;
  if kind in ('comparison_criteria','comparison_options','comparison_answers') and changes ? 'list_id'
    and not exists(select from public.comparison_lists where wedding_id=w and id=(changes->>'list_id')::uuid and is_active)
  then raise exception 'Comparison unavailable' using errcode='42501'; end if;
  if kind='comparison_options' and changes->>'quote_id' is not null and (
    not exists(select from public.quotes where wedding_id=w and id=(changes->>'quote_id')::uuid and is_active)
    or private.has_inactive_parent(w,'quotes',(changes->>'quote_id')::uuid)
  ) then raise exception 'Related package unavailable' using errcode='42501'; end if;
  if kind='comparison_answers' and (
    (changes ? 'criterion_id' and not exists (
      select from public.comparison_criteria where wedding_id=w and id=(changes->>'criterion_id')::uuid and is_active
    )) or (changes ? 'option_id' and (
      not exists(select from public.comparison_options where wedding_id=w and id=(changes->>'option_id')::uuid)
      or private.has_inactive_parent(w,'comparison_options',(changes->>'option_id')::uuid)
    ))
  ) then raise exception 'Comparison row or column unavailable' using errcode='42501'; end if;
  if prior is not null and exists (
    select from jsonb_each(changes) c where c.value is distinct from prior->c.key and
      ((kind='vendor_photos' and c.key in ('vendor_id','storage_path'))
      or (kind='comparison_criteria' and c.key='list_id')
      or (kind='comparison_options' and c.key in ('list_id','vendor_id','quote_id'))
      or (kind='comparison_answers' and c.key in ('list_id','criterion_id','option_id')))
  ) then raise exception 'Record links cannot change' using errcode='42501'; end if;
  if kind = 'expenses' then
    if changes ? 'agreed_cents' and changes->'agreed_cents'='null'::jsonb and prior->>'agreed_cents' is not null
      and (prior->>'preferred_quote_id' is not null or prior->>'booked_quote_id' is not null) then
      changes := changes || '{"preferred_quote_id":null,"booked_quote_id":null}'::jsonb;
    end if;
    if changes ?| array['preferred_quote_id','booked_quote_id'] and (
      private.feature_permission_for(w,'vendors') < 'edit' or exists (
        select from jsonb_each_text(changes) c(key,value)
        where c.key in ('preferred_quote_id','booked_quote_id') and c.value is not null and (
          not exists(select from public.quotes q where q.wedding_id=w and q.id=c.value::uuid and q.is_active)
          or private.has_inactive_parent(w,'quotes',c.value::uuid)
        )
      )
    ) then raise exception 'Related quote unavailable' using errcode = '42501'; end if;
    if changes ? 'category_id' and not exists (
      select from public.categories where wedding_id=w and id=(changes->>'category_id')::uuid and is_active
    ) then raise exception 'Category unavailable' using errcode = '42501'; end if;
  end if;
  if kind in ('installments','payments') then
    if changes ? 'expense_id' and (
      not exists(select from public.expenses where wedding_id=w and id=(changes->>'expense_id')::uuid and is_active)
      or private.has_inactive_parent(w,'expenses',(changes->>'expense_id')::uuid)
    ) then raise exception 'Expense unavailable' using errcode = '42501'; end if;
    if changes->>'installment_id' is not null and not exists (
      select from public.installments where wedding_id=w and id=(changes->>'installment_id')::uuid and is_active
    ) then raise exception 'Installment unavailable' using errcode = '42501'; end if;
  end if;
  if kind in ('menu_options','guest_meals') and changes ? 'course_id' and not exists (
    select from public.menu_courses where wedding_id=w and id=(changes->>'course_id')::uuid and is_active
  ) then raise exception 'Course unavailable' using errcode = '42501'; end if;
  if kind = 'guest_meals' then
    if changes ? 'guest_id' and not exists (
      select from public.guests g join public.invitations i on i.wedding_id=g.wedding_id and i.id=g.invitation_id
      where g.wedding_id=w and g.id=(changes->>'guest_id')::uuid and g.is_active and i.is_active and g.rsvp='yes'
    ) then raise exception 'Guest unavailable for this meal' using errcode = '42501'; end if;
    if changes->>'option_id' is not null and (
      not exists(select from public.menu_options where wedding_id=w and id=(changes->>'option_id')::uuid and is_active)
      or private.has_inactive_parent(w,'menu_options',(changes->>'option_id')::uuid)
    ) then raise exception 'Dish unavailable for this meal' using errcode = '42501'; end if;
  end if;
  if kind = 'menu_options' and changes->>'photo_path' is not null and not exists (
    select from storage.objects where bucket_id='menu-photos' and name=changes->>'photo_path'
  ) then raise exception 'Dish photo unavailable' using errcode = '42501'; end if;
  select string_agg(format('%I',key),',' order by key) into fields from jsonb_object_keys(changes) as keys(key);
  if prior is not null then
    execute format('select to_jsonb(r) from jsonb_populate_record(null::public.%I,$1) r',kind)
      into proposed using prior || changes;
    if kind='expenses' and changes ? 'amendment_reason' then
      proposed := jsonb_set(proposed,'{amendment_reason}','""');
    end if;
    if prior = proposed then return; end if;
    if (prior->>'version')::integer is distinct from expected then
      raise exception 'The record changed. Refresh and review.';
    end if;
    execute format('update public.%1$I set (%2$s)=(select %2$s from jsonb_populate_record(null::public.%1$I,$1)) where id=$2 and wedding_id=$3',kind,fields)
      using changes,record_id,w;
  elsif expected is null and kind not in ('expenses','payments') then
    execute format('insert into public.%1$I(id,wedding_id,%2$s) select $2,$3,%2$s from jsonb_populate_record(null::public.%1$I,$1)',kind,fields)
      using changes,record_id,w;
  else
    raise exception 'Record unavailable' using errcode = '42501';
  end if;
end $$;

create function public.save_planning_record(w uuid, kind text, record_id uuid, expected integer, changes jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.save_planning_record(w,kind,record_id,expected,changes);
$$;

create function private.seed_shared_checklist(w uuid, records jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_wedding_feature(w,'planning','edit');
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records) not between 1 and 50
     or exists(select from jsonb_array_elements(records) r where coalesce(length(r->>'starter_key'),0) not between 1 and 100) then
    raise exception 'Invalid checklist starter tasks';
  end if;
  insert into public.tasks(wedding_id,starter_key,planning_window,title)
    select w,r.starter_key,r.planning_window,r.title
    from jsonb_to_recordset(records) r(starter_key text,planning_window text,title text)
    on conflict(wedding_id,starter_key) do nothing;
end $$;

create function public.seed_shared_checklist(w uuid, records jsonb) returns void
language sql security invoker set search_path = '' as $$
  select private.seed_shared_checklist(w,records);
$$;

revoke all on function private.save_planning_record(uuid,text,uuid,integer,jsonb),
  public.save_planning_record(uuid,text,uuid,integer,jsonb), private.seed_shared_checklist(uuid,jsonb),
  public.seed_shared_checklist(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.save_planning_record(uuid,text,uuid,integer,jsonb),
  public.save_planning_record(uuid,text,uuid,integer,jsonb), private.seed_shared_checklist(uuid,jsonb),
  public.seed_shared_checklist(uuid,jsonb) to authenticated;

create function private.create_scoped_comparison(w uuid, list uuid, title text, starters jsonb,
  vendor uuid, quote uuid) returns uuid
language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_wedding_feature(w,'vendors','edit');
  if vendor is not null and not exists(select from public.vendors where id=vendor and wedding_id=w and is_active)
     or quote is not null and (
       not exists(select from public.quotes where id=quote and wedding_id=w and vendor_id=vendor and is_active)
       or private.has_inactive_parent(w,'quotes',quote)
     ) then raise exception 'Vendor or package unavailable' using errcode='42501'; end if;
  if jsonb_typeof(starters) is distinct from 'array' or jsonb_array_length(starters)>100 then
    raise exception 'Invalid starter criteria';
  end if;
  insert into public.comparison_lists(id,wedding_id,name) values(list,w,trim(title)) on conflict(id) do nothing;
  if not found then
    if not exists(select from public.comparison_lists where id=list and wedding_id=w and name=trim(title) and is_active)
    then raise exception 'Comparison already exists. Refresh and review.'; end if;
    return list;
  end if;
  insert into public.comparison_criteria(wedding_id,list_id,label,section,position)
    select w,list,item->>'label',coalesce(item->>'section',''),ordinality*10
    from jsonb_array_elements(starters) with ordinality as rows(item,ordinality);
  if vendor is not null then
    insert into public.comparison_options(wedding_id,list_id,vendor_id,quote_id) values(w,list,vendor,quote);
  end if;
  return list;
end $$;
create or replace function public.create_comparison(w uuid, list uuid, title text, starters jsonb,
  vendor uuid default null, quote uuid default null) returns uuid
language sql security invoker set search_path='' as $$
  select private.create_scoped_comparison(w,list,title,starters,vendor,quote);
$$;
revoke all on function private.create_scoped_comparison(uuid,uuid,text,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function private.create_scoped_comparison(uuid,uuid,text,jsonb,uuid,uuid) to authenticated;

create function private.record_shared_payment(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  w uuid := (p->>'wedding_id')::uuid;
  expense uuid := (p->>'expense_id')::uuid;
begin
  perform private.lock_wedding_feature(w,'budget','edit');
  if not exists(select from public.expenses where wedding_id=w and id=expense and is_active)
     or private.has_inactive_parent(w,'expenses',expense) then
    raise exception 'Expense unavailable' using errcode = '42501';
  end if;
  if p->>'installment_id' is not null and not exists (
    select from public.installments where wedding_id=w and expense_id=expense
      and id=(p->>'installment_id')::uuid and is_active
  ) then raise exception 'Installment unavailable' using errcode = '42501'; end if;
  if exists(select from public.payments where id=(p->>'id')::uuid and (wedding_id<>w or not is_active)) then
    raise exception 'Payment unavailable' using errcode = '42501';
  end if;
  return public.record_payment(p);
end $$;

create function public.record_shared_payment(p jsonb) returns uuid
language sql security invoker set search_path = '' as $$
  select private.record_shared_payment(p);
$$;

create function private.create_shared_expense(e jsonb, p jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  w uuid := (e->>'wedding_id')::uuid;
  expense uuid := (e->>'id')::uuid;
begin
  perform private.lock_wedding_feature(w,'budget','edit');
  if not exists(select from public.categories where wedding_id=w and id=(e->>'category_id')::uuid and is_active)
    or exists(select from public.expenses where id=expense and (wedding_id<>w or not is_active)) then
    raise exception 'Category or expense unavailable' using errcode = '42501';
  end if;
  if e->>'vendor_id' is not null and (private.feature_permission_for(w,'vendors') < 'view' or not exists (
    select from public.vendors where wedding_id=w and id=(e->>'vendor_id')::uuid and is_active
  )) then raise exception 'Related vendor unavailable' using errcode = '42501'; end if;
  if p is not null and exists (
    select from public.payments where id=(p->>'id')::uuid and (wedding_id<>w or not is_active)
  ) then raise exception 'Payment unavailable' using errcode = '42501'; end if;
  return public.create_expense(e,p);
end $$;

create function public.create_shared_expense(e jsonb, p jsonb default null) returns uuid
language sql security invoker set search_path = '' as $$
  select private.create_shared_expense(e,p);
$$;

create function private.shared_payment_history(w uuid, payment uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('created_at',h.created_at,'entered_by',h.entered_by,
    'previous',h.previous,'current_record',h.current_record) order by h.created_at desc,h.id),'[]')
  from public.record_history h join public.payments p on p.wedding_id=h.wedding_id and p.id=h.record_id
  where h.wedding_id=w and h.table_name='payments' and p.id=payment and p.is_active
    and private.feature_permission_for(w,'budget') >= 'view' and not private.has_inactive_parent(w,'payments',p.id);
$$;

create function public.shared_payment_history(w uuid, payment uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.shared_payment_history(w,payment);
$$;

create function private.save_shared_menu_link(w uuid, previous_expense uuid, next_expense uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare current_expense uuid;
begin
  perform private.lock_wedding_feature(w,'menu','edit');
  if private.feature_permission_for(w,'budget') < 'edit' then
    raise exception 'Budget Edit is required to link a catering expense' using errcode = '42501';
  end if;
  select menu_expense_id into current_expense from public.weddings where id=w;
  if current_expense is not distinct from next_expense then return; end if;
  if current_expense is not null and not exists (
    select from public.expenses e where e.wedding_id=w and e.id=current_expense and e.is_active
      and not private.has_inactive_parent(w,'expenses',e.id)
  ) then current_expense := null; end if;
  if current_expense is distinct from previous_expense then
    raise exception 'The linked catering expense changed. Refresh and review.';
  end if;
  if next_expense is not null and not exists (
    select from public.expenses e where e.wedding_id=w and e.id=next_expense and e.is_active
      and not private.has_inactive_parent(w,'expenses',e.id)
  ) then raise exception 'Expense unavailable' using errcode = '42501'; end if;
  update public.weddings set menu_expense_id=next_expense where id=w;
end $$;

create function public.save_shared_menu_link(w uuid, previous_expense uuid, next_expense uuid)
returns void language sql security invoker set search_path = '' as $$
  select private.save_shared_menu_link(w,previous_expense,next_expense);
$$;

revoke all on function private.record_shared_payment(jsonb), public.record_shared_payment(jsonb),
  private.create_shared_expense(jsonb,jsonb), public.create_shared_expense(jsonb,jsonb),
  private.shared_payment_history(uuid,uuid), public.shared_payment_history(uuid,uuid),
  private.save_shared_menu_link(uuid,uuid,uuid), public.save_shared_menu_link(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.record_shared_payment(jsonb), public.record_shared_payment(jsonb),
  private.create_shared_expense(jsonb,jsonb), public.create_shared_expense(jsonb,jsonb),
  private.shared_payment_history(uuid,uuid), public.shared_payment_history(uuid,uuid),
  private.save_shared_menu_link(uuid,uuid,uuid), public.save_shared_menu_link(uuid,uuid,uuid) to authenticated;

-- Keep scoped Storage access bound to active dishes and their own bucket.
create function private.can_access_shared_menu_photo(path text, write_access boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.menu_options o
    join public.menu_courses c on c.wedding_id=o.wedding_id and c.id=o.course_id
    left join public.vendors v on v.wedding_id=o.wedding_id and v.id=o.vendor_id
    where o.wedding_id::text=split_part(path,'/',1) and o.id::text=split_part(path,'/',2)
      and path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$'
      and o.is_active and c.is_active and (o.vendor_id is null or v.is_active)
      and private.feature_permission_for(o.wedding_id,'menu') >=
        (case when write_access then 'edit' else 'view' end)::private.feature_permission
      and (write_access or o.photo_path=path)
  );
$$;
revoke all on function private.can_access_shared_menu_photo(text,boolean) from public,anon,authenticated;
grant execute on function private.can_access_shared_menu_photo(text,boolean) to authenticated;

create policy scoped_menu_photo_read on storage.objects for select to authenticated
  using (bucket_id='menu-photos' and (
    private.can_access_shared_menu_photo(name,false)
    or (storage.allow_only_operation('storage.object.upload') and private.can_access_shared_menu_photo(name,true))
  ));
create policy scoped_menu_photo_insert on storage.objects for insert to authenticated
  with check (bucket_id='menu-photos' and private.can_access_shared_menu_photo(name,true));
create policy scoped_menu_photo_update on storage.objects for update to authenticated
  using (bucket_id='menu-photos' and private.can_access_shared_menu_photo(name,true))
  with check (bucket_id='menu-photos' and private.can_access_shared_menu_photo(name,true));

create function private.can_access_scoped_vendor_photo(path text, staging boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select from public.vendors v
    left join public.vendor_photos p on p.wedding_id=v.wedding_id and p.vendor_id=v.id and p.storage_path=path
    where v.wedding_id::text=split_part(path,'/',1) and v.id::text=split_part(path,'/',2)
      and path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$' and v.is_active
      and case when staging then private.feature_permission_for(v.wedding_id,'vendors') >= 'edit' and p.id is null
        and not exists(select from private.archive_files f where f.bucket='vendor-photos' and f.path=$1)
        else private.feature_permission_for(v.wedding_id,'vendors') >= 'view' and p.is_active end
  );
$$;
revoke all on function private.can_access_scoped_vendor_photo(text,boolean) from public,anon,authenticated;
grant execute on function private.can_access_scoped_vendor_photo(text,boolean) to authenticated;

create policy scoped_vendor_photo_read on storage.objects for select to authenticated
  using (bucket_id='vendor-photos' and (
    private.can_access_scoped_vendor_photo(name,false)
    or (storage.allow_only_operation('storage.object.upload') and private.can_access_scoped_vendor_photo(name,true))
  ));
create policy scoped_vendor_photo_insert on storage.objects for insert to authenticated
  with check (bucket_id='vendor-photos' and private.can_access_scoped_vendor_photo(name,true));
create policy scoped_vendor_photo_update on storage.objects for update to authenticated
  using (bucket_id='vendor-photos' and private.can_access_scoped_vendor_photo(name,true))
  with check (bucket_id='vendor-photos' and private.can_access_scoped_vendor_photo(name,true));

create function private.can_clean_archive_file(w uuid, bucket text) returns boolean
language sql stable set search_path = '' as $$
  select private.wedding_owner(w) or (
    private.feature_permission_for(w,'archive') >= 'delete' and
    case bucket when 'menu-photos' then private.feature_permission_for(w,'menu') >= 'delete'
      when 'vendor-photos' then private.feature_permission_for(w,'vendors') >= 'delete' else false end
  );
$$;
revoke all on function private.can_clean_archive_file(uuid,text) from public,anon,authenticated;

create or replace function private.purge_file_allowed(bucket text,path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from private.archive_files f where f.bucket=$1 and f.path=$2
    and private.can_clean_archive_file(f.wedding_id,f.bucket));
$$;

create or replace function private.has_archive_files(w uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from private.archive_files f where wedding_id=w
    and private.can_clean_archive_file(w,f.bucket));
$$;

create or replace function private.pending_archive_files(w uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.can_clean_archive_file(w,'menu-photos') or private.can_clean_archive_file(w,'vendor-photos'))
    then raise exception 'Archive access required'; end if;
  delete from private.archive_files f where wedding_id=w and private.can_clean_archive_file(w,f.bucket)
    and not exists(select from storage.objects o where o.bucket_id=f.bucket and o.name=f.path);
  return coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'path',path)) from private.archive_files f
    where wedding_id=w and private.can_clean_archive_file(w,f.bucket)),'[]'::jsonb);
end $$;
revoke all on function private.issue_planner_invite(uuid,text) from public,anon,authenticated;
grant execute on function private.issue_planner_invite(uuid,text) to authenticated;

create or replace function public.issue_planner_invite(w uuid, recipient text) returns uuid
language sql security invoker set search_path = '' as $$
  select private.issue_planner_invite(w,recipient);
$$;

create or replace function private.accept_planner_invite(invitation uuid, member_name text, wedding_name text, zone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i private.planner_invitations;
  w uuid;
  actor uuid := auth.uid();
  verified text := private.verified_planner_email();
begin
  select * into i from private.planner_invitations where id = invitation for update;
  if not found or verified is null or i.email <> verified or i.revoked_at is not null then
    raise exception 'Invitation unavailable for this account';
  end if;
  if i.accepted_by = actor and exists (
    select from public.wedding_members where wedding_id = i.accepted_wedding and user_id = actor
  ) then return i.accepted_wedding; end if;
  if i.accepted_by is not null or i.expires_at <= clock_timestamp() then
    raise exception 'Invitation expired or already used. Ask for a new link.';
  end if;
  if coalesce(length(trim(member_name)),0) not between 1 and 100 then
    raise exception 'Enter your display name (1–100 characters)';
  end if;

  w := i.target_wedding;
  if w is null then
    if coalesce(length(trim(wedding_name)),0) not between 1 and 120 then
      raise exception 'Enter a wedding name (1–120 characters)';
    end if;
    if not exists(select from pg_catalog.pg_timezone_names where name = zone) then
      raise exception 'Choose a valid wedding time zone';
    end if;
    insert into public.weddings(name,time_zone) values(trim(wedding_name),zone) returning id into w;
  elsif i.feature_grants is null then
    raise exception 'Invitation unavailable. Ask for a new link.';
  end if;

  insert into public.wedding_members(wedding_id,user_id,display_name)
  values (w,actor,trim(member_name)) on conflict do nothing;
  if found and i.target_wedding is not null then
    insert into private.wedding_feature_grants(wedding_id,user_id,feature,permission)
    select w, actor, g.feature::private.wedding_feature, g.permission::private.feature_permission
    from jsonb_each_text(i.feature_grants) as g(feature,permission);
  end if;
  update private.planner_invitations set accepted_by=actor,accepted_wedding=w where id=i.id;
  return w;
end $$;

-- Preserve the existing CSV validation and import receipt.
create function private.import_guest_csv(w uuid, request_id uuid, households jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  batch_hash bytea; prior bytea; h jsonb; g jsonb; guest_count integer:=0;
  invitation uuid; row_label text; guest_names text[]; guest_name text;
begin
  perform private.lock_wedding_feature(w,'guests','edit');
  if request_id is null or jsonb_typeof(households) is distinct from 'array' then raise exception 'Choose a validated guest CSV'; end if;
  if jsonb_array_length(households) not between 1 and 1000 or octet_length(households::text)>3000000 then
    raise exception 'Import up to 1,000 guests and 1 MiB of CSV at a time';
  end if;
  batch_hash:=sha256(convert_to(households::text,'UTF8'));
  select r.fingerprint into prior from private.guest_import_receipts r where r.wedding_id=w and r.request_id=import_guest_csv.request_id;
  if found then
    if prior<>batch_hash then raise exception 'This import request changed. Select the file again.'; end if;
    return;
  end if;
  for h in select value from jsonb_array_elements(households) loop
    if jsonb_typeof(h)<>'object' then raise exception 'Each household must be a guest template record'; end if;
    row_label:=left(coalesce(h->>'line','?'),12);
    if h-array['line','household','email','phone','address','people']<>'{}'::jsonb or
       jsonb_typeof(h->'household') is distinct from 'string' or length(trim(h->>'household')) not between 1 and 160 then
      raise exception 'Line % · household: use a household name of 1–160 characters and only template fields',row_label;
    end if;
    if exists(select from jsonb_each(h) f where key in ('email','phone','address') and jsonb_typeof(value)<>'string')
      then raise exception 'Line % · contacts: use plain text',row_label; end if;
    if length(h->>'email')>254 or (coalesce(h->>'email','')<>'' and h->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
      raise exception 'Line % · email: enter a valid address of up to 254 characters',row_label;
    end if;
    if length(h->>'phone')>100 or length(h->>'address')>1000 then raise exception 'Line % · contacts: phone allows 100 characters and address allows 1,000',row_label; end if;
    if jsonb_typeof(h->'people') is distinct from 'array' then raise exception 'Line % · household: include its guest rows',row_label; end if;
    if jsonb_array_length(h->'people') not between 1 and 50 then raise exception 'Line % · household: include 1–50 people per invitation',row_label; end if;
    guest_count:=guest_count+jsonb_array_length(h->'people');
    if guest_count>1000 then raise exception 'Line % · file exceeds 1,000 guest rows',row_label; end if;
    if exists(select from public.invitations i where i.wedding_id=w and i.is_active and not i.deleted and lower(trim(i.household_name))=lower(trim(h->>'household'))) then
      raise exception 'Line % · household: already in this wedding. Remove its rows from the file or edit the existing household.',row_label;
    end if;
    insert into public.invitations(wedding_id,household_name,contact_email,phone,mailing_address)
      values(w,trim(h->>'household'),coalesce(h->>'email',''),coalesce(h->>'phone',''),coalesce(h->>'address','')) returning id into invitation;
    guest_names:='{}';
    for g in select value from jsonb_array_elements(h->'people') loop
      if jsonb_typeof(g)<>'object' then raise exception 'Household on line % has an invalid guest record',row_label; end if;
      row_label:=left(coalesce(g->>'line','?'),12);
      if g-array['line','name','rsvp','companion','dietary_notes']<>'{}'::jsonb then raise exception 'Line % · guest: unexpected fields',row_label; end if;
      if jsonb_typeof(g->'companion') is distinct from 'boolean' then raise exception 'Line % · companion: use yes or no',row_label; end if;
      guest_name:=nullif(trim(g->>'name'),'');
      if jsonb_typeof(g->'name') is distinct from 'string' or length(guest_name)>120 or (guest_name is null and not (g->>'companion')::boolean) then
        raise exception 'Line % · guest_name: enter a name of up to 120 characters or mark an unnamed companion',row_label;
      end if;
      if lower(guest_name)=any(guest_names) then raise exception 'Line % · guest_name: duplicate name in this household',row_label; end if;
      guest_names:=array_append(guest_names,lower(guest_name));
      if coalesce(g->>'rsvp','') not in ('pending','yes','no') then raise exception 'Line % · rsvp: use yes, no or pending',row_label; end if;
      if (g?'dietary_notes' and jsonb_typeof(g->'dietary_notes')<>'string') or length(g->>'dietary_notes')>2000 then raise exception 'Line % · dietary_notes: enter text up to 2,000 characters',row_label; end if;
      insert into public.guests(wedding_id,invitation_id,name,is_companion,rsvp,dietary_notes)
        values(w,invitation,guest_name,(g->>'companion')::boolean,g->>'rsvp',coalesce(g->>'dietary_notes',''));
    end loop;
  end loop;
  insert into private.guest_import_receipts values(w,request_id,batch_hash);
end $$;
create or replace function public.import_guest_csv(w uuid, request_id uuid, households jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.import_guest_csv(w,request_id,households);
$$;
revoke all on function private.import_guest_csv(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.import_guest_csv(uuid,uuid,jsonb) to authenticated;

-- The existing Archive transaction owns dependency handling for all record types.
create or replace function private.archive_record(t text,r uuid,v integer) returns void language plpgsql security definer set search_path='' as $$
declare item jsonb; w uuid; plan_name text;
begin
 if not exists(select from private.archive_types where kind=t) then raise exception 'Unsupported record'; end if;
 execute format('select wedding_id from public.%I where id=$1',t) into w using r;
 if private.scoped_record_feature(t) is not null then
   perform private.lock_wedding_feature(w,private.scoped_record_feature(t),'delete');
 else
   if not private.is_member(w) then raise exception 'Record unavailable'; end if;
   perform 1 from public.weddings where id=w for update;
 end if;
 execute format('select to_jsonb(x) from public.%I x where id=$1 and wedding_id=$2 for update',t) into item using r,w;
 if item is null then raise exception 'Record unavailable'; end if;
 if not (item->>'is_active')::boolean then return; end if;
 if (item->>'version')::int is distinct from v then raise exception 'Someone changed this record. Refresh and review.'; end if;
 if private.has_inactive_parent(w,t,r)
 then raise exception 'Restore the archived parent first'; end if;
 if t in ('categories','expenses') and not private.is_member(w)
   and not private.budget_dependencies_allowed(w,t,r,'delete',false) then
   raise exception 'This change requires additional feature access' using errcode='42501';
 end if;
 if private.scoped_record_feature(t)='vendors' and not private.is_member(w)
   and not private.vendor_dependencies_allowed(w,t,r,'delete',false) then
   raise exception 'This change requires additional feature access' using errcode='42501';
 end if;
 if t='quotes' and not private.is_member(w) and private.feature_permission_for(w,'budget') < 'view'
   and exists(select from public.expenses where wedding_id=w and booked_quote_id=r and is_active) then
   raise exception 'Package change unavailable' using errcode='42501';
 end if;
 if t in ('guests','invitations') and not private.is_member(w) then
   if private.feature_permission_for(w,'seating') < 'edit' and exists (
     select from public.seating_placements p join public.guests g on g.wedding_id=p.wedding_id and g.id=p.guest_id
     where p.wedding_id=w and ((t='guests' and g.id=r) or (t='invitations' and g.invitation_id=r))
   ) then raise exception 'This change requires additional feature access' using errcode='42501'; end if;
   if private.feature_permission_for(w,'menu') < 'delete' and exists (
     select from public.guest_meals m join public.guests g on g.wedding_id=m.wedding_id and g.id=m.guest_id
     join public.menu_courses c on c.wedding_id=m.wedding_id and c.id=m.course_id
     where m.wedding_id=w and not m.deleted and g.is_active and c.is_active
       and ((t='guests' and g.id=r) or (t='invitations' and g.invitation_id=r))
   ) then raise exception 'This change requires additional feature access' using errcode='42501'; end if;
 end if;
 execute format('update public.%I set is_active=false where id=$1',t) using r;
 insert into private.archive_entries(wedding_id,kind,record_id,label,archived_at,archived_by)
 values(w,t,r,private.archive_label(t,item),now(),auth.uid());
 if t in ('seating_units','guests','invitations') then
   perform private.hold_seats(w,t,r);
   if t='seating_units' then
     update public.seating_units set position=position-1 where wedding_id=w and event=item->>'event'
       and is_active and position>(item->>'position')::int;
   end if;
   for plan_name in select event from (values('ceremony'),('reception')) plans(event)
     where t<>'seating_units' or event=item->>'event' loop
     insert into public.seating_changes(wedding_id,event,revision)
       select w,plan_name,coalesce(max(revision),0)+1 from public.seating_changes where wedding_id=w and event=plan_name;
   end loop;
 end if;
end $$;

create function private.restore_archive_seats(w uuid, root text, record_id uuid) returns integer language plpgsql set search_path='' as $$
declare p record; adjusted integer:=0;
begin
 for p in select h.*,u.capacity from private.held_seats h join public.seating_units u on u.id=h.unit_id
   join public.guests g on g.id=h.guest_id join public.invitations i on i.id=g.invitation_id
   where h.wedding_id=w
     and ((root='guests' and g.id=record_id) or (root='invitations' and i.id=record_id)
       or (root='seating_units' and u.id=record_id))
     and u.is_active and g.is_active and i.is_active order by h.unit_id,h.seat nulls last,h.guest_id
 loop
   if exists(select from public.guests where id=p.guest_id and rsvp<>'no')
     and p.capacity>(select count(*) from public.seating_placements where unit_id=p.unit_id) then
     if p.seat>p.capacity or exists(select from public.seating_placements where unit_id=p.unit_id and seat=p.seat) then
       p.seat:=null;
       adjusted:=adjusted+1;
     end if;
     insert into public.seating_placements values(w,p.event,p.unit_id,p.guest_id,p.seat) on conflict do nothing;
   else adjusted:=adjusted+1;
   end if;
   delete from private.held_seats where wedding_id=w and event=p.event and guest_id=p.guest_id;
 end loop;
 return adjusted;
end $$;
revoke all on function private.restore_archive_seats(uuid,text,uuid) from public,anon,authenticated;

create or replace function private.manage_archive(w uuid,entry_token uuid,action text,confirmed jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 entry private.archive_entries; impact jsonb; event_name text; adjusted integer:=0;
 owner boolean := private.wedding_owner(w);
 minimum private.feature_permission;

begin
 minimum := case action when 'restore' then 'edit' when 'preview' then 'delete' when 'purge' then 'delete' end;
 if minimum is null then raise exception 'Unsupported archive action'; end if;
 perform private.lock_wedding_feature(w,'archive',minimum);
 owner := private.wedding_owner(w);
 select * into entry from private.archive_entries where token=entry_token and wedding_id=w for update;
 if not found then
   if action in ('restore','purge') then return 'null'; end if;
   raise exception 'Archive entry unavailable. Refresh and review.';
 end if;
 if not owner and not private.scoped_archive_allowed(entry,minimum) then
   raise exception 'Archive action requires additional feature access' using errcode='42501';
 end if;
 if action='preview' then return private.archive_impact(entry); end if;
 if action='restore' then
   if private.has_inactive_parent(w,entry.kind,entry.record_id)
   then raise exception 'Restore the archived parent first'; end if;
   if entry.kind='seating_units' then
     update public.seating_units u set position=(select coalesce(max(position),0)+1 from public.seating_units a
       where a.wedding_id=w and a.event=u.event and a.is_active) where id=entry.record_id;
   end if;
   execute format('update public.%I set is_active=true where id=$1 and wedding_id=$2',entry.kind) using entry.record_id,w;
   delete from private.archive_entries where token=entry_token;
   if owner and entry.kind in ('guests','invitations','seating_units') then
     adjusted:=private.restore_seats(w);
   elsif entry.kind in ('guests','invitations','seating_units') then
     adjusted:=private.restore_archive_seats(w,entry.kind,entry.record_id);
   end if;
 elsif action='purge' then
   impact:=private.archive_impact(entry);
   if impact is distinct from confirmed then raise exception 'The affected records changed. Reopen the confirmation.'; end if;
   execute format('delete from public.%I where id=$1 and wedding_id=$2 and not is_active',entry.kind) using entry.record_id,w;
 else raise exception 'Unsupported archive action'; end if;
 if entry.kind in ('guests','invitations','seating_units') then
   for event_name in select unnest(array['ceremony','reception']) loop
     insert into public.seating_changes(wedding_id,event,revision)
       select w,event_name,coalesce(max(revision),0)+1 from public.seating_changes where wedding_id=w and event=event_name;
   end loop;
 end if;
 return jsonb_build_object('seats_to_review',adjusted);
exception when unique_violation then raise exception 'An active item already uses that name. Rename it and try restoring again.';
end $$;

create or replace function private.apply_seating(w uuid, plan text, expected bigint, request_id uuid, command jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  action text := command->>'action';
  unit public.seating_units;
  target uuid := (command->>'unit_id')::uuid;
  revision_now bigint;
  n integer; next_position integer; sequence_no integer; new_label text;
  capacity_new integer := (command->>'capacity')::int;
  place integer := (command->>'position')::int;
  seat_no integer := (command->>'seat')::int;
  members uuid[]; person uuid := (command->>'guest_id')::uuid;
  numbered_guest uuid := (command->>'number_guest_id')::uuid;
begin
  perform private.lock_wedding_feature(w,'seating',
    case when action='delete' then 'delete'::private.feature_permission else 'edit'::private.feature_permission end);
  if action in ('assign','number') and private.feature_permission_for(w,'guests') < 'view' then
    raise exception 'Guest list access required for named assignments' using errcode='42501';
  end if;
  if plan is null or plan not in ('ceremony','reception') or request_id is null then raise exception 'Invalid seating request'; end if;
  if exists(select from public.seating_changes c where c.wedding_id=w and c.event=plan and c.request_id=apply_seating.request_id) then return; end if;
  select coalesce(max(revision),0) into revision_now from public.seating_changes where wedding_id=w and event=plan;
  if expected is distinct from revision_now then raise exception 'The seating plan changed. Refresh and reopen it before saving.'; end if;
  if target is not null then
    select * into unit from public.seating_units where is_active and wedding_id=w and event=plan and id=target;
    if not found then raise exception 'Row or table unavailable'; end if;
  end if;
  if action='add' then
    n := (command->>'quantity')::int;
    if n is null or n not between 1 and 200 then raise exception 'Add between 1 and 200 at a time'; end if;
    select coalesce(max(position),0)+1 into next_position from public.seating_units where is_active and wedding_id=w and event=plan;
    sequence_no := next_position;
    for idx in 1..n loop
      loop
        new_label := case plan when 'ceremony' then 'Row ' else 'Table ' end || sequence_no;
        sequence_no := sequence_no+1;
        exit when not exists(select from public.seating_units where is_active and wedding_id=w and event=plan and label=new_label);
      end loop;
      insert into public.seating_units(wedding_id,event,label,capacity,shape,position,reserved)
      values(w,plan,new_label,capacity_new,command->>'shape',next_position+idx-1,coalesce((command->>'reserved')::boolean,false));
    end loop;
  elsif action='edit' and target is not null then
    if capacity_new < (select count(*) from public.seating_placements where unit_id=target)
       or exists(select from public.seating_placements where unit_id=target and seat>capacity_new)
    then raise exception 'Move guests or clear higher seat numbers before reducing capacity'; end if;
    select count(*) into n from public.seating_units where is_active and wedding_id=w and event=plan;
    if place is null or place not between 1 and n then raise exception 'Choose a position in the plan'; end if;
    update public.seating_units set position=position+case when place<unit.position then 1 else -1 end
    where is_active and wedding_id=w and event=plan and id<>target and position between least(place,unit.position) and greatest(place,unit.position);
    update public.seating_units set position=place,label=trim(command->>'label'),capacity=capacity_new,
      shape=command->>'shape',reserved=coalesce((command->>'reserved')::boolean,false) where id=target;
  elsif action='delete' and target is not null then
    perform private.archive_record('seating_units',target,unit.version);
    update public.seating_changes c set request_id=apply_seating.request_id
      where c.wedding_id=w and c.event=plan and c.revision=revision_now+1;
    return;
  elsif action='assign' then
    select array_agg(g.id) into members from public.guests g join public.invitations i on i.id=g.invitation_id
    where g.wedding_id=w and i.id=(command->>'household_id')::uuid and g.is_active and i.is_active
      and g.rsvp<>'no' and (person is null or g.id=person);
    if members is null then raise exception 'Choose an active household or guest'; end if;
    if person is not null and not coalesce((command->>'split')::boolean,false) then raise exception 'Choose Split household to move one person'; end if;
    if target is not null and unit.capacity < cardinality(members)+(select count(*) from public.seating_placements where unit_id=target and not (guest_id=any(members)))
    then raise exception 'This group needs more open seats. The previous assignments have been kept.'; end if;
    delete from private.held_seats where wedding_id=w and event=plan and guest_id=any(members);
    -- Preserve numbered seats of household members already at the destination.
    delete from public.seating_placements where wedding_id=w and event=plan and guest_id=any(members) and unit_id is distinct from target;
    if target is not null then
      insert into public.seating_placements(wedding_id,event,unit_id,guest_id)
      select w,plan,target,unnest(members) on conflict(wedding_id,event,guest_id) do nothing;
    end if;
    if seat_no is not null then
      if target is null or numbered_guest is null or not (numbered_guest=any(members)) then
        raise exception 'Choose a guest from this household for the numbered seat';
      end if;
    end if;
  elsif action='number' and target is not null then
    numbered_guest := person;
  else raise exception 'Unsupported seating change';
  end if;
  if action='number' or (action='assign' and seat_no is not null) then
    if seat_no is not null and (seat_no not between 1 and unit.capacity or exists(
      select from public.seating_placements where unit_id=target and seat=seat_no and guest_id<>numbered_guest))
    then raise exception 'Choose an available seat within capacity'; end if;
    update public.seating_placements set seat=seat_no where unit_id=target and guest_id=numbered_guest;
    if not found then raise exception 'Assign this guest to the row or table first'; end if;
  end if;
  insert into public.seating_changes values(w,plan,revision_now+1,request_id);
end $$;
