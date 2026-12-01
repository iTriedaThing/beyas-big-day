const levels = ['none','view','edit','delete','manage'];

const recordFeatures = {
  categories:'budget', expenses:'budget', payments:'budget', installments:'budget', contract_amendments:'budget',
  vendors:'vendors', quotes:'vendors', vendor_photos:'vendors', comparison_lists:'vendors',
  comparison_criteria:'vendors', comparison_options:'vendors', comparison_answers:'vendors',
  invitations:'guests', guests:'guests', tasks:'planning', events:'schedule',
  itinerary_items:'itinerary', seating_units:'seating', seating_placements:'seating',
  menu_courses:'menu', menu_options:'menu', guest_meals:'menu'
};

const editRoutes = {
  'rpc/create_shared_household':'guests', 'rpc/import_guest_csv':'guests',
  'rpc/seed_shared_checklist':'planning', 'rpc/create_shared_expense':'budget',
  'rpc/record_shared_payment':'budget', 'rpc/create_comparison':'vendors'
};

// Record the grants carried by the request itself. The server still checks
// dependent records that may be invisible or may change after the save starts.
export function scopedSaveRequirements(path, body, snapshot) {
  switch (path) {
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
      if (Object.hasOwn(body.changes,'vendor_id') && feature!=='vendors') grants.vendors='view';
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
