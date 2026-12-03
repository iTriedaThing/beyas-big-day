import {cents, MAX_CENTS, money, quotePriceBasis, quoteTotal} from './budget.js';
import {button, escapeHTML as esc, input, select, textarea} from './ui.js';

export function packageAmount(name, label, value) {
  return input(name,label,value == null ? '' : (value / 100).toFixed(2),'text','inputmode="decimal" maxlength="14"');
}

export function packagePrice(quote, wedding) {
  const currency = wedding.currency;
  const total = quoteTotal(quote);
  const basis = quote.unit_cents == null
    ? (quote.pricing_basis === 'per_person' ? 'Per guest' : 'Fixed package')
    : quotePriceBasis(quote,currency);
  const price = quote.unit_cents == null ? 'Price unknown' : total == null ? 'Estimate needs a guest count' : money(total,currency);
  const guests = wedding.planning_headcount;
  const minimums = [
    [quote.minimum_spend_cents, total, 'Minimum spend', n => money(n,currency), 'Estimate below minimum spend', 'Estimate unknown'],
    [quote.minimum_guests, guests, 'Minimum guests', String, 'Planning guest count below minimum', 'Planning guest count unknown']
  ];
  return `<p class="amount">${price}</p><small>${basis}</small>${minimums.filter(([minimum]) => minimum != null)
    .map(([minimum,planned,label,format,below,unknown]) => `<p><strong>${label}</strong> · ${format(minimum)}
      ${planned == null ? `<small>${unknown}</small>` : planned < minimum ? `<small class="warning">${below}</small>` : ''}</p>`).join('')}`;
}

export function renderPackageTerms(quote, currency) {
  const items = quote.package_items || [];
  const groups = [
    ['Inclusions',items.filter(item => ['included','conditional'].includes(item.offer))],
    ['Exclusions',items.filter(item => ['unavailable','extra'].includes(item.offer))]
  ];
  if (items.some(item => item.offer === 'unknown')) groups.push(['Unanswered',items.filter(item => item.offer === 'unknown')]);
  return `<div class="package-groups">${groups.map(([group,rows]) => `<section><h5>${group}</h5>
    ${rows.length ? `<ul>${rows.map(item => `<li><strong>${esc(item.label)}</strong>
      ${item.offer==='extra' ? `<small>${item.addon_cents == null ? 'Available as an extra · price unknown' : 'Add-on · '+money(item.addon_cents,currency)}</small>` : ''}
      ${item.offer==='conditional' ? '<small>Available with conditions</small>' : ''}
      ${item.notes ? `<p class="preline">${esc(item.notes)}</p>` : ''}</li>`).join('')}</ul>` : '<p class="muted">None recorded.</p>'}</section>`).join('')}</div>
    ${quote.details ? `<p class="preline">${esc(quote.details)}</p>` : ''}
    ${quote.notes ? `<p class="preline">${esc(quote.notes)}</p>` : ''}`;
}

const offerChoices = {
  included:[['included','Included'],['conditional','Available with conditions']],
  unavailable:[['unavailable','Excluded'],['extra','Available as an extra']],
  unknown:[['unknown','Unanswered'],['included','Included'],['conditional','Available with conditions'],
    ['unavailable','Excluded'],['extra','Available as an extra']]
};
function groupFor(offer) {
  if (offer === 'extra') return 'unavailable';
  return offer === 'conditional' ? 'included' : offer;
}
function itemForm(item, number, group) {
  const key = 'item-'+number;
  return `<fieldset class="package-item" data-item="${number}"><legend>Item ${number+1}</legend>
    ${input(key+'-label','Item name',item.label,'text','required maxlength="160"')}
    ${select(key+'-offer','Offer',offerChoices[group],item.offer)}
    ${packageAmount(key+'-addon','Add-on price (optional)',item.addon_cents)}
    ${textarea(key+'-notes','Item notes',item.notes)}
    <button type="button" class="secondary" data-remove-item>Remove item</button></fieldset>`;
}

export function openPackageForm({openForm, fields, save, quote, wedding, editor}) {
  const items = quote?.package_items || [];
  const rows = ['included','unavailable'];
  if (items.some(item => item.offer === 'unknown')) rows.push('unknown');
  const original = new Map(items.map((item,index) => [String(index),item]));
  let index = items.length;
  openForm(quote ? 'Edit package' : 'Add package',
    input('package_name','Package name',quote?.package_name,'text','required maxlength="160"')+
    select('pricing_basis','Pricing basis',[['fixed','Fixed package'],['per_person','Per guest']],quote?.pricing_basis || 'fixed')+
    packageAmount('unit','Quoted price (optional)',quote?.unit_cents)+
    input('headcount','Guest count for estimate (optional)',quote?.headcount ?? wedding.planning_headcount ?? '','number','min="1" max="100000" step="1"')+
    packageAmount('minimum_spend','Minimum spend (optional)',quote?.minimum_spend_cents)+
    input('minimum_guests','Minimum guests (optional)',quote?.minimum_guests ?? '','number','min="0" max="100000" step="1"')+
    textarea('notes','Package notes',quote?.notes)+fields+
    `<div class="package-groups">${rows.map(group => `<section><h3>${{included:'Inclusions',unavailable:'Exclusions',unknown:'Unanswered'}[group]}</h3>
      <div data-package-group="${group}">${items.map((item,i) => groupFor(item.offer)===group ? itemForm(item,i,group) : '').join('')}</div>
      ${group==='unknown' ? '' : `<button type="button" class="secondary" data-add-item="${group}">Add ${group==='included'?'inclusion':'exclusion'}</button>`}</section>`).join('')}</div>`,
    form => {
      const package_items = [...editor.querySelectorAll('[data-item]')].map(row => {
        const id = row.dataset.item, key = 'item-'+id, offer = form[key+'-offer'];
        const label = form[key+'-label'].trim();
        if (!label) throw new Error('Enter an item name.');
        return {...original.get(id),label,offer,notes:form[key+'-notes'],
          addon_cents:offer==='extra' ? cents(form[key+'-addon'],true) : null};
      });
      const payload = {
        package_name:form.package_name.trim(),pricing_basis:form.pricing_basis,
        unit_cents:cents(form.unit,true),
        headcount:form.pricing_basis==='per_person' ? (form.headcount ? Number(form.headcount) : null) : quote?.headcount ?? null,
        minimum_spend_cents:cents(form.minimum_spend,true),minimum_guests:form.minimum_guests==='' ? null : Number(form.minimum_guests),
        notes:form.notes,package_items,rating:form.rating ? Number(form.rating) : null,
        ...(form.details !== undefined ? {details:form.details} : {})
      };
      if (!payload.package_name) throw new Error('Enter a package name.');
      if (quoteTotal(payload)>MAX_CENTS) throw new Error('The estimated total must be at most 10,000,000.00.');
      return save(payload);
    },'Save package');
  const syncHeadcount = () => {
    const headcount = editor.querySelector('#f-headcount');
    headcount.disabled = editor.querySelector('#f-pricing_basis').value!=='per_person';
  };
  editor.querySelector('#f-pricing_basis').onchange=syncHeadcount;
  syncHeadcount();
  function wire(row) {
    const offer = row.querySelector('select'), addon = row.querySelector('[name$="-addon"]');
    function syncAddon() {
      addon.disabled = offer.value!=='extra';
      addon.hidden = addon.disabled;
      addon.previousElementSibling.hidden = addon.hidden;
    }
    offer.onchange=syncAddon;
    syncAddon();
    row.querySelector('[data-remove-item]').onclick=() => {
      const group = row.parentElement;
      const focus = row.nextElementSibling?.querySelector('input') || group.nextElementSibling || group.previousElementSibling;
      row.remove();
      if (focus?.tagName==='H3') focus.tabIndex=-1;
      focus?.focus();
    };
  }
  editor.querySelectorAll('[data-item]').forEach(wire);
  for (const add of editor.querySelectorAll('[data-add-item]')) add.onclick=() => {
    const group = add.dataset.addItem;
    if (editor.querySelectorAll('[data-item]').length>=100) return;
    const list = add.previousElementSibling;
    list.insertAdjacentHTML('beforeend',itemForm({offer:group},index++,group));
    wire(list.lastElementChild);
    list.lastElementChild.querySelector('input').focus();
  };
}
