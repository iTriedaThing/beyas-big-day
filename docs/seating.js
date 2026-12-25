import {escapeHTML as esc, button, input, select} from './ui.js';
import {attributionOptions} from './features.js';
import {guestFilterDefaults,hasGuestSelections,matchesGuestSelections,renderGuestFilters,renderClearGuestFilters} from './guest-filters.js';
import {canResizeReceptionFloor, receptionFloor} from './reception-floor.js';

export const shapes = [['round','Circular'], ['rectangle','Rectangular'], ['square','Square']];
export const guestLabel = guest => guest.name || 'Unnamed companion';

export function seatingPlan(data, event) {
  const households = new Map(data.invitations.filter(h => !h.archived && !h.deleted).map(h => [h.id,h]));
  const guests = data.guests.filter(g => households.has(g.invitation_id) && !g.archived && !g.deleted && g.rsvp !== 'no');
  const units = data.seating_units.filter(u => u.event === event).sort((a,b) => a.position-b.position);
  const positions = data.reception_layout?.seat_positions;
  for (const [index,unit] of units.entries()) {
    if (positions?.[unit.id]) units[index] = {...unit,seatPositions:positions[unit.id]};
  }
  const byGuest = new Map();
  const byUnit = new Map(units.map(u => [u.id,[]]));
  for (const p of data.seating_placements) {
    if (p.event !== event) continue;
    if (p.guest_id) byGuest.set(p.guest_id,p);
    byUnit.get(p.unit_id)?.push(p);
  }
  return {event,units,guests,households,byGuest,byUnit,revision:data.seating_revisions[event] || 0};
}

export function receptionAssignment(plan, selection, unitId, seat) {
  if (plan.event !== 'reception' || plan.revision !== selection.revision) {
    throw new Error('The reception plan changed. Refresh and select the guest again.');
  }
  const guest = plan.guests.find(g => g.id === selection.guestId);
  if (!guest || plan.byGuest.has(guest.id)) throw new Error('This guest is no longer unassigned.');
  const unit = plan.units.find(u => u.id === unitId);
  if (!unit || !Number.isInteger(seat) || seat < 1 || seat > unit.capacity) {
    throw new Error('Choose a numbered chair within the table’s capacity.');
  }
  const placements = plan.byUnit.get(unit.id);
  if (placements.some(p => p.seat === seat)) throw new Error('That chair is occupied. Choose another chair.');
  if (placements.length >= unit.capacity) throw new Error('That table is full. Choose another table.');
  return {guest,unit,command:{action:'assign',household_id:guest.invitation_id,guest_id:guest.id,split:true,
    unit_id:unit.id,seat,number_guest_id:guest.id}};
}

const dimensions = shape => shape === 'square' ? [140,140] : [224,96];

// One clockwise lap from top center, in ten-thousandths. Project onto the
// closest edge so a pointer can round corners and leave the diagram.
export function seatOffset(shape,x,y,previous) {
  x -= 150;
  y -= 106;
  if (!x && !y) return previous;
  let fraction;
  if (shape === 'round') {
    fraction = Math.atan2(x,-y)/(2*Math.PI);
  } else {
    const [width,height] = dimensions(shape), a=width/2, b=height/2;
    const dx = Math.min(a,Math.max(-a,x)), dy = Math.min(b,Math.max(-b,y));
    const distance = Math.abs(x)-a > Math.abs(y)-b
      ? x>0 ? a+b+dy : -a-b-dy
      : y>0 ? width+height-dx : dx;
    fraction = distance/(2*(width+height));
  }
  return (Math.round(fraction*10000)+10000)%10000;
}

// Number clockwise from the top at round tables, along the perimeter on straight tables,
// and from left to right across the aisle for ceremony rows.
export function seatPoint({shape,capacity:count,seatPositions}, index) {
  if (shape === 'row') {
    const left = Math.ceil(count/2), rightSide = index >= left;
    const sideCount = rightSide ? count-left : left;
    return [(rightSide ? 166 : 14) + ((rightSide ? index-left : index)+0.5)*120/sideCount,70];
  }
  const offset = seatPositions?.[index+1];
  const fraction = offset == null ? index/count : offset/10000;
  if (shape === 'round') {
    const angle = 2*Math.PI*fraction - Math.PI/2;
    return [150+80*Math.cos(angle),106+80*Math.sin(angle)];
  }
  const [width,height] = dimensions(shape);
  let distance = (width/2+fraction*2*(width+height)) % (2*(width+height));
  const left = 150-width/2, top = 106-height/2;
  if (distance <= width) return [left+distance,top];
  distance -= width;
  if (distance <= height) return [left+width,top+distance];
  distance -= height;
  if (distance <= width) return [left+width-distance,top+height];
  return [left,top+height-(distance-width)];
}

export const surfaces = {round:'<circle cx="150" cy="106" r="60"/>',rectangle:'<rect x="57" y="74" width="186" height="64" rx="8"/>',square:'<rect x="97" y="53" width="106" height="106" rx="8"/>',row:'<path d="M14 87h120m32 0h120" class="pew"/>'};

function diagram(unit, placements, detail, interactive=detail, showChairs=true) {
  const row = unit.shape === 'row';
  const numbered = new Set(placements.map(p=>p.seat).filter(Boolean));
  // Dense layouts use a shape overview and an exact capacity/numbered roster below.
  const showSeats = showChairs && unit.capacity>0 && unit.capacity <= (row ? 20 : 32);
  const seats = showSeats ? Array.from({length:unit.capacity},(_,i)=>{
    const [x,y] = seatPoint(unit,i);
    const radius = row ? Math.min(10,100/unit.capacity) : Math.min(12,150/unit.capacity);
    const chair = `<g class="chair ${numbered.has(i+1)?'assigned':''}"><circle cx="${x}" cy="${y}" r="${radius}"/>${detail?`<text x="${x}" y="${y}" font-size="${radius*1.14}">${i+1}</text>`:''}</g>`;
    return interactive ? `<a href="#unit-title" data-action="seating-chair" data-id="${i+1}" aria-label="Seat ${i+1}, ${numbered.has(i+1)?'assigned':'available'}">${chair}</a>` : chair;
  }).join('') : '';
  return `<svg class="seating-diagram" viewBox="0 ${row?48:0} 300 ${row?52:212}" ${interactive&&showSeats?'role="group" aria-label="Choose a numbered seat"':'aria-hidden="true"'}><g class="surface">${surfaces[unit.shape]}</g>${seats}</svg>`;
}

function receptionTable(plan, unit, people, {canSeeGuests,canAssign,point,canMove}) {
  const placements = plan.byUnit.get(unit.id);
  const hasSeats = unit.capacity>0;
  const full = placements.length >= unit.capacity;
  const compact = unit.capacity <= 12;
  const outline = !canSeeGuests && unit.seatPositions;
  const numbered = new Map(placements.filter(p=>p.seat!==null).map(p=>[p.seat,p]));
  const chairs = (canSeeGuests || (outline && compact)) && unit.capacity <= 32 ? Array.from({length:unit.capacity},(_,index)=>{
    const seat = index+1;
    if (outline) {
      const [x,y] = seatPoint(unit,index);
      return `<g class="reception-chair"><circle cx="${x}" cy="${y}" r="17"/><text x="${x}" y="${y}">${seat}</text></g>`;
    }
    const occupant = numbered.get(seat), guest = people.get(occupant?.guest_id);
    const state = occupant?'occupied':full?'full':'available';
    const label = esc(`${unit.label}, chair ${seat}, ${guest?guestLabel(guest):state==='full'?'table full':state}`);
    const attributes = `class="reception-chair ${state}" title="${label}"`;
    const action = canAssign && state==='available'
      ? `data-action="reception-chair" data-id="${esc(unit.id)}" data-value="${seat}" id="reception-chair-${esc(unit.id)}-${seat}" aria-label="${label}"` : '';
    if (!compact) return action
      ? `<button type="button" ${attributes} ${action}>${seat}</button>`
      : `<span ${attributes}>${seat}<span class="visually-hidden">, ${label}</span></span>`;
    const [x,y] = seatPoint(unit,index);
    const chair = `<circle cx="${x}" cy="${y}" r="17"/><text x="${x}" y="${y}">${seat}</text>`;
    return action ? `<a href="#reception-status" ${attributes} ${action}><title>${label}</title>${chair}</a>`
      : `<g ${attributes}><title>${label}</title>${chair}</g>`;
  }).join('') : '';
  const shape = shapes.find(([key])=>key===unit.shape)[1];
  const any = placements.filter(p=>p.seat===null).length;
  const preview = canSeeGuests && !point ? placements.filter(p=>people.has(p.guest_id)).slice(0,3).map(p=>
    `<li>${p.seat?'Chair '+p.seat:'Any seat'} · ${esc(guestLabel(people.get(p.guest_id)))}</li>`).join('') : '';
  const unitLabel = esc(unit.label);
  const id = esc(unit.id);
  const count = hasSeats ? `${placements.length} / ${unit.capacity} assigned${full?' · Full':''}${canSeeGuests && any?` · ${any} any seat`:''}` : 'No guest seats';
  const showRoster = canSeeGuests && hasSeats;
  return `<article class="reception-table" aria-labelledby="reception-table-${id}" ${point?`data-floor-table="${id}" data-floor-x="${point.x}" data-floor-y="${point.y}"`:''}${point&&canMove?' data-floor-draggable':''}>
    <div class="reception-table-heading"><h4 id="reception-table-${id}" ${point?`title="${unitLabel}"`:''}>${unitLabel}</h4><p>${shape} · ${count}</p></div>
    <svg class="seating-diagram${compact?'':' reception-shape'}" viewBox="0 0 300 212" ${compact&&chairs?`role="group" aria-label="${unitLabel} numbered chairs"`:'aria-hidden="true"'}><g class="surface">${surfaces[unit.shape]}</g>${compact?chairs:''}</svg>
    ${!compact&&chairs?`<div class="reception-chair-grid" role="group" aria-label="${unitLabel} numbered chairs">${chairs}</div>`:''}
    ${canAssign&&!full&&unit.capacity>32?'<p class="reception-number-hint">Select a guest and choose a chair by number.</p>':''}
    ${preview?`<ul class="reception-roster-preview">${preview}</ul>`:''}
    <div class="reception-table-actions"><button type="button" class="text-button" id="reception-details-${id}" data-action="seating-open" data-id="${id}" aria-label="${unitLabel} details`+
    `${showRoster?' and roster':''}">${showRoster?'Details &amp; roster':'Table details'}</button>
    ${point&&canMove?`<button type="button" class="secondary reception-table-move" id="reception-floor-move-${id}" data-action="reception-floor-move" data-id="${id}" aria-label="Move ${unitLabel}">Move table</button>`:''}</div>
  </article>`;
}

function printableFloor(plan, room, wedding) {
  const tables = plan.units.map((unit,index)=>{
    const {x,y} = room.positions.get(unit.id);
    const label = Array.from(unit.label);
    const chairs = unit.capacity<=32 ? Array.from({length:unit.capacity},(_,i)=>{
      const [cx,cy] = seatPoint(unit,i);
      return `<circle cx="${cx}" cy="${cy}" r="${Math.min(11,150/unit.capacity)}"/>`;
    }).join('') : '';
    return `<svg x="${x}" y="${y}" width="256" height="340" viewBox="0 -30 300 320">
      <g fill="none" stroke="black" stroke-width="4">${surfaces[unit.shape]}${chairs}</g>
      <text x="150" y="119" font-size="38" text-anchor="middle">${index+1}</text>
      <text x="150" y="239" font-size="26" text-anchor="middle">${esc(label.length>12?label.slice(0,11).join('')+'…':unit.label)}</text>
    </svg>`;
  }).join('');
  return `<section class="floor-print">
    <h2>Reception floor plan</h2><p>${esc(wedding?.name)}</p>
    <svg viewBox="0 0 ${room.width} ${room.height}" role="img" aria-label="Reception table locations">${tables}</svg>
    <ol>${plan.units.map(unit=>`<li><strong>${esc(unit.label)}</strong> · ${unit.capacity===0?'No guest seats':`${plan.byUnit.get(unit.id).length} / ${unit.capacity} assigned`}</li>`).join('')}</ol>
  </section>`;
}

function receptionBoard(plan, people, {room,layout,view,canSeeGuests,canAssign,readOnly}) {
  const floor = layout && view==='floor';
  const options = {canSeeGuests,canAssign,canMove:!readOnly};
  const switcher = layout?`<div class="actions reception-view-switch" role="group" aria-label="Reception view">
    ${['grid','floor'].map(mode=>`<button type="button" class="secondary" id="reception-floor-view-${mode}" data-action="reception-floor-view" data-id="${mode}" aria-pressed="${floor?mode==='floor':mode==='grid'}">${mode==='floor'?'Floor plan':'Grid'}</button>`).join('')}
  </div>`:'';
  if (!floor && !plan.units.length) return switcher;
  if (!floor) return switcher+`<div id="reception-table-scroll" class="reception-table-scroll" tabindex="0" role="region" aria-label="Reception table board"><div class="reception-tables-grid">${plan.units.map(unit=>receptionTable(plan,unit,people,options)).join('')}</div></div>`;
  const canResize = !readOnly && layout.room;
  return switcher+`<div class="reception-floor">
    <div class="reception-floor-toolbar"><div class="actions" role="group" aria-label="Floor plan zoom">
      <button type="button" class="secondary" id="reception-floor-zoom-out" data-action="reception-floor-zoom" data-id="out" aria-label="Zoom out">−</button>
      <output aria-label="Floor plan zoom level"></output>
      <button type="button" class="secondary" id="reception-floor-zoom-in" data-action="reception-floor-zoom" data-id="in" aria-label="Zoom in">+</button>
      <button type="button" class="secondary" id="reception-floor-zoom-fit" data-action="reception-floor-zoom" data-id="fit">Fit room</button>
      ${plan.units.length?button('reception-floor-print','Print floor plan'):''}
    </div>${canResize ? `<div class="reception-floor-size" role="group" aria-labelledby="reception-floor-size-label" aria-describedby="reception-floor-size-help">
      <span id="reception-floor-size-label">Room size</span>
      <div class="reception-floor-size-buttons">
        ${[['wider','More width'],['narrower','Less width'],['deeper','More depth'],['shallower','Less depth']].map(([change,label])=>
          `<button type="button" class="secondary" id="reception-floor-resize-${change}" data-action="reception-floor-resize" data-id="${change}" ${canResizeReceptionFloor(room,change)?'':'disabled'}>${label}</button>`).join('')}
      </div>
    </div>` : ''}</div>
    ${canResize ? '<p class="reception-floor-hint" id="reception-floor-size-help">Resize from the right or bottom edge. Shrinking stops at the outermost table or the minimum room size.</p>' : ''}
    <p class="reception-floor-hint" id="reception-floor-instructions">Drag the room background or use the arrow keys to pan.${readOnly?'':' Drag a table card to move it, or use Move table to enter a position.'}</p>
    <div id="reception-floor-viewport" class="reception-floor-viewport" tabindex="0" role="region" aria-label="Reception floor plan" aria-describedby="reception-floor-instructions">
      <div class="reception-floor-spacer"><div class="reception-floor-surface" data-width="${room.width}" data-height="${room.height}" data-revision="${layout.revision}">${plan.units.map(unit=>receptionTable(plan,unit,people,{...options,point:room.positions.get(unit.id)})).join('')}</div></div>
    </div>
  </div>`;
}

function detailPanel(plan, unit, {readOnly,canDelete,canSeeGuests,canAssign}) {
  const placements = plan.byUnit.get(unit.id), people = new Map(plan.guests.map(g=>[g.id,g]));
  const kind = plan.event === 'ceremony' ? 'row' : 'table';
  const seatSummary = unit.capacity>0 ? `${placements.length} assigned · ${unit.capacity-placements.length} open${unit.reserved?' · Reserved row':''}` : 'No guest seats';
  const roster = placements.filter(p=>people.has(p.guest_id))
    .sort((a,b)=>(a.seat??Infinity)-(b.seat??Infinity) || guestLabel(people.get(a.guest_id)).localeCompare(guestLabel(people.get(b.guest_id))));
  return `<section class="panel seating-detail" aria-labelledby="unit-title">
    ${button('seating-overview','← Full plan','','text-button')}
    <div class="section-head"><div><h2 id="unit-title" tabindex="-1">${esc(unit.label)}</h2><p>${seatSummary}</p></div><div class="actions">${readOnly?'':button('seating-edit','Edit '+kind,unit.id)}${canDelete?button('seating-delete','Remove '+kind,unit.id):''}</div></div>
    <div class="seating-closeup"><div class="seating-drawing">${diagram(unit,canSeeGuests?placements:[],true,canAssign,canSeeGuests || !!unit.seatPositions)}</div>${unit.capacity===0?'':canSeeGuests?`<div><h3>Guest list</h3>${roster.length?`<ul class="seat-roster">${roster.map(p=>{
      const guest=people.get(p.guest_id);
      return `<li><div><strong>${esc(guestLabel(guest))}</strong><small>${esc(plan.households.get(guest.invitation_id).household_name)} · ${p.seat?'Seat '+p.seat:'Any seat'}</small></div><div class="actions">${canAssign?button('seating-number','Seat number',guest.id)+button('seating-person','Move or remove',guest.id):''}</div></li>`;
    }).join('')}</ul>`:'<p>No guests assigned yet.</p>'}${canAssign?button('seating-assign','Assign household',unit.id):''}</div>`:'<p>Guest list access is required to see names.</p>'}</div></section>`;
}

export function renderUnassignedGuests(plan, guests, members, {search,canAssign,selectedGuest,filters}) {
  if (!guests.length) return '<p>No guests awaiting placement.</p>';
  const query = search.trim().toLowerCase();
  const hasSeats = plan.units.some(unit=>unit.capacity>0);
  const sides = new Map(attributionOptions(members));
  const matches = guests.filter(guest => matchesGuestSelections(guest,filters) && (!query || [
    guestLabel(guest),
    plan.households.get(guest.invitation_id).household_name,
    sides.get(guest.invited_by) || sides.get('')
  ].some(value => value.toLowerCase().includes(query))));
  if (!matches.length) return hasGuestSelections(filters)
    ? '<p>No unassigned guests match your filters.</p>'
    : '<p>No unassigned guests match your search.</p>';
  return `<ul class="seat-roster">${matches.map(g=>{
    const name = esc(guestLabel(g)), household = esc(plan.households.get(g.invitation_id).household_name);
    const reply = g.rsvp==='yes'?'Attending':'Awaiting reply';
    if (plan.event==='reception' && canAssign && hasSeats) {
      return `<li><button type="button" class="reception-guest" id="reception-guest-${esc(g.id)}" data-action="reception-guest" data-id="${esc(g.id)}" draggable="true" aria-pressed="${selectedGuest===g.id}"><strong>${name}</strong><small>${household} · ${reply}</small></button></li>`;
    }
    return `<li><div><strong>${name}</strong><small>${household} · ${reply}</small></div>${canAssign&&hasSeats?button('seating-person','Assign',g.id):''}</li>`;
  }).join('')}</ul>`;
}

export function unassignedGuests(plan) {
  return plan.guests.filter(guest => !plan.byGuest.has(guest.id));
}

export function renderSeating(data, event, selectedId,
  {readOnly=false,canDelete=!readOnly,canSeeGuests=true,canAssign=!readOnly&&canSeeGuests,search='',selectedGuest='',filters=guestFilterDefaults(),view='grid'}={}) {
  if (!data.seating_ready) return '<section class="panel"><h2>Our Seating Chart</h2><p>Shared seating will be available once the seating database update is applied.</p></section>';
  const plan = seatingPlan(data,event), ceremony = event === 'ceremony';
  const selected = plan.units.find(u=>u.id===selectedId);
  const controls = `<section class="page-heading"><div><h2>Our Seating Chart</h2><p>${ceremony?'Reserve the family rows, assign every seat, or leave the ceremony open.':'Arrange tables and assign reception guests.'}</p></div><div class="actions" role="group" aria-label="Seating plan">${['reception','ceremony'].map(key=>`<button type="button" class="secondary" data-action="seating-event" data-id="${key}" aria-pressed="${event===key}">${key==='reception'?'Reception':'Ceremony'}</button>`).join('')}</div></section>`;
  if (selected) return controls+detailPanel(plan,selected,{readOnly,canDelete,canSeeGuests,canAssign});
  const unassigned = unassignedGuests(plan);
  const assigned = plan.units.reduce((n,u)=>n+plan.byUnit.get(u.id).length,0);
  const open = plan.units.reduce((n,u)=>n+u.capacity,0)-assigned;
  const summary = `${assigned} assigned · ${open} open seats${canSeeGuests?` · ${unassigned.length} unassigned guests`:''}`;
  const sidebar = canSeeGuests?`<section class="panel ${ceremony?'':'reception-sidebar'}" aria-labelledby="unassigned-title"><h3 id="unassigned-title">Unassigned guests</h3>
    <div class="seating-filters" role="group" aria-label="Filter unassigned guests">
      <div class="guest-filters seating-filter-fields">
        <div>${input('seating-search','Search unassigned guests',search,'search','placeholder="Name, household, or side"')}</div>
        ${renderGuestFilters('seating',filters,false)}
      </div>
      ${renderClearGuestFilters('seating',filters)}
    </div>
    <div id="unassigned-guest-results" aria-live="polite" ${ceremony?'':'tabindex="0" role="region" aria-label="Unassigned guest results"'}>${renderUnassignedGuests(plan,unassigned,data.members||[],{search,canAssign,selectedGuest,filters})}</div>
  </section>`:'';
  if (!ceremony) {
    const people = new Map(plan.guests.map(g=>[g.id,g]));
    const layout = data.reception_layout;
    const room = layout && view==='floor' ? receptionFloor(plan.units,layout.positions,layout.room) : null;
    const interactive = canAssign && plan.units.some(unit=>unit.capacity>0);
    const guide = open===0 ? 'The reception tables are full.'
      : unassigned.length ? 'Drag a guest to an open chair, or select a guest to choose a chair by number.' : '';
    return controls+`<div id="reception-workspace" class="reception-workspace">
      ${interactive?`<div class="reception-placement-bar">
        <p id="reception-status" role="status" data-guide="${guide}">${guide}</p>
        <div id="reception-placement-actions" class="actions" hidden>
          <button type="button" class="secondary" id="reception-choose-chair" data-action="reception-choose-chair">Choose chair by number</button>
          ${button('reception-cancel','Cancel selection','','text-button')}
        </div>
      </div>`:''}
      ${sidebar}
      <section class="panel reception-tables" aria-labelledby="reception-tables-title">
        <div class="section-head"><div><h3 id="reception-tables-title">Reception tables</h3><p>${summary}</p></div>${readOnly?'':button('seating-add','+ Add tables','','')}</div>
        ${plan.units.length?select('seating-unit','Go to a table',[['','Choose…'],...plan.units.map(u=>[u.id,u.label])])
          :`<p>No reception tables yet.${readOnly?'':' Add a table to start seating guests.'}</p>`}
        ${plan.units.length || data.reception_layout?.room
          ? receptionBoard(plan,people,{room,layout,view,canSeeGuests,canAssign,readOnly}) : ''}
      </section>
    </div>`+(room && plan.units.length ? printableFloor(plan,room,data.wedding) : '');
  }
  const board = plan.units.map(u=>{
    const assigned=plan.byUnit.get(u.id);
    return `<button type="button" class="seating-unit" data-action="seating-open" data-id="${esc(u.id)}">${diagram(u,assigned,false,false,canSeeGuests)}<strong>${esc(u.label)}</strong><small>${u.reserved?'Reserved · ':''}${assigned.length} / ${u.capacity} assigned</small></button>`;
  }).join('');
  return controls+`<section class="panel"><div class="section-head"><div><h3>Ceremony rows</h3><p>${summary}</p></div>${readOnly?'':button('seating-add','+ Add rows','','')}</div>
    ${plan.units.length?`${select('seating-unit','Go to a row',[['','Choose…'],...plan.units.map(u=>[u.id,u.label])])}<div class="seating-board ceremony-board"><p class="altar">Altar</p>${board}</div>`:'<p>No reserved seating yet. Add rows if you want a ceremony plan.</p>'}</section>`+sidebar;
}
