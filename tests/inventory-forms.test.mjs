import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryForm } from '../docs/inventory-forms.js';
import { inventoryPlan } from '../docs/inventory.js';

const data = {
  shared: true, permissions: { budget: 'view', seating: 'view', vendors: 'view' },
  wedding: { currency: 'USD' }, expenses: [{ id: 'e', title: 'Shop receipt' }], vendors: [{ id: 'v', name: 'Florist' }],
  seating_units: [{ id: 't', label: 'Head table', event: 'reception' }, { id: 's', label: 'Aisle', event: 'ceremony' }],
  inventory: [
    { id: 'i', kind: 'item', name: '<Flowers>', unit: 'stem' },
    { id: 'a', kind: 'arrangement', name: 'Bouquet', components: [{ id: 'i', quantity: 2 }] },
    { id: 'c', kind: 'container', name: 'Crate' }
  ]
};
const plan = inventoryPlan(data);
const form = (row, permissions = data.permissions) => inventoryForm({ ...data, permissions }, plan, row);

test('item controls support partial units, exact cents and vendor links', () => {
  const { fields, changes } = form({ kind: 'item', unit_cents: 1234 });
  assert.match(fields, /12\.34/);
  assert.match(fields, /Florist/);
  assert.deepEqual(changes({ name: '  Ribbon ', unit_cents: '3.07', vendor_id: 'v', quantity: '0.5', category_id: '' }), {
    name: 'Ribbon', unit_cents: 307, vendor_id: 'v', category_id: null, quantity: 0.5, wishlist: false, done: false
  });
  assert.throws(() => changes({ name: ' ' }), /name/);
  assert.throws(() => changes({ unit_cents: '3.007' }), /decimal/);
});

test('restricted members never submit protected fields, even when those controls are forged', () => {
  for (const kind of ['acquisition', 'item', 'arrangement']) {
    const { fields, changes } = form({ kind, mode: 'all', table_count: 4, completed: 3 }, {});
    assert.doesNotMatch(fields, /Shop receipt|Florist|Head table|name="(unit_cents|cost_cents|mode|expense_id|vendor_id|part_0|table_0)"/);
    if (kind === 'arrangement') assert.doesNotMatch(fields, /name="quantity"/);
    const patch = changes({
      name: 'Decoration', item_id: 'i', method: 'buy', unit_cents: '123', cost_cents: '100',
      expense_id: 'e', vendor_id: 'v', mode: 'manual', part_0: '7', table_0: 'on'
    });
    for (const key of ['mode', 'tables', 'expense_id', 'vendor_id', 'unit_cents', 'cost_cents', 'components']) {
      assert.ok(!Object.hasOwn(patch, key));
    }
  }
});

test('arrangement edits keep manual and table counts distinct and lock completed recipes', () => {
  const { fields, changes } = form(data.inventory[1]);
  assert.match(fields, /&lt;Flowers&gt;/);
  assert.doesNotMatch(fields, /<Flowers>|Aisle|name="part_1"/);
  const patch = changes({ mode: 'all', quantity: '5', table_0: 'on', part_0: '3', used_0: 'on' });
  assert.deepEqual(patch.tables, ['t']);
  assert.ok(!Object.hasOwn(patch, 'quantity'));
  assert.deepEqual(patch.components, [{ id: 'i', quantity: 3, consumed: true }]);
  assert.deepEqual(changes({ mode: 'manual', quantity: '2', table_0: 'on' }).tables, []);
  const locked = form({ ...data.inventory[1], completed: 1 });
  assert.doesNotMatch(locked.fields, /name="part_0"/);
  assert.ok(!Object.hasOwn(locked.changes({ part_0: '3' }), 'components'));
});

test('acquisition and packing derive names, retain optional links and clear dates', () => {
  const order = form({ kind: 'acquisition', item_id: 'i', method: 'buy' });
  assert.match(order.fields, /Shop receipt/);
  const patch = order.changes({ item_id: 'i', method: 'buy', cost_cents: '10.20', expense_id: 'e', return_on: '', received: '1' });
  assert.deepEqual(patch, { item_id: 'i', method: 'buy', cost_cents: 1020, expense_id: 'e',
    return_on: null, received: 1, done: false, name: 'Purchase · <Flowers>' });
  const packing = form({ kind: 'packing', target_id: 'a' });
  assert.match(packing.fields, /Crate/);
  assert.deepEqual(packing.changes({ target_id: 'a', container_id: '', quantity: '2' }), {
    name: 'Packed · Bouquet', target_id: 'a', container_id: null, quantity: 2
  });
});

test('simple editors allow only relevant keys', () => {
  assert.deepEqual(form({ kind: 'category' }).changes({ name: ' Lights ', position: '1', status: 'ready' }),
    { name: 'Lights', position: 1 });
  assert.deepEqual(form({ kind: 'container' }).changes({ name: ' Box ', person: 'Iris', status: 'loaded', position: '2' }),
    { name: 'Box', person: 'Iris', status: 'loaded' });
});

test('packing offers available stock and credits the current reservation only on edit', () => {
  const line = {kind:'packing',id:'p',target_id:'i',quantity:0.3};
  const snapshot = {...data,inventory:[...data.inventory,line,
    {kind:'acquisition',item_id:'i',quantity:0.3,received:0.3,method:'buy'}]};
  const current = inventoryPlan(snapshot);
  const editor = row => inventoryForm(snapshot,current,row).fields;
  assert.doesNotMatch(editor({kind:'packing'}),/Flowers|Bouquet/);
  assert.match(editor(line),/0\.3 available \(stem\)/);
  assert.doesNotMatch(editor({...line,released:true}),/0\.3 available/);
});
