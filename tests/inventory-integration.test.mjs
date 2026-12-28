import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventoryPlan, receiptBalance} from '../docs/inventory.js';
import {inventoryOnlyChange} from '../docs/inventory-controller.js';
import {renderInventory,itemList} from '../docs/inventory-view.js';
import {inventorySnapshot} from '../scripts/inventory-mock.mjs';
import {scopedSnapshot} from '../scripts/demo-access.mjs';
import {canRunPlannerAction,canRetryScopedSave,scopedSaveRequirements} from '../docs/permissions.js';
import {realtimeTables} from '../docs/api.js';
import {installMock} from './fixture.js';
import {seedInventory} from '../scripts/inventory-demo.mjs';

function demo(grants) {
  let data;
  const {fetch, WebSocket}=globalThis;
  try {
    installMock(null,{customize:d=>{data=d;seedInventory(data,false);}});
  } finally {Object.assign(globalThis,{fetch,WebSocket});}
  inventorySnapshot(data,grants);
  return grants ? {...scopedSnapshot(data,grants),shared:true} : data;
}
const state=(view,filter='')=>({view,search:'',filter,scope:''});

test('all views enforce source grants for helpers, including setup and controls',()=>{
  const data=demo({inventory:'view'});
  const plan=inventoryPlan(data);
  for(const view of ['overview','items','shopping','arrangements','packing','returns','setup']) {
    const html=renderInventory(data,plan,state(view));
    assert.doesNotMatch(html,/\$[0-9]|Our Budget|Open Budget|table:|Garden table|inv-(new|edit|delete|progress|photo|acquire|done|pack|receive)"/);
    for(const [,action] of html.matchAll(/data-action="([^"]+)"/g)) assert.ok(canRunPlannerAction(data,action),action);
    if (view==='setup') assert.match(html,/Switch on both strands/);
  }
  assert.ok(!canRunPlannerAction(data,'inv-progress'));
  assert.ok(!canRunPlannerAction(demo({inventory:'edit'}),'inv-delete'));
  assert.ok(canRunPlannerAction(demo({inventory:'delete'}),'inv-delete'));
});

test('filters resolve table and arrangement demand, and never interpolate untrusted names',()=>{
  const data=demo();
  const plan=inventoryPlan(data);
  const names=filter=>itemList(data,plan,state('shopping',filter)).items.map(r=>r.name);
  assert.ok(names('Arrangement · Woodland centerpiece').includes('Lantern'));
  assert.ok(names('Location · Table 4').includes('AA batteries'));
  assert.deepEqual(names('Supplier · Firefly Home'),['Lantern']);
  assert.deepEqual(names('Status · Wishlist'),['Guest book']);
  plan.items[0].name='<img src=x>';
  assert.doesNotMatch(renderInventory(data,plan,state('items')),/<img src=x>/);
});

test('remaining receipt amount excludes the line being edited and never changes the ledger',()=>{
  const plan={acquisitions:[{id:'lamp',expense_id:'receipt',cost_cents:10000},
    {id:'rose',expense_id:'receipt',cost_cents:5000},{id:'other',expense_id:'cash',cost_cents:400}]};
  const expense=Object.freeze({id:'receipt',agreed_cents:18000});
  assert.equal(receiptBalance(plan,expense),3000);
  assert.equal(receiptBalance(plan,expense,'rose'),8000);
  assert.equal(receiptBalance(plan,{}),null);
});

test('later Budget amendments flag split receipts without changing acquisition history',()=>{
  const data=demo();
  const original=structuredClone(data.inventory);
  const expense=data.expenses.find(e=>data.inventory.some(r=>r.expense_id===e.id));
  expense.agreed_cents=15999;
  const plan=inventoryPlan(data);
  assert.deepEqual(plan.overallocated,[expense]);
  assert.match(renderInventory(data,plan,state('shopping')),/Recorded costs exceed.*Ivory tablecloth.*Linen napkin/);
  assert.deepEqual(data.inventory,original);
  expense.agreed_cents=16000;
  assert.deepEqual(inventoryPlan(data).overallocated,[]);
});

test('F06 ignores inventory changes off-screen only when unrelated grants and data are identical',()=>{
  const data=demo({inventory:'edit'});
  const previous=JSON.stringify(data);
  data.inventory[0].name='Updated';
  assert.ok(inventoryOnlyChange(previous,data));
  data.permissions.inventory='view';
  assert.ok(!inventoryOnlyChange(previous,data));
  assert.ok(!realtimeTables({}).includes('inventory_changes'));
  assert.ok(realtimeTables(demo()).includes('inventory_changes'));
  const path='rpc/save_inventory',body={w:data.wedding.id,changes:{cost_cents:22,expense_id:null}};
  const requiredGrants=scopedSaveRequirements(path,body,data);
  const pending={path,options:{body},requiredGrants};
  assert.deepEqual(requiredGrants,{inventory:'edit',budget:'view'});
  assert.equal(canRetryScopedSave(pending,demo({inventory:'edit',budget:'view'})),true);
  assert.equal(canRetryScopedSave(pending,demo({inventory:'edit'})),false);
});
