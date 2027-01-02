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

test('overview opens the matching shopping queue, including non-purchase receipts',()=>{
  const data=demo();
  const plan=inventoryPlan(data);
  const overview=renderInventory(data,plan,state('overview'));
  const shortcuts=[...overview.matchAll(/data-id="shopping" data-value="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(shortcuts.length,2);
  const [needed,receive]=shortcuts.map(key=>state('shopping',key));
  assert.deepEqual(itemList(data,plan,needed).items.map(i=>i.name),['Lantern']);
  assert.deepEqual(itemList(data,plan,receive).items.map(i=>i.name).sort(),
    ['Easel','Ivory tablecloth','Lantern','Linen napkin']);
  const html=renderInventory(data,plan,{...receive,search:'firefly'});
  assert.match(html,/role="status">1 item</);
  assert.match(html,/3 of 4 received[\s\S]*Receive units[\s\S]*Details & history/);
  assert.equal(html.match(/data-action="inv-receive"/g).length,1);
  assert.doesNotMatch(html,/<h3>Easel/);
  for(const row of plan.acquisitions) row.received=row.quantity;
  const refreshed=inventoryPlan(data);
  const empty=renderInventory(data,refreshed,receive);
  assert.match(empty,/selected>To receive/);
  assert.match(empty,/Nothing left to receive/);
  assert.match(empty,/Clear filters/);
  assert.doesNotMatch(empty,/<article/);
  assert.equal(itemList(data,refreshed,needed).items.length,1);
});

test('similar pending orders use the same record numbers as the complete acquisition history',()=>{
  const data=demo({inventory:'edit'});
  const order={kind:'acquisition',item_id:'i',name:'Purchase · Ribbon',supplier:'Bows',method:'buy',quantity:2};
  data.inventory=[{kind:'item',id:'i',name:'Ribbon'},
    {...order,id:'a',notes:'For chairs'}, {...order,id:'b',received:2}, {...order,id:'c',notes:'For bouquets'}];
  const html=renderInventory(data,inventoryPlan(data),state('shopping'));
  const [receipts,history]=html.split('Details & history');
  assert.match(receipts,/aria-label="Purchase · Ribbon · Record 1"[\s\S]*?data-id="a"/);
  assert.match(receipts,/aria-label="Purchase · Ribbon · Record 3"[\s\S]*?data-id="c"/);
  assert.doesNotMatch(receipts,/Record 2/);
  assert.match(history,/Record 1 · Purchase · Bows[\s\S]*For chairs[\s\S]*Record 3 · Purchase · Bows[\s\S]*For bouquets/);
});

test('overview shortcuts isolate unfinished arrangements and dated outstanding returns',()=>{
  const data=demo();
  const plan=inventoryPlan(data);
  const overview=renderInventory(data,plan,state('overview'));
  assert.match(overview,/data-id="arrangements" data-value="unfinished"/);
  assert.match(overview,/data-id="returns" data-value="upcoming"/);
  const recipes=renderInventory(data,plan,state('arrangements','unfinished'));
  assert.match(recipes,/Woodland centerpiece/);
  assert.doesNotMatch(recipes,/Altar greenery|Head table swag/);
  const returns=()=>renderInventory(data,plan,state('returns','upcoming'));
  assert.equal(returns().match(/Mark complete/g).length,4);
  assert.doesNotMatch(returns(),/Bring home/);
  for(const row of plan.acquisitions) row.done=true;
  assert.match(returns(),/No outstanding return dates/);
});

test('packing separates partial stock from blocked tasks and keeps view-only empty states actionable',()=>{
  const data=demo({inventory:'view'});
  const plan=inventoryPlan(data);
  const ivy=plan.items.find(i=>i.name==='Ivy garland');
  ivy.acquisitions[0].received-=2;
  const html=renderInventory(data,inventoryPlan(data),state('packing'));
  assert.match(html,/Ready to pack[\s\S]*Ivy garland[\s\S]*2 of 4 ready[\s\S]*Waiting on stock or assembly[\s\S]*Finish assembly/);
  assert.doesNotMatch(html,/data-action="inv-(pack|progress)"/);
  data.inventory=[];
  for (const view of ['overview','items','arrangements','returns']) {
    assert.doesNotMatch(renderInventory(data,inventoryPlan(data),state(view)),/Add an? |Choose a breakdown/);
  }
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
