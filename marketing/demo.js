import {escapeHTML as esc, ring, money, formatTime} from './demo-core.js';
import {sampleWedding, budget, repliesSummary, schedule, saveRow, limits, replies} from './sample.js';
import {seatingView, mountSeating, tableFields, arrangeSeats} from './demo-seating.js';

const sections = {
  payments: {title:'Wedding budget', item:'expense', action:'Try the budget', placeholder:'Flowers'},
  rsvp: {title:'Guest list', item:'guest', action:'Try the guest list', placeholder:'Taylor Reed'},
  seats: {title:'Reception seating', item:'table', action:'Try seating', placeholder:'Olive table'},
  timeline: {title:'Wedding day', item:'activity', action:'Try the itinerary', placeholder:'First dance'}
};
const usd = cents => money(cents, 'USD');

function edit(row) {
  return `<button type="button" data-edit="${row.id}" aria-label="Edit ${esc(row.name)}">Edit</button>`;
}
function replyChoices(value) {
  return Object.entries(replies).map(([key,label]) =>
    `<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('');
}

function chart(parts, total, number, caption, label) {
  return `<div class="chart">${ring(parts,total,label)}
    <span>${esc(number)}<small>${caption}</small></span></div>`;
}

function costs(sample) {
  const {rows, paid, owed, forecast} = budget(sample);
  const rounded = forecast ? Math.round(100*paid/forecast) : 0;
  const percent = paid && !rounded ? '<1' : owed && rounded === 100 ? '>99' : rounded;
  return `<div class="summary">
      ${chart([[paid,'var(--ink)'],[owed,'#d9cfe0']],forecast,percent+'%','paid',percent+'% paid')}
      <div class="figures">
        <div>Booked<strong>${usd(forecast)}</strong></div>
        <div>Paid<strong>${usd(paid)}</strong></div>
        <div>Still owed<strong>${usd(owed)}</strong></div>
      </div>
    </div>
    <div class="lines">${rows.map(row => `<div class="line">
      <span>${esc(row.name)}<small>${usd(row.paid)} paid</small></span>
      <span>${usd(row.forecast)}</span>${edit(row)}</div>`).join('')}</div>`;
}

function guests(sample) {
  const totals = repliesSummary(sample);
  const colors = {yes:'var(--ink)',pending:'#9077a3',no:'#d4ced9'};
  const keys = Object.keys(replies);
  const labels = keys.map(key => totals[key]+' '+replies[key].toLowerCase());
  return `<div class="summary">
      ${chart(keys.map(key => [totals[key], colors[key]]), totals.invited, totals.yes, 'yes', labels.join(', '))}
      <div class="key">${keys.map((key,i) => `<span class="${key}">${labels[i]}</span>`).join('')}</div>
    </div>
    <div class="lines">${sample.rsvp.map(row => `<div class="line">
      <span>${esc(row.name)}</span>
      <select data-reply="${row.id}" aria-label="Reply for ${esc(row.name)}">${replyChoices(row.rsvp)}</select>
      ${edit(row)}</div>`).join('')}</div>
    <p class="hint">Attending and pending guests appear in Seating. Declining frees their chair.</p>`;
}

function day(sample) {
  return `<p class="hint">Add a moment or change a time. Your day stays in order.</p>
    <div class="lines moments">${schedule(sample).map(row => `<div class="line">
      <time datetime="${row.start_time}">${esc(formatTime(row.start_time))}</time>
      <span>${esc(row.title)}</span>${edit(row)}</div>`).join('')}</div>`;
}

function fields(section, draft) {
  const label = {payments:'Expense',rsvp:'Guest name',seats:'Table name',timeline:'Activity'};
  let extra;
  switch (section) {
    case 'payments':
      extra = `<div class="field-pair"><label>Agreed price ($)
        <input name="amount" inputmode="decimal" maxlength="11" placeholder="1200" value="${draft.agreed_cents == null ? '' : draft.agreed_cents/100}" required>
        </label><label>Paid so far ($)
        <input name="paid" inputmode="decimal" maxlength="11" placeholder="0" value="${draft.paid == null ? '' : draft.paid/100}">
        </label></div>`;
      break;
    case 'rsvp':
      extra = `<label>RSVP<select name="rsvp">${replyChoices(draft.rsvp || 'pending')}</select></label>`;
      break;
    case 'timeline':
      extra = `<label>Start time<input name="time" type="time" value="${draft.start_time || ''}" required></label>`;
      break;
    case 'seats':
      extra = tableFields(draft);
      break;
  }
  return `<label>${label[section]}<input name="name" maxlength="32" required placeholder="${sections[section].placeholder}" value="${esc(draft.name)}"></label>${extra}`;
}

// Keep the chart in place as replies change. Only the arcs move.
function transitionReplies(from, to) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const arc = circle => ({
    strokeDasharray:circle.getAttribute('stroke-dasharray'),
    strokeDashoffset:circle.getAttribute('stroke-dashoffset')
  });
  to.forEach((circle,i) => {
    circle.animate?.([arc(from[i]), arc(circle)], {duration:360, easing:'ease-out'});
  });
}

// One panel follows the existing feature navigation. All state belongs to this page.
export function installDemo() {
  let sample = sampleWedding();
  let tableId = sample.seats[0].id;
  let section;
  let active = false;
  const panel = document.createElement('section');
  panel.className = 'sample';
  panel.tabIndex = -1;
  panel.setAttribute('aria-labelledby','sample-title');
  panel.innerHTML = `<div class="sample-head">
      <h3 id="sample-title"></h3>
      <button type="button" data-reset>Reset all</button>
    </div>
    <div class="sample-body"></div>
    <div role="status" class="feedback"></div>
    <small class="sample-note">Sample wedding · Use fictional details · Clears on refresh</small>`;
  const body = panel.querySelector('.sample-body');
  const heading = panel.querySelector('h3');
  const announce = message => { panel.querySelector('.feedback').textContent = message; };

  function reveal(element) {
    element.focus({preventScroll:true});
    const box = panel.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) panel.scrollIntoView({block:'start'});
  }

  function refresh(message = '', focus) {
    const {title,item} = sections[section];
    heading.textContent = title;
    const view = {payments:costs, rsvp:guests, timeline:day, seats:seatingView}[section];
    const full = sample[section].length >= limits[section];
    body.innerHTML = `<div class="sample-view">${view(sample,tableId)}</div>
      <div class="sample-controls">
        ${full ? '<p class="limit">Sample full. Edit an entry or reset to start again.</p>' :
          '<button type="button" class="add" data-add>+ Add '+item+'</button>'}
        ${section === 'rsvp' ? '<button type="button" data-jump="seats">Seat guests →</button>' : ''}
        ${section === 'seats' ? '<button type="button" data-jump="rsvp">Guest list →</button>' : ''}
      </div>`;
    if (section === 'seats') {
      const board = body.firstElementChild;
      // Keep the controls below the board mounted while a touch gesture ends.
      function redraw(id, status, target) {
        tableId = id;
        board.innerHTML = seatingView(sample,tableId);
        mountSeating(board,sample,tableId,redraw,announce);
        announce(status);
        board.querySelector(target)?.focus({preventScroll:true});
      }
      mountSeating(board,sample,tableId,redraw,announce);
    }
    announce(message);
    if (focus) (body.querySelector(focus) || panel).focus({preventScroll:true});
  }

  function editor(id) {
    const {item} = sections[section];
    const current = sample[section].find(row => row.id === id);
    const draft = current ? structuredClone(current) : {shape:'round', capacity:6, seatPositions:{}};
    const origin = id ? '[data-edit="'+id+'"]' : '[data-add]';
    heading.textContent = (current ? 'Edit ' : 'Add ')+item;
    announce('');
    body.innerHTML = `<form autocomplete="off">
        ${fields(section,draft)}
        <div class="sample-save"><button class="button" type="submit">${current ? 'Save changes' : 'Add '+item}</button>
        <button type="button" data-cancel>Cancel</button></div>
      </form>`;
    const form = body.querySelector('form');
    if (section === 'seats') arrangeSeats(form,sample,draft);
    form.querySelector('[data-cancel]').onclick = () => refresh('',origin);
    form.onkeydown = event => {
      if (event.key === 'Escape') refresh('',origin);
    };
    form.onsubmit = event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      if (section === 'seats') Object.assign(values,{capacity:draft.capacity,seatPositions:draft.seatPositions});
      let saved;
      try { saved = saveRow(sample, section, id, values); }
      catch (error) { announce(error.message); return; }
      if (section === 'seats') tableId = saved.id;
      refresh(saved.name+(current?' updated.':' added.'),'[data-edit="'+saved.id+'"]');
      reveal(body.querySelector('[data-edit="'+saved.id+'"]'));
    };
    reveal(form.elements.namedItem('name'));
  }

  panel.querySelector('[data-reset]').onclick = () => {
    sample = sampleWedding();
    tableId = sample.seats[0].id;
    refresh('All four samples reset.');
  };
  body.onclick = event => {
    const button = event.target.closest('button');
    if (button?.dataset.jump) {
      const id = button.dataset.jump;
      document.querySelector('#features nav a[href="#'+id+'"]').click();
      reveal(panel);
      return;
    }
    if (button?.hasAttribute('data-add') || button?.hasAttribute('data-edit')) editor(button.dataset.edit);
  };
  body.onchange = event => {
    const id = event.target.dataset.reply;
    if (!id) return;
    const guest = sample.rsvp.find(g => g.id === id);
    const seated = sample.placements.some(p => p.guest_id === id);
    saveRow(sample,section,id,{name:guest.name,rsvp:event.target.value});
    const arcs = () => body.querySelectorAll('.chart [stroke-dasharray]');
    const old = arcs();
    const summary = repliesSummary(sample);
    refresh(summary.yes+' attending, '+summary.pending+' pending, '+summary.no+' declined.'+
      (guest.rsvp==='no' && seated ? ' Chair freed.' : ''),'[data-reply="'+id+'"]');
    transitionReplies(old,arcs());
  };

  function viewFeature(id) {
    section = id;
    const article = document.getElementById(section);
    const toggle = article.querySelector('.try');
    toggle.textContent = active ? 'View screenshot' : sections[id].action;
    article.querySelector('.shot').hidden = active;
    if (active) {
      article.append(panel);
      refresh();
    } else panel.remove();
  }
  for (const article of document.querySelectorAll('.feature')) {
    const toggle = document.createElement('button');
    toggle.className = 'try button';
    toggle.type = 'button';
    toggle.textContent = sections[article.id].action;
    const link = article.querySelector('.text-link');
    const controls = document.createElement('div');
    controls.className = 'feature-actions';
    link.before(controls);
    controls.append(toggle,link);
    toggle.onclick = () => {
      active = !active;
      viewFeature(article.id);
      if (active) reveal(panel);
    };
  }
  return viewFeature;
}
