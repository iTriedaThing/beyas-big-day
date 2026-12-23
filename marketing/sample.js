import {
  cents, summarize, guestSummary, seatingPlan, receptionAssignment, unassignedGuests,
  itineraryRecord, itineraryRows, seatPoint
} from './demo-core.js';

export const limits = {payments: 5, rsvp: 6, seats: 3, timeline: 5};
export const replies = {yes: 'Attending', pending: 'Pending', no: 'Declined'};
export const shapes = {round: 'Round', rectangle: 'Rectangular', square: 'Square'};

export function sampleWedding() {
  return {
    payments: [
      {id:'venue', name:'Willow House', agreed_cents:560000, paid:140000},
      {id:'photos', name:'Photography', agreed_cents:240000, paid:80000}
    ],
    rsvp: [
      {id:'alex', name:'Alex Rivera', rsvp:'yes'},
      {id:'sam', name:'Sam Rivera', rsvp:'yes'},
      {id:'morgan', name:'Morgan Chen', rsvp:'pending'}
    ],
    seats: [
      {id:'garden', name:'Garden table', shape:'round', capacity:6, seatPositions:{}}
    ],
    timeline: [
      {id:'ready', name:'Getting ready', start_time:'09:00'},
      {id:'ceremony', name:'Our ceremony', start_time:'11:00'}
    ],
    placements: [{event:'reception', guest_id:'alex', unit_id:'garden', seat:2}],
    nextId: 1
  };
}

export function budget(sample) {
  return summarize({
    expenses: sample.payments,
    payments: sample.payments.map(row => ({expense_id:row.id, amount_cents:row.paid, kind:'payment'})),
    quotes:[], categories:[], installments:[]
  });
}

function people(sample) {
  return {
    invitations:sample.rsvp.map(g => ({id:g.id})),
    guests:sample.rsvp.map(g => ({...g, invitation_id:g.id}))
  };
}

export function repliesSummary(sample) {
  const {invitations, guests} = people(sample);
  return guestSummary(invitations, guests);
}

export function schedule(sample) {
  return itineraryRows({itinerary_items:sample.timeline.map(row => ({
    ...row, ...itineraryRecord({title:row.name, start_time:row.start_time, track:'Together', day_offset:0})
  }))});
}

export function reception(sample) {
  const plan = seatingPlan({
    ...people(sample),
    seating_units:sample.seats.map((table, position) => ({...table, position, event:'reception'})),
    seating_placements:sample.placements, seating_revisions:{}
  }, 'reception');
  return {...plan, waiting:unassignedGuests(plan)};
}

export function placeGuest(sample, guestId, tableId, seat) {
  const plan = reception(sample);
  const {command} = receptionAssignment(plan, {guestId, revision:plan.revision}, tableId, seat);
  sample.placements.push({
    event:'reception', guest_id:command.guest_id, unit_id:command.unit_id, seat:command.seat
  });
}

export function unseat(sample, guestId) {
  sample.placements = sample.placements.filter(p => p.guest_id !== guestId);
}

export function overlap(table) {
  const points = Array.from({length:table.capacity}, (_, i) => seatPoint(table, i));
  for (const [i,[x,y]] of points.entries()) {
    const other = points.findIndex(([a,b],j) => j > i && Math.hypot(x-a,y-b) < 32);
    if (other !== -1) return [i+1, other+1];
  }
}

// Validate the entire edit before changing the in-memory sample.
export function saveRow(sample, section, id, fields) {
  const rows = sample[section];
  const current = rows.find(item => item.id === id);
  if (!current && rows.length >= limits[section]) throw Error('This sample is full. Edit an existing entry instead.');
  const name = fields.name.trim();
  if (!name || name.length > 32) throw Error('Enter a name of 1 to 32 characters.');
  const row = {id:current?.id || 'sample'+sample.nextId, name};
  if (section === 'payments') {
    row.agreed_cents = cents(fields.amount);
    row.paid = cents(fields.paid || '0');
    if (row.paid > row.agreed_cents) throw Error('Keep the payment within the agreed price in this sample.');
  } else if (section === 'rsvp') {
    if (!Object.hasOwn(replies, fields.rsvp)) throw Error('Choose a reply.');
    row.rsvp = fields.rsvp;
    if (row.rsvp === 'no') unseat(sample, row.id);
  } else if (section === 'timeline') {
    row.start_time = itineraryRecord({title:name, start_time:fields.time, track:'Together', day_offset:0}).start_time;
  } else if (section === 'seats') {
    const {shape, capacity, seatPositions} = fields;
    if (!Object.hasOwn(shapes, shape) || ![4,6,8].includes(capacity)) throw Error('Choose a table shape and size.');
    if (sample.placements.some(p => p.unit_id === row.id && p.seat > capacity)) {
      throw Error('Free the higher numbered chairs before reducing the table size.');
    }
    Object.assign(row, {shape, capacity, seatPositions:{...seatPositions}});
    const pair = overlap(row);
    if (pair) throw Error('Move chairs '+pair.join(' and ')+' apart before saving.');
  }
  if (current) Object.assign(current,row);
  else {
    rows.push(row);
    sample.nextId++;
  }
  return row;
}
