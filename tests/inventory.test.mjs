import test from "node:test";
import assert from "node:assert/strict";
import { inventoryPlan, validateInventory } from "../docs/inventory.js";

const item = (id, props) => ({ kind: "item", id, name: id, ...props });
const part = (id, quantity = 1) => ({ id, quantity });
const assembly = (id, components, props) => ({ kind: "arrangement", id, name: id, components, ...props });
const order = (item_id, quantity, props) => ({
  kind: "acquisition", id: "order-" + item_id, method: "buy", item_id, quantity, received: quantity, ...props
});
const pack = (target_id, quantity, props) => ({ kind: "packing", id: "box", target_id, quantity, ...props });
const check = (...inventory) => validateInventory({ inventory });
const tables = count => Array.from({ length: count }, (_, i) => ({ event: "reception", id: String(i), label: "Table " + i }));

test("eight centerpieces, partial deliveries, packing and sequential altar reuse", () => {
  const recipe = { charger: 1, moss: 1, cloche: 1, lantern: 1, lights: 2, flowers: 6, mushrooms: 3, batteries: 4 };
  const inventory = [
    ...Object.keys(recipe).map(id => item(id, { pack: id === "batteries" ? 12 : 0 })),
    assembly("centerpiece", Object.entries(recipe).map(([id, n]) => part(id, n)),
      { mode: "all", tables: ["head"], completed: 3 }),
    item("urn"), assembly("altar", [part("urn")], { quantity: 2, location: "Church", move_to: "Entrance" }),
    order("lantern", 2, { method: "owned", id: "owned" }), order("lantern", 4, { received: 3 }),
    ...Object.entries(recipe).filter(([id]) => id !== "lantern").map(([id, n]) => order(id, id === "batteries" ? 36 : n * 8)),
    pack("centerpiece", 2)
  ];
  const data = { inventory, seating_units: [...tables(8), { event: "reception", id: "head" }] };
  const before = structuredClone(data);
  const { items, arrangements: [centerpiece, altar] } = validateInventory(data);
  assert.deepEqual(data, before);
  assert.deepEqual(items.map(row => row.required), [8, 8, 8, 8, 16, 48, 24, 32, 2]);
  assert.deepEqual(items.map(row => row.allocated), [3, 3, 3, 3, 6, 18, 9, 12, 0]);
  assert.ok(items.every(row => row.unpacked === 0));
  const { owned, ordered, received, awaiting, available, needed, free } = items[3];
  assert.deepEqual([owned, ordered, received, awaiting, available, needed, free], [2, 4, 3, 1, 5, 2, 2]);
  assert.deepEqual([items[7].totalPackages, items[7].excess], [3, 4]);
  assert.deepEqual([centerpiece.remaining, centerpiece.buildable, centerpiece.unpacked], [5, 2, 6]);
  assert.deepEqual(centerpiece.missing, [{ id: "lantern", name: "lantern", quantity: 3 }]);
  assert.deepEqual(altar.placements, [{ id: null, label: "Church", quantity: 2 }]);
  data.seating_units.push(...tables(9).slice(-1));
  assert.equal(validateInventory(data).items[3].required, 9);
});

test("selected tables replace manual counts, ignore duplicates and stale IDs, and support hidden seating", () => {
  const row = assembly("display", [], { quantity: 10, mode: "selected", tables: ["1", "1", "old", "ceremony"] });
  const seating_units = [...tables(3), { id: "ceremony", event: "ceremony" }];
  const plan = inventoryPlan({ inventory: [row], seating_units });
  assert.deepEqual(plan.arrangements[0].placements, [{ id: "1", label: "Table 1", quantity: 1 }]);
  assert.equal(plan.arrangements[0].required, 1);
  assert.equal(check({ ...row, table_count: 3, tables: undefined }).arrangements[0].required, 3);
  assert.equal(check({ ...row, mode: "manual" }).arrangements[0].required, 10);
});

test("shared subassemblies aggregate demand once and reserve finished components", () => {
  const flower = item("flower", { quantity: 1, spare: 2 });
  const bunch = assembly("bunch", [part("flower", 3)], { completed: 4 });
  const arch = assembly("arch", [part("bunch", 2), part("flower")], { quantity: 3, completed: 1 });
  const stand = assembly("stand", [part("bunch")], { quantity: 2, completed: 1 });
  const { items: [stems], arrangements: [bundle] } = check(
    flower, bunch, arch, stand, order("flower", 20), pack("flower", 1)
  );
  assert.deepEqual([bundle.required, bundle.allocated, bundle.free, bundle.unpacked], [8, 3, 1, 0]);
  assert.deepEqual([stems.required, stems.allocated, stems.free, stems.unpacked], [30, 13, 6, 2]);
  assert.deepEqual(stems.sources.map(source => source.quantity), [3, 24]);
  assert.throws(() => check(arch, { ...bunch, components: [part("arch")] }, flower), /circular/);
  assert.throws(() => check(assembly("loop", [part("loop")])), /circular/);
});

test("a receipt with two lines contributes only net line costs and estimates round per item", () => {
  const receipt = { expense_id: "existing" };
  const plan = check(
    item("ribbon", { unit_cents: 101, quantity: 1.5 }), order("ribbon", 1, { ...receipt, cost_cents: 110 }),
    item("AA", { pack: 12, quantity: 32, unit_cents: 25 }), order("AA", 12, { ...receipt, cost_cents: 290 }),
    item("venue", { quantity: 3, method: "provided", unit_cents: 1000 }),
    item("idea", { quantity: 3, spare: 2, wishlist: true, unit_cents: 500 })
  );
  assert.deepEqual([plan.actual, plan.estimated, plan.remaining], [400, 1052, 651]);
  assert.deepEqual(plan.items.map(row => row.needed), [0.5, 20, 3, 0]);
  assert.deepEqual([plan.items[1].packages, plan.items[1].excess], [2, 4]);
  assert.equal(check(item("wax", { pack: 0.1, quantity: 0.3 })).items[0].packages, 3);
});

test("damaged and returned stock reduce usable supply, pending loans count only toward coverage", () => {
  const plan = check(item("chair", { quantity: 12 }),
    order("chair", 9, { damaged: 2, returned: 1 }),
    order("chair", 4, { id: "loan", method: "borrow", received: 2 }));
  const { available, covered, needed, awaiting } = plan.items[0];
  assert.deepEqual([available, covered, needed, awaiting], [8, 10, 2, 0]);
});

test("physical constraints survive plan reductions, split packing and competing assemblies", () => {
  const stock = [item("wire"), order("wire", 0.3)];
  const wreath = assembly("wreath", [part("wire", 0.1)], { quantity: 1, completed: 3 });
  const plan = check(...stock, wreath, pack("wreath", 2));
  assert.equal(plan.arrangements[0].remaining, 0);
  assert.equal(plan.items[0].free, 0);
  assert.throws(() => check(...stock, wreath, { ...wreath, id: "second" }), /Not enough/);
  assert.throws(() => check(...stock, wreath, pack("wire", 0.1)), /Not enough/);
  assert.throws(() => check(...stock, pack("wire", 0.2), pack("wire", 0.2, { id: "other" })), /Not enough/);
  assert.throws(() => check(...stock, { ...wreath, completed: -1 }), /completed/);
  assert.throws(() => check(...stock, pack("wire", -1)), /quantity/);
  assert.throws(() => check(item("wire"), order("wire", 2, { received: 3 })), /Received/);
  assert.throws(() => check(item("wire"), order("wire", 2, { returned: 2, damaged: 1 })), /Damaged/);
  assert.throws(() => check(...stock, assembly("empty", [part("wire", 0)])), /positive/);
});
