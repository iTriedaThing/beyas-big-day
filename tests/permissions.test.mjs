import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scopedSaveRequirements,canRetryScopedSave,pendingWeddingId,canRunPlannerAction,
  canAssignGuests,canChooseGuestMeals,canLinkCateringExpense,canSelectQuote,canScheduleVendorVisit,
  canRestoreArchiveEntry,canPurgeArchiveEntry} from '../docs/permissions.js';

test('cross-feature buttons and dispatched actions use the same grants',()=>{
  const cases=[
    [canAssignGuests,['guest-seating','seating-person','seating-chair','reception-guest','reception-chair',
      'reception-choose-chair','reception-cancel'],{guests:'view',seating:'edit'}],
    [canChooseGuestMeals,['menu-meal'],{guests:'view',menu:'edit'}],
    [canLinkCateringExpense,['menu-link'],{menu:'edit',budget:'edit'}],
    [canSelectQuote,['prefer','clear-preferred','book-quote'],{vendors:'edit',budget:'edit'}],
    [canScheduleVendorVisit,['event-vendor'],{vendors:'view',schedule:'edit'}]
  ];
  for(const [allows,actions,permissions] of cases) {
    const data={shared:true,permissions};
    assert.equal(allows(data),true);
    for(const action of actions) assert.equal(canRunPlannerAction(data,action),true,action);
    for(const feature of Object.keys(permissions)) {
      const reduced={shared:true,permissions:{...permissions,[feature]:permissions[feature]==='edit'?'view':'none'}};
      assert.equal(allows(reduced),false);
      for(const action of actions) assert.equal(canRunPlannerAction(reduced,action),false,action);
    }
  }
  const guestViewer={shared:true,permissions:{guests:'view',seating:'edit',menu:'edit'}};
  assert.equal(canRunPlannerAction(guestViewer,'tab-guests'),true);
  assert.equal(canRunPlannerAction(guestViewer,'guest-rsvp'),false);
  assert.equal(canRunPlannerAction(guestViewer,'unlisted-action'),false);
});

test('Archive actions require both a sufficient grant and the current server capability',()=>{
  const entry={token:'entry',can_restore:true,can_purge:false};
  const data={shared:true,permissions:{archive:'delete'},archive_entries:[entry]};
  assert.equal(canRestoreArchiveEntry(data,entry),true);
  assert.equal(canRunPlannerAction(data,'archive-restore','entry'),true);
  assert.equal(canPurgeArchiveEntry(data,entry),false);
  assert.equal(canRunPlannerAction(data,'archive-purge','entry'),false);
  assert.equal(canRunPlannerAction(data,'archive-restore','other'),false);
  entry.can_purge=true;
  data.permissions.archive='edit';
  assert.equal(canPurgeArchiveEntry(data,entry),false);
  assert.equal(canRunPlannerAction(data,'archive-purge','entry'),false);
});

test('queued cross-feature saves keep the grants they used when submitted',()=>{
  const snapshot={
    wedding:{id:'w'},permissions:{guests:'edit',menu:'edit',seating:'edit'},
    guests:[{id:'g',rsvp:'yes'}],guest_meals:[{guest_id:'g'}],seating_placements:[{guest_id:'g'}]
  };
  const path='rpc/save_guest_record';
  const body={w:'w',kind:'guests',record_id:'g',changes:{rsvp:'no'}};
  const requiredGrants=scopedSaveRequirements(path,body,snapshot);
  assert.deepEqual(requiredGrants,{guests:'edit',menu:'edit',seating:'edit'});
  const pending={path,weddingId:'w',requiredGrants,options:{body}};
  assert.equal(canRetryScopedSave(pending,snapshot),true);
  snapshot.permissions.seating='view';
  snapshot.seating_placements=[];
  assert.equal(canRetryScopedSave(pending,snapshot),false);
});

test('an exact chair save and retry require Seating Edit and Guest list View',()=>{
  const snapshot={wedding:{id:'w'},permissions:{seating:'edit',guests:'view'}};
  const path='rpc/change_seating';
  const body={w:'w',plan:'reception',expected:4,request_id:'request',command:{
    action:'assign',household_id:'h',guest_id:'g',split:true,unit_id:'t',seat:2,number_guest_id:'g'
  }};
  const requiredGrants=scopedSaveRequirements(path,body,snapshot);
  assert.deepEqual(requiredGrants,{seating:'edit',guests:'view'});
  const pending={path,requiredGrants,options:{body}};
  assert.equal(canRetryScopedSave(pending,snapshot),true);
  assert.equal(canRetryScopedSave(pending,{...snapshot,permissions:{seating:'edit',guests:'none'}}),false);
  assert.equal(canRetryScopedSave(pending,{...snapshot,permissions:{seating:'view',guests:'view'}}),false);
});

test('moving tables or resizing the room requires Seating Edit independently of Guest list access',()=>{
  const snapshot={wedding:{id:'w'},shared:true,permissions:{seating:'edit'}};
  const viewer={...snapshot,permissions:{seating:'view'}};
  assert.equal(canRunPlannerAction(viewer,'reception-floor-view'),true);
  assert.equal(canRunPlannerAction(viewer,'reception-floor-zoom'),true);
  assert.equal(canRunPlannerAction(viewer,'reception-floor-print'),true);
  for (const [action,path] of [['reception-floor-move','rpc/change_reception_layout'],['reception-floor-resize','rpc/resize_reception_room']]) {
    const body={w:'w'}, requiredGrants=scopedSaveRequirements(path,body,snapshot);
    const pending={path,requiredGrants,options:{body}};
    assert.deepEqual(requiredGrants,{seating:'edit'});
    assert.equal(canRunPlannerAction(snapshot,action),true);
    assert.equal(canRunPlannerAction(viewer,action),false);
    assert.equal(canRetryScopedSave(pending,snapshot),true);
    assert.equal(canRetryScopedSave(pending,viewer),false);
  }
});

test('changing the service style and retrying a save require Menu Edit',()=>{
  const snapshot={wedding:{id:'w'},shared:true,permissions:{menu:'edit'}};
  const viewer={...snapshot,permissions:{menu:'view'}};
  const path='rpc/save_menu_service_style';
  const body={w:'w',previous_style:'plated',next_style:'buffet',expected_revision:0};
  const requiredGrants=scopedSaveRequirements(path,body,snapshot);
  const pending={path,requiredGrants,options:{body}};
  assert.deepEqual(requiredGrants,{menu:'edit'});
  assert.equal(canRunPlannerAction(snapshot,'menu-service-style'),true);
  assert.equal(canRunPlannerAction(viewer,'menu-service-style'),false);
  assert.equal(canRetryScopedSave(pending,snapshot),true);
  assert.equal(canRetryScopedSave(pending,viewer),false);
});

test('Archive retries use current entry capability and retain the original grants if the token is consumed',()=>{
  const path='rpc/manage_archive';
  const body={w:'w',action:'purge',entry_token:'token',
    confirmed:{vendors:[{id:'v'}],events:[{id:'e'}]}};
  const snapshot={wedding:{id:'w'},permissions:{archive:'delete',vendors:'delete',schedule:'delete'},
    archive_entries:[{token:'token',kind:'vendors',can_purge:true}]};
  const requiredGrants=scopedSaveRequirements(path,body,snapshot);
  const pending={path,requiredGrants,options:{body}};
  assert.deepEqual(requiredGrants,{archive:'delete',vendors:'delete',schedule:'delete'});
  assert.equal(pendingWeddingId(pending),'w');
  assert.equal(canRetryScopedSave(pending,snapshot),true);
  snapshot.archive_entries[0].can_purge=false;
  assert.equal(canRetryScopedSave(pending,snapshot),false);
  snapshot.archive_entries=[];
  assert.equal(canRetryScopedSave(pending,snapshot),true);
  snapshot.permissions.schedule='view';
  assert.equal(canRetryScopedSave(pending,snapshot),false);
});

test('an earlier scoped save can be checked without changing its body',()=>{
  const old={path:'rpc/record_shared_payment',options:{body:{p:{wedding_id:'w',id:'payment'}}}};
  assert.equal(pendingWeddingId(old),'w');
  assert.equal(canRetryScopedSave(old,{wedding:{id:'w'},permissions:{budget:'edit'}}),true);
  assert.equal(canRetryScopedSave(old,{wedding:{id:'other'},permissions:{budget:'edit'}}),false);
  assert.equal(canRetryScopedSave(old,{wedding:{id:'w'},permissions:{budget:'view'}}),false);
});

test('DJ songs uses checklist editing permissions',()=>{
  for(const level of ['none','view','edit','delete']) {
    const data={shared:true,permissions:{planning:level}};
    assert.equal(canRunPlannerAction(data,'dj-songs'),level==='edit'||level==='delete');
  }
});
