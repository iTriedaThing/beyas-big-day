// The planner and local server both derive these figures from one wedding snapshot.
// Quantities have up to three decimal places. Compare scaled integers at boundaries
// such as 0.3 / 0.1, and round currency once per item.
const milli = value => Math.round(value * 1000);
const qty = value => milli(value) / 1000;
const cost = (units, cents = 0) => Math.round(milli(units) * cents / 1000);
const packs = (units, size) => size ? Math.ceil(milli(units) / milli(size)) : 0;
const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);

function placementsFor(row, reception) {
  if (row.kind === "arrangement" && ["all", "selected"].includes(row.mode)) {
    if (!reception || (!Array.isArray(row.tables) && row.table_count != null)) {
      return row.table_count ? [{ id: null, label: "Reception tables", quantity: row.table_count }] : [];
    }
    const listed = new Set(row.tables);
    return reception.filter(table => listed.has(table.id) === (row.mode === "selected"))
      .map(({ id, label }) => ({ id, label, quantity: 1 }));
  }
  return row.location && !row.wishlist && row.quantity
    ? [{ id: null, label: row.location, quantity: row.quantity }] : [];
}

// Visit parents before their subassemblies so shared descendants receive demand
// from every path before their own components are calculated.
function propagate(arrangements, targets) {
  const parents = new Map(arrangements.map(row => [row.id, 0]));
  for (const parent of arrangements) {
    const seen = new Set();
    for (const part of parent.components) {
      if (!targets.has(part.id)) throw new Error(`Choose an active component for ${parent.name}.`);
      if (seen.has(part.id)) throw new Error(`Combine duplicate components in ${parent.name}.`);
      seen.add(part.id);
      if (parents.has(part.id)) parents.set(part.id, parents.get(part.id) + 1);
    }
  }
  const queue = arrangements.filter(row => !parents.get(row.id));
  for (const parent of queue) {
    for (const part of parent.components) {
      const child = targets.get(part.id);
      const quantity = qty(parent.required * part.quantity);
      child.sources.push({ id: parent.id, name: parent.name, quantity });
      child.required = qty(child.required + quantity);
      child.allocated = qty(child.allocated + parent.completed * part.quantity);
      if (parents.has(child.id)) {
        parents.set(child.id, parents.get(child.id) - 1);
        if (!parents.get(child.id)) queue.push(child);
      }
    }
  }
  if (queue.length !== arrangements.length) throw new Error("Remove the circular arrangement link.");
}

function procurement(item) {
  const rows = item.acquisitions;
  const purchases = rows.filter(row => row.method === "buy");
  item.owned = qty(sum(rows.filter(row => row.method === "owned"), "received"));
  item.ordered = qty(sum(purchases, "quantity"));
  item.received = qty(sum(purchases, "received"));
  item.awaiting = qty(item.ordered - item.received);
  item.confirmed = qty(sum(rows.filter(row => ["rent","borrow"].includes(row.method)), "quantity"));
  item.inTransit = qty(sum(rows,"quantity") - sum(rows,"received"));
  const unavailable = sum(rows, "damaged") + sum(rows, "returned");
  item.available = qty(sum(rows, "received") - unavailable);
  item.covered = qty(sum(rows, "quantity") - unavailable);
  item.needed = Math.max(0, qty(item.required - item.covered));
  item.totalPackages = packs(item.required, item.pack);
  item.packages = packs(item.needed, item.pack);
  const projected = item.pack ? qty(item.packages * item.pack) : item.needed;
  item.suggested = projected;
  item.excess = qty(item.covered + projected - item.required);
  const price = item.method === "provided" ? 0 : item.unit_cents;
  item.estimate = cost(projected, price);
  item.estimated = cost(item.pack ? item.totalPackages * item.pack : item.required, price);
  // An expense link identifies the receipt. Only its attributed line costs count.
  item.actual = sum(rows, "cost_cents");
}

// A link apportions a receipt. Reuse only the balance left by its other lines.
export function receiptBalance(plan, expense, currentId) {
  if (expense?.agreed_cents == null) return null;
  return expense.agreed_cents - sum(plan.acquisitions.filter(a =>
    a.expense_id === expense.id && a.id !== currentId), "cost_cents");
}

export function inventoryPlan(data) {
  const records = data.inventory ?? [];
  const ofKind = kind => records.filter(row => row.kind === kind);
  const reception = data.seating_units?.filter(table => table.event === "reception");
  function initialize(row) {
    const placements = placementsFor(row, reception);
    const standalone = ["all", "selected"].includes(row.mode) ? sum(placements, "quantity") : row.quantity ?? 0;
    const required = row.wishlist ? 0 : qty(standalone + (row.spare ?? 0));
    return { ...row, placements, sources: [], required, allocated: 0, packed: 0, unpacked: required };
  }
  const items = ofKind("item").map(row => ({ ...initialize(row), acquisitions: [] }));
  const arrangements = ofKind("arrangement").map(row => ({
    ...initialize(row), components: row.components ?? [], completed: row.completed ?? 0, available: row.completed ?? 0
  }));
  const targets = new Map([...items, ...arrangements].map(row => [row.id, row]));
  const acquisitions = ofKind("acquisition");
  // A later Budget amendment can lower a receipt below its earlier allocations.
  // Surface the conflict without changing the ledger or rewriting the line costs.
  const attributed = new Map();
  for (const line of acquisitions) if (line.expense_id) {
    attributed.set(line.expense_id, (attributed.get(line.expense_id) ?? 0) + (line.cost_cents ?? 0));
  }
  const overallocated = (data.expenses ?? []).filter(expense =>
    expense.agreed_cents != null && attributed.get(expense.id) > expense.agreed_cents);
  const packing = ofKind("packing").filter(r => !r.released);
  const released = ofKind("packing").filter(r => r.released);
  for (const row of acquisitions) {
    const item = targets.get(row.item_id);
    if (!item?.acquisitions) throw new Error("Choose an active item for this acquisition.");
    item.acquisitions.push(row);
  }
  for (const row of packing) {
    const target = targets.get(row.target_id);
    if (!target) throw new Error("Choose an active item or arrangement to pack.");
    target.packed = qty(target.packed + row.quantity);
  }
  propagate(arrangements, targets);
  for (const item of items) procurement(item);
  for (const row of targets.values()) {
    row.free = qty(row.available - row.allocated - row.packed);
    // Only independent demand travels separately, including intentional spares.
    row.unpacked = Math.max(0, qty(row.unpacked - row.packed));
    row.packNow = Math.min(row.free, row.unpacked);
  }
  for (const row of arrangements) {
    row.remaining = Math.max(0, row.required - row.completed);
    row.buildable = row.remaining;
    row.missing = [];
    for (const part of row.components) {
      const { free, name, id } = targets.get(part.id);
      row.buildable = Math.min(row.buildable, Math.floor(milli(Math.max(0, free)) / milli(part.quantity)));
      const quantity = qty(row.remaining * part.quantity - free);
      if (quantity > 0) row.missing.push({ id, name, quantity });
    }
  }
  return {
    items, arrangements, acquisitions, packing, released, overallocated, containers: ofKind("container"),
    categories: ofKind("category").sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    actual: sum(items, "actual"), estimated: sum(items, "estimated"), remaining: sum(items, "estimate")
  };
}

function checkNumber(value, label, integer = false, positive = false) {
  if (!Number.isSafeInteger(milli(value)) || qty(value) !== value || value < 0 ||
      (integer && !Number.isInteger(value)) || (positive && !value)) {
    throw new Error(`${label} must be ${positive ? "positive" : "zero or more"}${integer ? " in whole units" : " with up to three decimal places"}.`);
  }
}

export function validateInventory(data) {
  const records = data.inventory ?? [];
  const byId = new Map(records.map(row => [row.id, row]));
  if (byId.size !== records.length) throw new Error("Duplicate inventory record.");
  for (const row of records) {
    for (const field of ["quantity", "received", "damaged", "returned", "spare", "pack", "completed", "minutes", "unit_cents", "cost_cents"]) {
      if (row[field] != null) checkNumber(row[field], field, row.kind === "arrangement" || field.endsWith("_cents"));
    }
    if (row.kind === "acquisition") {
      checkNumber(row.quantity, "Acquisition quantity", false, true);
      if ((row.received ?? 0) > row.quantity) throw new Error("Received quantity exceeds acquisition quantity.");
      if (qty((row.damaged ?? 0) + (row.returned ?? 0)) > (row.received ?? 0)) {
        throw new Error("Damaged and returned quantities cannot exceed the amount received.");
      }
    }
    if (row.kind === "arrangement") {
      for (const part of row.components ?? []) {
        checkNumber(part.quantity, "Component quantity", byId.get(part.id)?.kind === "arrangement", true);
      }
    }
    if (row.kind === "packing") {
      checkNumber(row.quantity, "Packed quantity", byId.get(row.target_id)?.kind === "arrangement", true);
      if (row.container_id && byId.get(row.container_id)?.kind !== "container") throw new Error("Choose an active container.");
    }
  }
  const plan = inventoryPlan(data);
  for (const row of [...plan.items, ...plan.arrangements]) {
    checkNumber(row.required, "Total required");
    if (row.free < 0) throw new Error(`Not enough ${row.name} available. Check completed assemblies and packed quantities.`);
  }
  return plan;
}
