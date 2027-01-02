const levels = ['none','view','edit','delete','manage'];

// Display order and labels are shared by navigation and invitation forms.
export const plannerFeatures = [
  ['budget','Our Budget'], ['vendors','Our Vendors & Quotes'], ['guests','Our Guests'],
  ['planning','Our Checklist'], ['schedule','Our Schedule'], ['moodboard','Our Aesthetic'],
  ['itinerary','Our Day-of'], ['menu','Our Menu'], ['inventory','Our Inventory'], ['archive','Our Archive'], ['seating','Our Seating Chart']
];
const featureIds = new Set(plannerFeatures.map(([id])=>id));

function hasGrant(data, feature, minimum) {
  return !data.shared || levels.indexOf(data.permissions?.[feature]) >= levels.indexOf(minimum);
}
export const canViewFeature = (data, feature) => hasGrant(data,feature,'view');
export const canEditFeature = (data, feature) => hasGrant(data,feature,'edit');
export const canDeleteFeature = (data, feature) => hasGrant(data,feature,'delete');

// Cross-feature actions check the grant on each feature they read or change.
export const canAssignGuests = data => canEditFeature(data,'seating') && canViewFeature(data,'guests');
export const canChooseGuestMeals = data => canEditFeature(data,'menu') && canViewFeature(data,'guests');
export const canViewGuestMeals = data => canViewFeature(data,'menu') && canViewFeature(data,'guests');
export const canLinkCateringExpense = data => canEditFeature(data,'menu') && canEditFeature(data,'budget');
export const canViewCateringExpense = data => canViewFeature(data,'menu') && canViewFeature(data,'budget');
export const canViewVendorExpense = data => canViewFeature(data,'vendors') && canViewFeature(data,'budget');
export const canAddQuote = data => canEditFeature(data,'vendors') && canViewFeature(data,'budget');
export const canSelectQuote = data => canEditFeature(data,'vendors') && canEditFeature(data,'budget');
export const canScheduleVendorVisit = data => canViewFeature(data,'vendors') && canEditFeature(data,'schedule');
export const canViewVendorDishes = data => canViewFeature(data,'vendors') && canViewFeature(data,'menu');

// Archive capabilities come from the server because related records can
// require grants on features the member cannot see.
export const canRestoreArchiveEntry = (data, entry) => !!entry && canEditFeature(data,'archive')
  && (data.shared ? entry.can_restore===true : entry.can_restore!==false);
export const canPurgeArchiveEntry = (data, entry) => !!entry && canDeleteFeature(data,'archive')
  && (data.shared ? entry.can_purge===true : entry.can_purge!==false);

const featureActions = {
  inventory:{view:['inv-view','inv-print','inv-export','inv-picture','inv-focus'],
    edit:['inv-new','inv-edit','inv-acquire','inv-receive','inv-progress','inv-pack','inv-unpack','inv-photo','inv-done','inv-status'],
    delete:['inv-delete']},
  budget:{
    view:['expense-open','filter-category','export','payment-history'],
    edit:['category-new','category-edit','expense-new','expense-edit','book','amend','unbook',
      'installment-new','installment-edit','payment-new','payment-installment','payment-expense','payment-edit'],
    delete:['category-delete','expense-delete','installment-delete','payment-delete']
  },
  vendors:{
    view:['compare-home','compare-close','compare-vendor','compare-quote','compare-list',
      'compare-filter','compare-questions','compare-decisions'],
    edit:['vendor-new','vendor-edit','vendor-note','photo-new','quote-edit','package-new','compare-create','compare-add',
      'compare-criterion','compare-criteria','compare-answer','compare-remove','package-criteria'],
    delete:['vendor-delete','photo-delete','quote-delete','compare-delete','compare-criterion-delete']
  },
  guests:{
    view:['guests-export'],
    edit:['household-new','household-edit','guest-new','guest-edit','guest-rsvp','guests-import'],
    delete:['household-delete','guest-delete']
  },
  planning:{view:['task-filter'],edit:['dj-songs','task-new','task-edit','task-toggle','tasks-seed'],delete:['task-delete']},
  schedule:{edit:['event-new','event-edit'],delete:['event-delete']},
  moodboard:{view:['moodboard-refresh'],edit:['moodboard-edit'],delete:['moodboard-remove']},
  itinerary:{view:['itinerary-print'],edit:['itinerary-new','itinerary-edit'],delete:['itinerary-delete']},
  menu:{edit:['menu-service-style','menu-course-new','menu-course-edit','menu-dish-new','menu-dish-edit','menu-toggle','menu-photo'],
    delete:['menu-course-delete','menu-dish-delete']},
  seating:{view:['seating-event','seating-open','seating-overview','reception-floor-view','reception-floor-zoom','reception-floor-print'],
    edit:['seating-add','seating-edit','reception-floor-move','reception-floor-resize'],delete:['seating-delete']}
};
const actionGrants = new Map(Object.entries(featureActions).flatMap(([feature,groups])=>
  Object.entries(groups).flatMap(([level,actions])=>actions.map(action=>[action,{feature,level}]))));
const crossFeatureActions = {
  'inv-expense':data=>canViewFeature(data,'inventory') && canViewFeature(data,'budget'),
  'guest-seating':canAssignGuests, 'seating-assign':canAssignGuests, 'seating-number':canAssignGuests,
  'seating-person':canAssignGuests, 'seating-chair':canAssignGuests,
  'reception-guest':canAssignGuests, 'reception-chair':canAssignGuests,
  'reception-choose-chair':canAssignGuests, 'reception-cancel':canAssignGuests,
  'menu-meal':canChooseGuestMeals, 'menu-export':canViewGuestMeals, 'menu-print':canViewGuestMeals,
  'menu-link':canLinkCateringExpense, 'menu-expense':canViewCateringExpense,
  'compare-expense':canViewVendorExpense, 'quote-new':canAddQuote, 'vendor-quote-new':canAddQuote, 'package-link':canAddQuote,
  'prefer':canSelectQuote, 'clear-preferred':canSelectQuote, 'book-quote':canSelectQuote,
  'event-vendor':canScheduleVendorVisit, 'menu-vendor-open':canViewVendorDishes
};
const commonActions = new Set(['wedding-access','refresh','logout','back-to-top','retry']);

// Rendering and dispatch share predicates. This client check keeps unavailable
// actions out of the UI. Database authorization still controls every write.
export function canRunPlannerAction(data, action, id) {
  if (!data?.shared || commonActions.has(action)) return true;
  if (action.startsWith('tab-')) {
    const feature = action.slice(4);
    return featureIds.has(feature) && canViewFeature(data,feature);
  }
  if (Object.hasOwn(crossFeatureActions,action)) return crossFeatureActions[action](data);
  if (action==='archive-files') return !!data.archive_files_pending;
  if (action==='archive-restore' || action==='archive-purge') {
    const entry = data.archive_entries?.find(item=>item.token===id);
    return action==='archive-restore' ? canRestoreArchiveEntry(data,entry) : canPurgeArchiveEntry(data,entry);
  }
  const grant = actionGrants.get(action);
  return !!grant && hasGrant(data,grant.feature,grant.level);
}

const recordFeatures = {
  inventory_records:'inventory',
  categories:'budget', expenses:'budget', payments:'budget', installments:'budget', contract_amendments:'budget',
  vendors:'vendors', quotes:'vendors', vendor_photos:'vendors', comparison_lists:'vendors',
  comparison_criteria:'vendors', comparison_options:'vendors', comparison_answers:'vendors',
  invitations:'guests', guests:'guests', tasks:'planning', events:'schedule',
  itinerary_items:'itinerary', seating_units:'seating', seating_placements:'seating',
  menu_courses:'menu', menu_options:'menu', guest_meals:'menu'
};

const editRoutes = {
  'rpc/save_menu_service_style':'menu',
  'rpc/change_reception_layout':'seating',
  'rpc/resize_reception_room':'seating',
  'rpc/create_shared_household':'guests', 'rpc/import_guest_csv':'guests',
  'rpc/seed_shared_checklist':'planning', 'rpc/create_shared_expense':'budget',
  'rpc/record_shared_payment':'budget', 'rpc/create_comparison':'vendors', 'rpc/apply_vendor_criteria':'vendors'
};

// Record the grants carried by the request itself. The server still checks
// dependent records that may be invisible or may change after the save starts.
export function scopedSaveRequirements(path, body, snapshot) {
  switch (path) {
    case 'rpc/save_inventory': {
      const grants={inventory:'edit'};
      if (['expense_id','cost_cents','unit_cents'].some(k=>Object.hasOwn(body.changes,k))) grants.budget='view';
      if (Object.hasOwn(body.changes,'vendor_id')) grants.vendors='view';
      if (Object.hasOwn(body.changes,'mode') || Object.hasOwn(body.changes,'tables')) grants.seating='view';
      return grants;
    }
    case 'rpc/save_vendor_package':
      return Object.hasOwn(body.changes,'expense_id') ? {vendors:'edit',budget:'view'} : {vendors:'edit'};
    case 'rpc/save_guest_record': {
      const grants = {guests:'edit'};
      const guest = body.kind==='guests' && snapshot.guests?.find(item=>item.id===body.record_id);
      if (guest && Object.hasOwn(body.changes,'rsvp')) {
        const response = body.changes.rsvp;
        if ((guest.rsvp==='yes') !== (response==='yes')
            && snapshot.guest_meals?.some(meal=>meal.guest_id===guest.id)) grants.menu='edit';
        if (response==='no' && snapshot.seating_placements?.some(seat=>seat.guest_id===guest.id)) grants.seating='edit';
      }
      return grants;
    }
    case 'rpc/save_planning_record': {
      const feature = recordFeatures[body.kind];
      if (!feature) return null;
      const grants = {[feature]:'edit'};
      if (body.kind==='guest_meals') grants.guests='view';
      if (body.kind==='quotes' && body.expected===null) grants.budget='view';
      if ((Object.hasOwn(body.changes,'vendor_id') || Object.hasOwn(body.changes,'extra_vendor_ids')) && feature!=='vendors') grants.vendors='view';
      if (body.kind==='expenses') {
        const expense = snapshot.expenses?.find(item=>item.id===body.record_id);
        const clearsQuote = body.changes.agreed_cents===null && (expense?.preferred_quote_id || expense?.booked_quote_id);
        if (clearsQuote || ['preferred_quote_id','booked_quote_id'].some(key=>Object.hasOwn(body.changes,key))) {
          grants.vendors='edit';
        }
      }
      return grants;
    }
    case 'rpc/change_seating': {
      const {action} = body.command;
      if (action==='delete') return {seating:'delete'};
      return ['assign','number'].includes(action) ? {seating:'edit',guests:'view'} : {seating:'edit'};
    }
    case 'rpc/delete_record': {
      const feature = recordFeatures[body.t];
      return feature ? {[feature]:'delete'} : null;
    }
    case 'rpc/manage_archive': {
      const entry = snapshot.archive_entries?.find(item=>item.token===body.entry_token);
      const feature = recordFeatures[entry?.kind];
      if (!feature) return null;
      const level = body.action==='purge' ? 'delete' : 'edit';
      const grants = {archive:level,[feature]:level};
      for (const kind of Object.keys(body.confirmed || {})) {
        if (recordFeatures[kind]) grants[recordFeatures[kind]]=level;
      }
      return grants;
    }
    case 'rpc/save_shared_menu_link':
      return {menu:'edit',budget:'edit'};
    default: {
      const feature = editRoutes[path];
      if (!feature) return null;
      if (path==='rpc/create_shared_expense' && body.e.vendor_id) return {budget:'edit',vendors:'view'};
      return {[feature]:'edit'};
    }
  }
}

export function canRetryScopedSave(pending, snapshot) {
  if (!snapshot?.wedding || pending.requiredGrants===null) return false;
  const destination = pendingWeddingId(pending);
  if (destination && destination!==snapshot.wedding.id) return false;
  const grants = pending.requiredGrants ?? scopedSaveRequirements(pending.path,pending.options.body,snapshot);
  if (!grants || !Object.entries(grants).every(([feature,level])=>{
    const minimum = levels.indexOf(level);
    return minimum>0 && levels.indexOf(snapshot.permissions[feature]) >= minimum;
  })) return false;
  if (pending.path==='rpc/manage_archive') {
    const {entry_token,action} = pending.options.body;
    const entry = snapshot.archive_entries?.find(item=>item.token===entry_token);
    // A completed restore or purge removes the token. The original grants
    // still authorize an idempotent retry in that case.
    if (entry && !(action==='purge' ? entry.can_purge : entry.can_restore)) return false;
  }
  return true;
}

export function pendingWeddingId(pending) {
  const body = pending.options.body;
  return pending.weddingId || body?.w || body?.wedding_id || body?.i?.wedding_id
    || body?.e?.wedding_id || body?.p?.wedding_id;
}
