import { input, textarea, select, escapeHTML as esc } from './ui.js';
import { canViewFeature } from './permissions.js';
import { receiptBalance } from './inventory.js';
import { cents, money } from './budget.js';

const methods = [
  ['buy', 'Purchase'], ['owned', 'Already owned'], ['rent', 'Rental'],
  ['borrow', 'Loan'], ['make', 'Handmade'], ['provided', 'Venue or vendor provides']
];
const details = (title, body) => `<details class="inv-fields"><summary>${title}</summary>${body}</details>`;
const note = text => `<p class="muted">${text}</p>`;
const checkbox = (key, label, checked) =>
  `<label class="check-label"><input type="checkbox" name="${key}" value="on" ${checked ? 'checked' : ''}> <span>${esc(label)}</span></label>`;
const options = rows => rows.map(r => [r.id, r.name ?? r.title]);
const number = (key, label, value, whole = false, required = false) => input(key, label, value, 'number',
  `max="${key.startsWith('part_') ? 1000000 : 1000000000}" step="${whole ? 1 : 0.001}" min="${required ? (whole ? 1 : 0.001) : 0}" ${required ? 'required' : ''}`);

// Register parsers only for fields shown to this member. The server merges the
// resulting patch with the stored record and checks permissions independently.
export function inventoryForm(data, plan, row) {
  const budget = canViewFeature(data, 'budget');
  const seating = canViewFeature(data, 'seating');
  const targets = [...plan.items, ...plan.arrangements];
  const parsers = new Map();
  const read = (key, parse = value => value.trim()) => parsers.set(key, parse);
  const text = (key, label, fallback = '', type = 'text', extra = '') => {
    read(key);
    return input(key, label, row[key] ?? fallback, type, extra || 'maxlength="4000"');
  };
  const area = (key, label) => {
    read(key);
    return textarea(key, label, row[key]);
  };
  const date = (key, label) => {
    read(key, value => value || null);
    return input(key, label, row[key], 'date');
  };
  const check = (key, label) => {
    read(key, Boolean);
    return checkbox(key, label, row[key]);
  };
  const amount = (key, label, fallback = '', whole = false, required = false) => {
    read(key, Number);
    return number(key, label, row[key] ?? fallback, whole, required);
  };
  const price = (key, label) => {
    read(key, value => cents(value, true));
    return input(key, label + ' (' + esc(data.wedding.currency) + ')',
      row[key] == null ? '' : (row[key] / 100).toFixed(2), 'number', 'min="0" step="0.01" max="10000000"');
  };
  const choice = (key, label, choices, fallback) => {
    read(key, value => value || null);
    return select(key, label, choices, row[key] ?? fallback);
  };
  const link = (key, label, rows, blank) => choice(key, label, [['', blank], ...options(rows)]);
  const method = label => choice('method', label, methods, 'buy');
  const name = label => text('name', label, '', 'text', 'required maxlength="200"');
  const person = () => text('person', 'Who’s responsible?');
  const returns = () => date('return_on', 'Return by') + area('return_instructions', 'Where and how to return')
    + check('done', row.kind === 'acquisition' ? 'Return task complete' : 'Breakdown complete');

  function logistics() {
    return details('Setup and handling',
      text('event', 'Event, such as ceremony or reception') + text('location', 'Room or area') + person()
      + area('setup', 'Setup instructions') + area('handling', 'Handling and transport instructions'))
      + details('Reuse at another location',
        note('Move these same pieces later without increasing how many you need.')
        + text('move_to', 'Next location') + text('move_when', 'When to move')
        + text('move_person', 'Who will move it?') + area('move_instructions', 'Moving instructions'))
      + details('Breakdown and returns',
        text('breakdown', 'What happens afterward?', '', 'text', 'list="inv-actions"')
        + '<datalist id="inv-actions">' + ['Bring home', 'Return to rental company', 'Return to lender',
          'Leave with venue', 'Give to someone', 'Donate', 'Dispose of', 'Consumed during the event']
          .map(action => `<option value="${action}"></option>`).join('') + '</datalist>' + returns())
      + details('Private notes', area('notes', 'Notes for inventory members only'));
  }

  function item() {
    const inUse = row.id && (plan.acquisitions.some(r => r.item_id === row.id)
      || plan.packing.some(r => r.target_id === row.id)
      || plan.arrangements.some(r => r.components.some(c => c.id === row.id)));
    return name('Item name') + link('category_id', 'Category', plan.categories, 'Uncategorized')
      + (inUse ? note(`Unit · ${esc(row.unit || 'each')}. Create a new item to use a different unit.`)
        : text('unit', 'Unit, such as each, yard or bunch', 'each'))
      + amount('quantity', 'How many do you need outside arrangements?', 0)
      + note('Arrangement quantities are added automatically. Record what you already have as an acquisition.')
      + method('How will you get it?')
      + check('wishlist', 'Wishlist only · exclude standalone and spare quantities from the plan')
      + details('Shopping and spares',
        amount('spare', 'Extra units for backups') + amount('pack', 'Units per package, if sold in packs')
        + (budget ? price('unit_cents', 'Estimated cost per unit') : '')
        + text('supplier', 'Store or supplier') + text('url', 'Product link', '', 'url', 'maxlength="4000" pattern="https?://.+"')
        + (canViewFeature(data, 'vendors') ? link('vendor_id', 'Vendor', data.vendors ?? [], 'No vendor linked') : ''))
      + details('Description and storage', area('description', 'Description') + text('color', 'Color')
        + text('size', 'Size or dimensions') + text('tags', 'Tags, separated by commas')
        + text('storage', 'Where is it stored?') + area('assembly', 'Preparation instructions'))
      + logistics();
  }

  const tables = seating ? (data.seating_units ?? []).filter(t => t.event === 'reception') : [];
  const candidates = targets.filter(t => t.id !== row.id);
  function components() {
    if (row.completed > 0) return note('Components are locked while assemblies are complete. Use Progress to set completed to zero before changing components, or create a new arrangement.');
    const quantities = new Map((row.components ?? []).map(part => [part.id, part]));
    const parts = candidates.map((target, i) => {
      const part = quantities.get(target.id);
      const unit = target.kind === 'arrangement' ? 'arrangement' : target.unit;
      const label = esc(target.name) + (unit ? ' (' + esc(unit) + ')' : '');
      return `<div class="inv-part" data-part="${i}">`
        + number('part_' + i, label, part?.quantity, target.kind === 'arrangement')
        + checkbox('used_' + i, 'Used up during assembly · ' + target.name, part?.consumed) + '</div>';
    });
    return details('Components per arrangement',
      parts.length ? note('Enter the quantity for one arrangement. Leave unused components blank.')
        + '<label for="inv-find">Find a component</label><input id="inv-find" type="search">'
        + parts.join('') : note('Save the arrangement and add items first, then come back to choose components.'));
  }

  function arrangement() {
    const mode = seating ? choice('mode', 'How should we count them?', [
      ['manual', 'Enter a quantity'], ['selected', 'One per selected reception table'], ['all', 'All reception tables except…']
    ], 'manual') : '';
    const tableSet = seating ? '<fieldset class="inv-fields" data-inv-tables><legend>Reception tables</legend>'
      + '<p data-inv-hint>Choose tables to include in selected mode or leave out in all tables mode.</p>'
      + (tables.map((t, i) => checkbox('table_' + i, t.label, row.tables?.includes(t.id))).join('')
        || note('Add reception tables in Seating to use table assignments.')) + '</fieldset>' : '';
    const manual = !seating && ['all', 'selected'].includes(row.mode)
      ? note('The quantity follows your reception table assignments.')
      : '<div data-inv-manual>' + amount('quantity', 'Standalone quantity', 1, true)
        + note('Use zero for a component made only for other arrangements.') + '</div>';
    return name('Arrangement name') + mode + manual + tableSet + components()
      + details('Assembly instructions', area('description', 'Description') + area('assembly', 'How to put one together')
        + amount('minutes', 'Minutes per arrangement', '', true)) + logistics();
  }

  function acquisition() {
    return choice('item_id', 'Item', plan.items.map(t => [t.id, t.name + ' · ' + (t.unit || 'each')])) + method('How did you get it?')
      + amount('quantity', 'Total units ordered or confirmed', 1, false, true)
      + amount('received', 'Units received so far', row.method === 'owned' ? row.quantity ?? 1 : 0)
      + note('Include any damaged or returned units in the received count. Use the item’s unit, even for packages.')
      + text('supplier', 'Store, supplier or lender')
      + (budget ? details('Cost and budget link', price('cost_cents', 'Total cost after refunds')
        + link('expense_id', 'Existing expense', data.expenses ?? [], 'No expense linked')
        + '<button type="button" class="secondary" id="inv-balance" hidden></button>'
        + note('Enter only this item’s share of a receipt. Linking leaves your budget unchanged.')) : '')
      + details('Delivery and condition', date('ordered_on', 'Ordered on') + date('due_on', 'Expected by')
        + amount('damaged', 'Damaged units still held') + amount('returned', 'Units returned'))
      + details('Returns and responsibility', person() + returns())
      + details('Private notes', area('notes', 'Notes for inventory members only'));
  }

  function packing() {
    // An existing packing line can reuse the units it already reserves.
    const choices = targets.filter(t => t.free > 0 || t.id === row.target_id).map(t => {
      const reserved = row.id && !row.released && t.id === row.target_id ? row.quantity : 0;
      const available = Number((t.free + reserved).toFixed(3));
      const unit = t.unit && t.unit !== 'each' ? ' (' + t.unit + ')' : '';
      return [t.id, t.name + ' · ' + available + ' available' + unit];
    });
    return choice('target_id', 'What are you packing?', choices) + amount('quantity', 'Units packed', 1, false, true)
      + link('container_id', 'Container', plan.containers, 'Pack loose')
      + note('Pack completed arrangements once. Their components travel inside them.');
  }

  const render = {
    item, arrangement, acquisition, packing,
    category: () => name('Category name') + amount('position', 'Display order', plan.categories.length + 1, true),
    container: () => name('Container name') + text('location', 'Destination') + person()
      + choice('status', 'Progress', [['packing', 'Packing'], ['ready', 'Ready'], ['loaded', 'Loaded'], ['delivered', 'Delivered']], 'packing')
      + area('handling', 'Transport and handling instructions')
  };

  function changes(f) {
    const patch = {};
    for (const [key, parse] of parsers) {
      if (Object.hasOwn(f, key) || parse === Boolean) patch[key] = parse(f[key]);
    }
    if (Object.hasOwn(patch, 'name') && !patch.name) throw new Error('Enter a name.');
    if (row.kind === 'arrangement') {
      if (seating && patch.mode) {
        if (patch.mode !== 'manual') delete patch.quantity;
        patch.tables = patch.mode === 'manual' ? [] : tables.filter((t, i) => f['table_' + i]).map(t => t.id);
      }
      if (!row.completed) {
        patch.components = candidates.flatMap((target, i) => {
          const quantity = Number(f['part_' + i] || 0);
          return quantity ? [{ id: target.id, quantity, consumed: Boolean(f['used_' + i]) }] : [];
        });
      }
    }
    if (row.kind === 'acquisition' || row.kind === 'packing') {
      const target = targets.find(t => t.id === (patch.item_id || patch.target_id));
      if (!target) throw new Error('Add an item first, then choose what to track.');
      const action = row.kind === 'packing' ? 'Packed' : methods.find(([key]) => key === patch.method)?.[1];
      patch.name = row.id && (row.item_id || row.target_id) === target.id && row.name
        ? row.name : (action + ' · ' + target.name).slice(0, 200);
    }
    return patch;
  }

  function bind(root) {
    const expense = root.querySelector('#f-expense_id');
    if (expense && budget) {
      const button = root.querySelector('#inv-balance');
      const balance = () => receiptBalance(plan, data.expenses.find(e => e.id === expense.value), row.id);
      const update = () => {
        const cents = balance();
        button.hidden = cents == null || cents < 0;
        if (!button.hidden) button.textContent = 'Use remaining receipt amount · ' + money(cents, data.wedding.currency);
      };
      button.addEventListener('click', () => {
        root.querySelector('#f-cost_cents').value = (balance() / 100).toFixed(2);
      });
      expense.addEventListener('change', update);
      update();
    }
    const target = root.querySelector('#f-target_id');
    if (row.kind === 'packing' && target) {
      const quantity = root.querySelector('#f-quantity');
      const update = () => {
        const whole = plan.arrangements.some(r => r.id === target.value);
        quantity.step = quantity.min = whole ? '1' : '0.001';
      };
      target.addEventListener('change', update);
      update();
    }
    const mode = root.querySelector('#f-mode');
    if (row.kind === 'arrangement' && mode) {
      const update = () => {
        const manual = mode.value === 'manual';
        const set = root.querySelector('[data-inv-tables]');
        set.hidden = manual;
        const manualFields = root.querySelector('[data-inv-manual]');
        manualFields.hidden = !manual;
        manualFields.querySelector('input').disabled = !manual;
        set.querySelector('[data-inv-hint]').textContent = mode.value === 'all'
          ? 'Check only tables to skip. New tables are included automatically.'
          : 'Check each table that needs this arrangement.';
      };
      mode.addEventListener('change', update);
      update();
    }
    const find = root.querySelector('#inv-find');
    find?.addEventListener('input', () => {
      const term = find.value.trim().toLowerCase();
      for (const part of root.querySelectorAll('[data-part]')) {
        part.hidden = !candidates[part.dataset.part].name.toLowerCase().includes(term);
      }
    });
  }

  return { fields: render[row.kind](), changes, bind };
}
