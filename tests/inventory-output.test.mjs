import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryPlan } from '../docs/inventory.js';
import { inventorySheet, inventoryScopes, inventoryCsv } from '../docs/inventory-output.js';

const data = {
  wedding: { name: 'A & B', wedding_date: '2030-06-12', currency: 'USD' },
  seating_units: ['1','2','3'].map(id => ({id, event:'reception', label:'Table ' + id})),
  inventory: [
    {kind:'item', id:'i', name:'<Rose>', unit:'stems', notes:'private', supplier:'wholesale', unit_cents:9384, pack:4},
    {kind:'item', id:'j', name:' =1+2', quantity:3, wishlist:true},
    {kind:'arrangement', id:'a', name:'Vase', quantity:88, mode:'all', tables:['3'], location:'Hall', move_to:'Lobby',
      photo_path:'a" src="bad', setup:'<script>', components:[{id:'i', quantity:3}], completed:1},
    {kind:'arrangement', id:'b', name:'Other', mode:'selected', tables:['3']},
    {kind:'arrangement', id:'c', name:'Stale', mode:'selected', tables:[], quantity:2},
    {kind:'container', id:'box', name:'@Box, "A"', person:'Mia', status:'loaded'},
    {kind:'packing', target_id:'a', quantity:1, container_id:'box'},
    {kind:'acquisition', item_id:'i', quantity:1, method:'rent', received:1, return_on:'2030-06-14', cost_cents:6578},
    {kind:'acquisition', item_id:'i', quantity:2, method:'borrow', received:2, return_instructions:'At gate', done:true}
  ]
};
const plan = inventoryPlan(data);
const setup = scope => inventorySheet(data, plan, 'setup', scope);
const checks = html => html.match(/class="sheet-check"/g)?.length;

test('table instructions contain the local recipe and safely escaped helper information', () => {
  const html = setup('table:1');
  assert.equal(checks(html), 2);
  for (const detail of ['A &amp; B','2030-06-12','Hall','Table 1','Vase','3 stems &lt;Rose&gt;','&lt;script&gt;','data-inventory-photo="a&quot;','@Box','Lobby']) {
    assert.ok(html.includes(detail), detail);
  }
  assert.doesNotMatch(html, /private|wholesale|9384|6578|<script>| src="|Other|Table 2|88/);
});

test('matching tables, rooms, event and arrangement scopes are derived from placements', () => {
  const keys = inventoryScopes(plan).map(([key]) => key);
  assert.equal(keys[0], '');
  for (const key of ['group:a','arrangement:a','room:Hall','room:Lobby']) {
    assert.ok(keys.includes(key));
    assert.equal(checks(setup(key)), 4);
    assert.doesNotMatch(setup(key), /Table 3/);
  }
  assert.equal(checks(setup('event:Reception')), 5);
  assert.equal(checks(setup()), 5);
  assert.doesNotMatch(setup(), /Stale|1\+2/);
  assert.doesNotMatch(setup('table:missing'), /Vase/);
});

test('rental and loan checklists retain deadlines and completion without costs', () => {
  const html = inventorySheet(data, plan, 'breakdown');
  assert.equal(checks(html), 2);
  assert.match(html, /Rental.*2030-06-14.*✓.*Loan.*At gate/s);
  assert.doesNotMatch(html, /6578|private/);
});

test('shopping print and CSV use the same filtered rows and protect formulas', () => {
  const shopping = plan.items.slice(1);
  const html = inventorySheet(data, plan, 'shopping', '', shopping);
  const csv = inventoryCsv(plan, 'shopping', shopping);
  assert.match(csv, /"' =1\+2"/);
  assert.doesNotMatch(html + csv, /Rose|estimated_remaining_cents/);
  assert.equal(checks(html), 1);
  assert.match(inventoryCsv(plan,'shopping'), /"37536"/);
});

test('shopping print and CSV count all open receipts while keeping purchase totals distinct', () => {
  const mixed = inventoryPlan({inventory:[
    {kind:'item',id:'r',name:'Ribbon',unit:'yard'},
    {kind:'acquisition',item_id:'r',method:'buy',quantity:2,received:1},
    {kind:'acquisition',item_id:'r',method:'borrow',quantity:3,received:0.5}
  ]});
  assert.match(inventorySheet(data,mixed,'shopping'), /To receive<\/b> 3\.5 yards/);
  const csv = inventoryCsv(mixed,'shopping');
  assert.match(csv, /"to_receive"/);
  assert.match(csv, /"yard","0","","1",.*"3\.5"/);
});

test('packing includes loose demand and loaded containers without duplicating components', () => {
  const html = inventorySheet(data, plan, 'packing');
  const csv = inventoryCsv(plan, 'packing');
  assert.equal(checks(html), 3);
  assert.match(csv, /"'@Box, ""A""","loaded","Table 1, Table 2","Mia"/);
  assert.match(csv, /"Vase","1","","","unpacked"/);
  assert.doesNotMatch(html + csv, /Rose|private|wholesale/);
});

test('hidden table assignments use the permitted count and no table identities', () => {
  const hidden = inventoryPlan({ inventory: [
    {kind:'arrangement', id:'a', name:'Vase', mode:'selected', table_count:3, components:[{id:'i', quantity:0.3}]},
    {kind:'item', id:'i', name:'Ribbon', unit:'m'}
  ] });
  const html = inventorySheet(data, hidden, 'setup');
  assert.match(html, /Reception tables · Vase · Qty 3/);
  assert.match(html, /0.9 m Ribbon/);
  assert.doesNotMatch(html, /Table 1/);
  assert.ok(!inventoryScopes(hidden).some(([key]) => key.startsWith('table:')));
});
