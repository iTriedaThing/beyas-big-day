import { csv, money } from './budget.js';
import { escapeHTML as esc } from './ui.js';

const targets = plan => [...plan.arrangements, ...plan.items];
const join = (...parts) => parts.filter(Boolean).join(' · ');
const amount = (row, n) => {
  const count = Number(n.toFixed(3));
  const unit = count !== 1 && ['stem','strand','set','pack','yard','roll'].includes(row.unit) ? row.unit + 's' : row.unit;
  return unit && unit !== 'each' ? count + ' ' + unit : String(count);
};
const line = (label, text) => text ? `<p><b>${label}</b> ${esc(text)}</p>` : '';
const photo = row => row.photo_path ? `<img data-inventory-photo="${esc(row.photo_path)}" alt="Reference for ${esc(row.name)}">` : '';
const check = done => `<span class="sheet-check">${done ? '✓' : ''}</span>`;
const card = (title, body, done = false) => `<article><h3>${check(done)}${esc(title)}</h3>${body}</article>`;
const returnDetails = row => line('Return by', row.return_on) + line('Return instructions', row.return_instructions);
const movement = row => row.move_to ? line('Move to', join(row.move_to, row.move_when, row.move_person)) + line('Moving instructions', row.move_instructions) : '';

function placements(plan) {
  return targets(plan).flatMap(row => {
    if (row.wishlist) return [];
    const places = row.placements.length || ['selected','all'].includes(row.mode) ? row.placements : [{ quantity: row.quantity }];
    return places.filter(p => p.quantity > 0).map(p => ({
      row, table: p.id, label: p.label, quantity: p.quantity,
      event: row.event || (p.id || row.table_count ? 'Reception' : '')
    }));
  });
}

// Tables belong together only when the entire set of setup tasks matches.
function setupGroups(plan) {
  const entries = placements(plan);
  const scopes = new Map([['', 'Entire wedding']]);
  const tables = new Map();
  for (const entry of entries) {
    const { row, table, label, event } = entry;
    entry.keys = [''];
    function add(key, title) {
      entry.keys.push(key);
      scopes.set(key, title);
    }
    if (table) {
      add('table:' + table, /^table\b/i.test(label) ? label : 'Table · ' + label);
      if (!tables.has(table)) tables.set(table, []);
      tables.get(table).push(entry);
    }
    if (row.kind === 'arrangement') add('arrangement:' + row.id, 'Arrangement · ' + row.name);
    for (const room of [row.location, row.move_to]) if (room) add('room:' + room, 'Room · ' + room);
    if (event) add('event:' + event, 'Event · ' + event);
  }
  const groups = new Map();
  for (const tasks of tables.values()) {
    const key = 'group:' + tasks.map(task => task.row.id).join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tasks);
  }
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    scopes.set(key, 'Matching tables · ' + group.map(tasks => tasks[0].label).join(', '));
    for (const tasks of group) for (const task of tasks) task.keys.push(key);
  }
  return { scopes, entries };
}

export function inventoryScopes(plan) {
  return [...setupGroups(plan).scopes];
}

function setup(plan, scope) {
  const { scopes, entries } = setupGroups(plan);
  const records = new Map(targets(plan).map(row => [row.id, row]));
  const boxes = new Map(plan.containers.map(box => [box.id, box.name]));
  const sources = new Map();
  for (const pack of plan.packing) {
    if (!sources.has(pack.target_id)) sources.set(pack.target_id, new Set());
    sources.get(pack.target_id).add(boxes.get(pack.container_id) || 'Loose');
  }
  function instructions(row, quantity, parents = []) {
    const children = (row.components || []).map(component => {
      const child = records.get(component.id);
      if (!child || parents.includes(child.id)) return '';
      const count = component.quantity * quantity;
      return `<li>${check(false)}${esc(amount(child, count))} ${esc(child.name)}${component.consumed ? ' (used in assembly)' : ''}
        ${instructions(child, count, [...parents, row.id])}</li>`;
    }).join('');
    // The same piece can also have a standalone placement elsewhere.
    // Its transport, move and setup tasks only belong to that placement.
    const nested = parents.length > 0;
    return photo(row) + (nested ? '' : line('Packed in', [...(sources.get(row.id) || [])].join(', ')) +
      line('Responsible', row.person)) + line('Handling', row.handling) +
      (children ? `<ul>${children}</ul>` : '') + line('Assembly', row.assembly) +
      (nested ? '' : line('Setup', row.setup) + movement(row) + line('Breakdown', row.breakdown) + returnDetails(row));
  }
  const cards = entries.filter(entry => entry.keys.includes(scope)).map(({row, label, event, quantity}) => {
    const place = join(event, row.location !== label && row.location, label);
    return card(join(place, row.name, 'Qty ' + amount(row, quantity)), instructions(row, quantity));
  });
  return { title: 'Setup · ' + (scopes.get(scope) || 'Unavailable selection'), cards };
}

function breakdown(plan) {
  const cards = targets(plan).filter(row => row.breakdown || row.return_on || row.return_instructions).map(row =>
    card(join(row.name, row.breakdown), (row.required ? line('Quantity', amount(row, row.required)) : '') +
      line('Collect from', row.move_to || row.placements.map(p => p.label).join(', ') || row.location) +
      line('Responsible', row.person) + line('Handling', row.handling) + returnDetails(row), row.done));
  for (const acquisition of plan.acquisitions) {
    if (!['rent','borrow'].includes(acquisition.method) && !acquisition.return_on && !acquisition.return_instructions) continue;
    const item = plan.items.find(row => row.id === acquisition.item_id);
    if (!item) continue;
    const action = acquisition.method === 'rent' ? 'Rental' : acquisition.method === 'borrow' ? 'Loan' : 'Return';
    cards.push(card(join(action, item.name, acquisition.supplier || item.supplier),
      line('Quantity', amount(item, acquisition.quantity)) + line('Already returned', amount(item, acquisition.returned || 0)) +
      line('Responsible', acquisition.person || item.person) + returnDetails(acquisition), acquisition.done));
  }
  return cards;
}

function packingRows(plan) {
  const records = new Map(targets(plan).map(row => [row.id, row]));
  const boxes = new Map(plan.containers.map(box => [box.id, box]));
  const rows = [];
  for (const row of records.values()) if (row.unpacked > 0) rows.push({row, quantity: row.unpacked});
  for (const pack of plan.packing) {
    const row = records.get(pack.target_id);
    if (row) rows.push({row, quantity: pack.quantity, packed: true, box: boxes.get(pack.container_id)});
  }
  return rows.map(({row, quantity, packed, box}) => ({
    row, quantity, packed, container: packed ? box?.name || 'Loose' : '', status: packed ? box?.status || 'packed' : 'unpacked',
    destination: box?.location || row.placements.map(p => p.label).join(', ') || row.location,
    person: box?.person || row.person, handling: join(box?.handling, row.handling)
  }));
}

function shoppingCard(item, currency) {
  return card(join(item.name, item.method, item.supplier), photo(item) +
    line('Still needed', amount(item, item.needed)) +
    (item.inTransit ? line('To receive', amount(item, item.inTransit)) : '') +
    (item.pack ? line('Packages', item.packages + ' × ' + amount(item, item.pack)) : '') +
    (item.unit_cents != null ? line('Estimated remaining', money(item.estimate, currency)) : '') +
    line('Details', join(item.color, item.size, item.description)) + line('Responsible', item.person) + line('Product', item.url));
}

export function inventorySheet(data, plan, type, scope = '', shopping = plan.items) {
  let title, cards;
  switch (type) {
    case 'setup': ({title, cards} = setup(plan, scope)); break;
    case 'breakdown':
      title = 'Breakdown & returns';
      cards = breakdown(plan);
      break;
    case 'shopping':
      title = 'Shopping list';
      cards = shopping.map(item => shoppingCard(item, data.wedding.currency || 'USD'));
      break;
    case 'packing':
      title = 'Packing checklist';
      cards = packingRows(plan).map(({row, quantity, packed, container, status, destination, person, handling}) =>
        card(join(row.name, 'Qty ' + amount(row, quantity), container, status), line('Destination', destination) +
          line('Transport', person) + line('Handling', handling) + line('Collect from', row.storage), packed));
      break;
    default: throw new Error('Unknown inventory sheet');
  }
  return `<div class="inventory-sheet sheet-${type}"><p>${esc(join(data.wedding.name, data.wedding.wedding_date))}</p>
    <h2>${esc(title)}</h2>${cards.join('') || '<p>No matching tasks.</p>'}</div>`;
}

export function inventoryCsv(plan, type, shopping = plan.items) {
  if (type === 'shopping') {
    const prices = shopping.some(item => item.unit_cents != null);
    return csv([['item','category','method','supplier','needed','unit','packages','units_per_package','awaiting','responsible','color','size','description','product_url',...(prices ? ['estimated_remaining_cents'] : []),'to_receive'],
      ...shopping.map(item => [item.name, plan.categories.find(category => category.id === item.category_id)?.name,
        item.method, item.supplier, item.needed, item.unit, item.packages, item.pack, item.awaiting, item.person,
        item.color, item.size, item.description, item.url, ...(prices ? [item.unit_cents == null ? null : item.estimate] : []),item.inTransit])]);
  }
  if (type === 'packing') {
    return csv([['name','quantity','unit','container','status','destination','transport','handling','storage'],
      ...packingRows(plan).map(({row, quantity, container, status, destination, person, handling}) =>
        [row.name, quantity, row.unit, container, status, destination, person, handling, row.storage])]);
  }
  throw new Error('Unknown inventory export');
}
