import test from 'node:test';
import assert from 'node:assert/strict';
import { installMock } from './fixture.js';
import { seedInventory, starterCategories } from '../scripts/inventory-demo.mjs';
import { inventoryPlan, validateInventory } from '../docs/inventory.js';
import { inventorySheet } from '../docs/inventory-output.js';
import { summarize } from '../docs/budget.js';

function wedding(second=false) {
  let data;
  const {fetch,WebSocket} = globalThis;
  try {
    installMock(null,{customize:fixture=>{data=fixture;}});
  } finally {
    Object.assign(globalThis,{fetch,WebSocket});
  }
  const budget = summarize(data);
  seedInventory(data,second);
  assert.deepEqual(summarize(data),budget);
  return data;
}

test('woodland reception accounts for finished and packed pieces exactly once',()=>{
  const data = wedding();
  const plan = validateInventory(data);
  const centerpiece = plan.arrangements.find(row=>row.mode==='all');
  assert.deepEqual([centerpiece.required,centerpiece.completed,centerpiece.packed,centerpiece.buildable],[8,3,3,2]);
  const perTable = {'Wooden charger':1,'Moss base':1,'Glass cloche':1,Lantern:1,
    'String lights':2,'Artificial flower stems':6,'Decorative mushrooms':3,'AA batteries':4};
  for (const [name,count] of Object.entries(perTable)) {
    const item = plan.items.find(row=>row.name===name);
    assert.deepEqual([item.required,item.allocated,item.packed,item.unpacked],[8*count,3*count,0,0],name);
  }
  const lamp = plan.items.find(row=>row.name==='Lantern');
  assert.deepEqual([lamp.owned,lamp.ordered,lamp.received,lamp.available,lamp.awaiting,lamp.needed,lamp.free],[2,4,3,5,1,2,2]);
  const cells = plan.items.find(row=>row.name==='AA batteries');
  assert.deepEqual([cells.totalPackages,cells.packages,cells.excess],[3,0,4]);
  // Rewind to before the purchase and assembly to check the shopping list.
  data.inventory = data.inventory.filter(row=>row.item_id!==cells.id && row.target_id!==centerpiece.id);
  data.inventory.find(row=>row.id===centerpiece.id).completed=0;
  const shopping = validateInventory(data).items.find(row=>row.id===cells.id);
  assert.deepEqual([shopping.packages,shopping.excess],[3,4]);
});

test('one table sheet omits other assignments and private information, new tables inherit demand',()=>{
  const data = wedding();
  const plan = inventoryPlan(data);
  const table = data.seating_units.find(t=>t.label==='Garden table');
  const sheet = inventorySheet(data,plan,'setup','table:'+table.id);
  assert.match(sheet,/Garden table/);
  const head=data.seating_units.find(t=>t.label==='Head table');
  assert.doesNotMatch(inventorySheet(data,plan,'setup','table:'+head.id),/outside of the railing/);
  assert.match(sheet,/Switch on both strands/);
  assert.doesNotMatch(sheet,/Table 2|Head table|Altar greenery|patio|\$/);
  data.seating_units.push({...table,id:crypto.randomUUID(),label:'Table 9',position:10});
  const next = inventoryPlan(data);
  assert.equal(next.items.find(row=>row.name==='Lantern').required,9);
  assert.equal(next.arrangements.find(row=>row.mode==='selected').required,1);
  assert.equal(next.items.find(row=>row.name==='Potted fern').required,2);
  assert.match(inventorySheet(data,next,'setup','room:Reception entrance'),/garden cart/);
});

test('two attributed linen charges share an existing receipt and leave budget balances intact',()=>{
  const data = wedding();
  const before = summarize(data);
  const plan = inventoryPlan(data);
  const lines = plan.acquisitions.filter(row=>row.expense_id===data.expenses[0].id);
  assert.deepEqual(lines.map(row=>row.cost_cents),[9000,7000]);
  assert.equal(plan.actual,34200);
  for (const row of lines) row.expense_id=null;
  assert.equal(inventoryPlan(data).actual,plan.actual);
  assert.deepEqual(summarize(data),before);
});

test('second wedding starts with its own starter categories only',()=>{
  const first = wedding(), second = wedding(true);
  assert.deepEqual(second.inventory.map(row=>row.name),starterCategories);
  assert.ok(second.inventory.every(row=>row.kind==='category' && !first.inventory.some(other=>other.id===row.id)));
});
