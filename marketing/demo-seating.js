import {escapeHTML as esc, seatPoint, seatOffset, surfaces} from './demo-core.js';
import {reception, shapes, placeGuest, unseat, overlap} from './sample.js';

function diagram(table, members, editing = false) {
  const chairs = Array.from({length:table.capacity}, (_,index) => {
    const number = index+1;
    const guest = members.get(number);
    const label = guest ? esc(guest.name) : 'open';
    return `<g data-chair="${number}" transform="translate(${seatPoint(table,index).join(' ')})"
      class="place${guest ? ' taken' : ''}" tabindex="0" role="button"
      aria-label="Chair ${number}, ${label}${editing ? ', select to move' : ''}">
      <title>${number} · ${label}</title><circle r="16"/><text y="5">${number}</text>
    </g>`;
  }).join('');
  return `<svg class="table-map" viewBox="0 0 300 212" role="group" aria-label="Numbered chairs">
    <g class="surface">${surfaces[table.shape]}</g>
    <text x="150" y="111" class="count">${members.size} seated</text>${chairs}</svg>`;
}

function atTable(plan, id) {
  return new Map((plan.byUnit.get(id) || []).map(p => [p.seat,plan.guests.find(g => g.id === p.guest_id)]));
}

// A tap or keyboard selection works without dragging. Capture just the drag
// handle so the rest of the panel still scrolls naturally on a phone.
function dragFrom(root, selector, start) {
  let drag;
  // Handle taps on pointerup. Some mobile browsers omit the synthetic click
  // just after a drag. Suppress a second activation on devices that do send it.
  root.addEventListener('touchstart', event => {
    if (event.cancelable && event.target.closest(selector)) event.preventDefault();
  }, {passive:false});
  root.onpointerdown = event => {
    const handle = event.target.closest(selector);
    if (!handle || !event.isPrimary || event.button !== 0 || drag) return;
    const actions = start(handle);
    handle.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY, actions};
  };
  root.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    if (!drag.moving && Math.hypot(event.clientX-drag.x,event.clientY-drag.y) < 5) return;
    drag.moving = true;
    drag.actions.move(event);
  };
  root.onpointerup = root.onpointercancel = root.onlostpointercapture = event => {
    if (event.pointerId !== drag?.id) return;
    const {actions,moving} = drag;
    drag = null;
    const touch = event.type === 'pointerup' && event.pointerType === 'touch';
    if (moving) actions.end(event, event.type !== 'pointerup');
    else if (touch) actions.tap?.();
  };
}

function keyboardChairs(svg) {
  svg.onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.target.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    }
  };
}

export function seatingView(sample, tableId) {
  const plan = reception(sample);
  const table = plan.units.find(unit => unit.id === tableId);
  const members = atTable(plan, table.id);
  const roster = [...members].sort(([a],[b]) => a-b).map(([n,g]) =>
    `<button type="button" data-unseat="${g.id}" aria-label="Unseat ${esc(g.name)} from chair ${n}">${n} · ${esc(g.name)} ×</button>`);
  return `<div class="table-bar">
      <select aria-label="View table" data-picker>
        ${plan.units.map(u => `<option value="${u.id}" ${u.id===tableId?'selected':''}>${esc(u.name)}</option>`).join('')}
      </select>
      <button type="button" data-edit="${tableId}">Edit table</button>
    </div>
    <p class="hint">Drag a guest to a chair or select a name and then a chair. Edit the table to move chairs.</p>
    <div class="waiting">${plan.waiting.map(g =>
      `<button type="button" aria-pressed="false" data-guest="${g.id}">${esc(g.name)}</button>`).join('') ||
      '<span>No guests waiting. Add someone in Guests or free a seat.</span>'}</div>
    ${diagram(table,members)}
    <div class="roster">${roster.join('')}</div>`;
}

export function mountSeating(root, sample, tableId, refresh, announce) {
  const svg = root.querySelector('svg');
  const guests = root.querySelector('.waiting');
  const plan = reception(sample);
  const members = atTable(plan,tableId);
  let selected;
  function select(guestId) {
    selected = guestId;
    guests.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.guest === selected)));
    const guest = plan.waiting.find(g => g.id === selected);
    announce(guest ? 'Choose an open chair for '+guest.name+'.' : '');
  }
  function assign(guestId, n) {
    const guest = plan.waiting.find(g => g.id === guestId);
    try {
      placeGuest(sample, guestId, tableId, n);
      refresh(tableId, guest.name+' is in chair '+n+'.', '[data-chair="'+n+'"]');
    } catch (error) { announce(error.message); }
  }
  function release(id) {
    unseat(sample,id);
    refresh(tableId,'Seat freed.','[data-guest="'+id+'"]');
  }
  root.querySelector('[data-picker]').onchange = event => refresh(event.target.value,'','[data-picker]');
  root.querySelectorAll('[data-unseat]').forEach(button => {
    button.onclick = () => release(button.dataset.unseat);
  });
  guests.onclick = event => {
    const id = event.target.closest('button')?.dataset.guest;
    if (id) select(id === selected ? null : id);
  };
  root.onkeydown = event => {
    if (event.key === 'Escape') select(null);
  };
  keyboardChairs(svg);
  svg.onclick = event => {
    const n = Number(event.target.closest('[data-chair]')?.dataset.chair);
    if (!n) return;
    if (selected) assign(selected,n);
    else if (members.has(n)) announce(members.get(n).name+' is here. Select their name below to free the chair.');
    else announce('Select a guest first, then choose a chair.');
  };

  function target(event) {
    const hit = document.elementFromPoint(event.clientX,event.clientY);
    if (!svg.contains(hit)) return null;
    const chair = hit.closest('[data-chair]');
    if (chair) return chair;
    if (hit.closest('.surface, .count')) return svg.querySelector('.place:not(.taken)');
    return null;
  }
  dragFrom(guests, '[data-guest]', button => {
    const id = button.dataset.guest;
    const ghost = document.createElement('span');
    ghost.className = 'drag-label';
    ghost.textContent = button.textContent;
    return {
      tap() { select(id === selected ? null : id); },
      move(event) {
        if (!ghost.isConnected) {
          select(id);
          root.append(ghost);
        }
        ghost.style.left = event.clientX+'px';
        ghost.style.top = event.clientY+'px';
        svg.querySelector('.over')?.classList.remove('over');
        target(event)?.classList.add('over');
      },
      end(event,cancel) {
        ghost.remove();
        svg.querySelector('.over')?.classList.remove('over');
        const chair = !cancel && target(event);
        if (chair) assign(id, Number(chair.dataset.chair));
        else select(null);
      }
    };
  });
}

export function tableFields(table) {
  return `<div class="field-pair">
    <label>Shape<select name="shape">${Object.entries(shapes).map(([key,label]) =>
      `<option value="${key}" ${table.shape===key?'selected':''}>${label}</option>`).join('')}</select></label>
    <label>Chairs<select name="capacity">${[4,6,8].map(n =>
      `<option ${table.capacity===n?'selected':''}>${n}</option>`).join('')}</select></label>
    </div>
    <p class="hint">Drag a numbered chair around the edge, or select one and use the arrow buttons.</p>
    <div class="arranger"></div>
    <div class="steps">
      <button type="button" data-step="-1" aria-label="Move counterclockwise">↶</button>
      <select aria-label="Chair to move" name="move"></select>
      <button type="button" data-step="1" aria-label="Move clockwise">↷</button>
      <button type="button" data-space>Space evenly</button>
    </div>
    <small class="position" role="status"></small>`;
}

export function arrangeSeats(form, sample, table) {
  const members = atTable(reception(sample), table.id);
  const {shape,capacity,move} = form.elements;
  const panel = form.querySelector('.arranger');
  let selected = members.keys().next().value || 1;

  function draw() {
    const chairs = panel.querySelectorAll('[data-chair]');
    for (const chair of chairs) {
      const n = Number(chair.dataset.chair);
      chair.setAttribute('transform','translate('+seatPoint(table,n-1).join(' ')+')');
      chair.setAttribute('aria-pressed', String(n === selected));
    }
    const pair = overlap(table);
    const percent = (table.seatPositions[selected] ?? (selected-1)*10000/table.capacity)/100;
    form.querySelector('.position').textContent = pair ? 'Chairs '+pair.join(' and ')+' overlap.' :
      'Chair '+selected+' · '+Number(percent.toFixed(1))+'% clockwise from the top';
  }
  function choose(n) {
    selected = n;
    move.value = String(n);
    draw();
  }
  function rebuild() {
    table.shape = shape.value;
    table.capacity = Number(capacity.value);
    for (const key of Object.keys(table.seatPositions)) {
      if (Number(key) > table.capacity) delete table.seatPositions[key];
    }
    panel.innerHTML = diagram(table,members,true);
    const svg = panel.querySelector('svg');
    keyboardChairs(svg);
    move.innerHTML = Array.from({length:table.capacity},(_,i) =>
      `<option value="${i+1}">Chair ${i+1}${members.has(i+1)?' · '+esc(members.get(i+1).name):''}</option>`).join('');
    choose(Math.min(selected,table.capacity));
    svg.onclick = event => {
      const chair = event.target.closest('[data-chair]');
      if (chair) choose(Number(chair.dataset.chair));
    };
    dragFrom(svg,'[data-chair]',chair => {
      choose(Number(chair.dataset.chair));
      const original = table.seatPositions[selected];
      return {
        move(event) {
          const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
          const offset = seatOffset(table.shape,point.x,point.y,table.seatPositions[selected]);
          if (offset !== undefined) table.seatPositions[selected] = offset;
          draw();
        },
        end(event,cancel) {
          if (!cancel) return;
          if (original === undefined) delete table.seatPositions[selected];
          else table.seatPositions[selected] = original;
          draw();
        }
      };
    });
  }
  move.onchange = () => choose(Number(move.value));
  shape.onchange = capacity.onchange = rebuild;
  for (const button of form.querySelectorAll('[data-step]')) {
    button.onclick = () => {
      const offset = table.seatPositions[selected] ?? Math.round((selected-1)*10000/table.capacity);
      table.seatPositions[selected] = (offset+10000+100*Number(button.dataset.step))%10000;
      draw();
    };
  }
  form.querySelector('[data-space]').onclick = () => {
    table.seatPositions = {};
    draw();
  };
  rebuild();
}
