import test from 'node:test';
import assert from 'node:assert/strict';
import {seatOffset,seatPoint,receptionAssignment,renderSeating,seatingPlan} from '../docs/seating.js';
import {seatingForm} from '../docs/seating-editor.js';

const data={
  seating_ready:true, seating_revisions:{reception:4},
  invitations:[{id:'h',household_name:'Family'},{id:'old',archived:true}],
  guests:[{id:'a',invitation_id:'h',name:'<Alex>',rsvp:'yes'},{id:'b',invitation_id:'h',name:null,rsvp:'pending'},
    {id:'c',invitation_id:'h',rsvp:'no'},{id:'d',invitation_id:'old',rsvp:'yes'}],
  seating_units:[{id:'t',event:'reception',position:1,label:'Head & family',capacity:4,shape:'rectangle'},
    {id:'r',event:'ceremony',position:1,label:'Family',capacity:8,shape:'row',reserved:true}],
  seating_placements:[{guest_id:'a',unit_id:'t',event:'reception',seat:2}]
};
test('seating views count anonymous assignments without exposing a guest roster',()=>{
  const anonymous={...data,invitations:[],guests:[],
    seating_placements:[{unit_id:'t',event:'reception',seat:2}]};
  const options={readOnly:true,canSeeGuests:false};
  const plan=renderSeating(anonymous,'reception','',options);
  assert.match(plan,/1 assigned · 3 open seats/);
  assert.doesNotMatch(plan,/Unassigned guests|numbered chairs|Details &amp; roster|data-action="seating-add"|data-guest-filter/);
  const detail=renderSeating(anonymous,'reception','t',options);
  assert.match(detail,/Guest list access is required to see names/);
  assert.doesNotMatch(detail,/data-action="seating-(?:edit|delete|assign|chair)"/);
});
test('each event has independent assignments and includes active pending companions',()=>{
  const reception=seatingPlan(data,'reception');
  assert.deepEqual(reception.guests.map(g=>g.id),['a','b']);
  assert.equal(reception.byUnit.get('t')[0].seat,2);
  assert.equal(seatingPlan(data,'ceremony').byGuest.size,0);
  assert.match(renderSeating(data,'reception',''),/1 assigned · 3 open seats · 1 unassigned/);
  assert.match(renderSeating(data,'ceremony',''),/Altar/);
  assert.match(renderSeating(data,'ceremony',''),/Reserved · 0 \/ 8/);
});
test('unassigned search matches household, guest name, and inviting side within the current event',()=>{
  const state=structuredClone(data);
  state.members=[{user_id:'maya',display_name:'Maya'}];
  state.guests[0].invited_by='maya';
  const search=(query,event='ceremony',options={})=>renderSeating(state,event,'',{search:query,...options});
  for (const query of ['  aLeX  ','mAy']) {
    const result=search(query);
    assert.match(result,/2 unassigned guests/);
    assert.match(result,/&lt;Alex&gt;/);
    assert.doesNotMatch(result,/Unnamed companion/);
  }
  for (const query of ['famil',' ']) {
    assert.match(search(query),/&lt;Alex&gt;/);
    assert.match(search(query),/Unnamed companion/);
  }
  for (const query of ['together','companion']) {
    assert.match(search(query),/Unnamed companion/);
    assert.doesNotMatch(search(query),/&lt;Alex&gt;/);
  }
  assert.match(search('Maya','reception'),/No unassigned guests match your search/);
  assert.match(search('"<test>'),/value="&quot;&lt;test&gt;"/);
  assert.doesNotMatch(search('Maya','ceremony',{canSeeGuests:false}),/seating-search|&lt;Alex&gt;/);
  assert.doesNotMatch(search('Maya','ceremony',{readOnly:true}),/data-action="seating-person"/);
  state.seating_placements.push({guest_id:'b',unit_id:'t',event:'reception',seat:3});
  assert.match(search('Maya','reception'),/No guests awaiting placement/);
});
test('detail and list navigation use escaped names and numbered seats',()=>{
  const detail=renderSeating(data,'reception','t');
  assert.match(detail,/Head &amp; family/);
  assert.match(detail,/&lt;Alex&gt;/);
  assert.match(detail,/Seat 2/);
  assert.match(detail,/class="chair assigned"/);
  assert.match(renderSeating(data,'reception','removed'),/Go to a table/);
  assert.match(renderSeating({},'reception',''),/database update/);
});
test('seating filters restrict only the eligible unassigned roster',()=>{
  const state=structuredClone(data);
  state.guests[0].tag='Family';
  state.guests[2].tag='Family';
  state.guests.push({id:'e',invitation_id:'h',name:'Casey',tag:'Friends',rsvp:'pending'});
  const filters={tag:['Family','Friends'],rsvp:['yes','pending']};
  const seating=(event,options={})=>renderSeating(state,event,'',{filters,...options});
  const reception=seating('reception');
  assert.match(reception,/1 assigned · 3 open seats · 2 unassigned guests/);
  assert.match(reception,/class="reception-chair occupied" title="Head &amp; family, chair 2, &lt;Alex&gt;"/);
  const sidebar=reception.match(/<section class="panel reception-sidebar"[\s\S]*?<\/section>/)[0];
  assert.match(sidebar,/data-action="reception-guest"[^>]*draggable="true"[^>]*><strong>Casey/);
  assert.doesNotMatch(sidebar,/&lt;Alex&gt;|Unnamed companion|value="no"/);
  assert.match(seating('ceremony'),/&lt;Alex&gt;[\s\S]*Casey/);
  assert.doesNotMatch(seating('ceremony',{readOnly:true}),/data-action="seating-person"/);
  assert.match(seating('reception',{search:'Alex'}),/No unassigned guests match your filters/);
  state.seating_placements.push(...['b','e'].map(guest_id=>({guest_id,unit_id:'t',event:'reception'})));
  assert.match(seating('reception'),/No guests awaiting placement/);
});
test('edits capture the original revision and deletion requires the displayed label',()=>{
  let submit, saved;
  const state=structuredClone(data);
  const ctx={event:'reception',data:state,openForm:(_,fields,cb)=>{submit=cb;},save:(...args)=>{saved=args;}};
  seatingForm('delete','t',ctx);
  state.seating_revisions.reception=5;
  assert.throws(()=>submit({confirm:'wrong'}),/name exactly/);
  submit({confirm:'Head & family'});
  assert.deepEqual(saved,['reception',4,{action:'delete',unit_id:'t'}]);
});
test('large capacities keep the diagram bounded and retain exact assignment numbers',()=>{
  const state=structuredClone(data);
  state.seating_units[0].capacity=100000;
  state.seating_placements[0].seat=99999;
  const detail=renderSeating(state,'reception','t');
  assert.match(detail,/Seat 99999/);
  assert.match(detail,/99999 open/);
  assert.ok(detail.length<5000);
  const board=renderSeating(state,'reception','');
  assert.match(board,/Choose chair by number/);
  assert.ok(board.length<6000);
  assert.equal(receptionAssignment(seatingPlan(state,'reception'),{guestId:'b',revision:4},'t',100000).command.seat,100000);
});

test('the reception board lists eligible guests to the left of tables in saved order',()=>{
  const state=structuredClone(data);
  state.seating_units.unshift({id:'second',event:'reception',position:2,label:'The square',capacity:20,shape:'square'});
  const result=renderSeating(state,'reception','');
  assert.match(result,/Unassigned guests[\s\S]*draggable="true"[\s\S]*Unnamed companion[\s\S]*Family[\s\S]*Reception tables/);
  assert.match(result,/Head &amp; family[\s\S]*The square/);
  assert.match(result,/Head &amp; family, chair 2, &lt;Alex&gt;/);
  assert.match(result,/data-action="reception-chair" data-id="second" data-value="20"/);
  assert.doesNotMatch(result,/data-action="reception-chair" data-id="t" data-value="2"/);
  const readOnly=renderSeating(state,'reception','',{readOnly:true});
  assert.match(readOnly,/Details &amp; roster/);
  assert.doesNotMatch(readOnly,/draggable|data-action="reception-|data-action="seating-add"/);
  const empty=renderSeating({...state,seating_units:[]},'reception','');
  assert.match(empty,/No reception tables yet/);
  assert.doesNotMatch(empty,/draggable|data-action="reception-/);
});

test('exact assignment moves a single guest and validates the revision, occupancy and capacity',()=>{
  const state=structuredClone(data);
  const selection={guestId:'b',revision:4};
  const assign=(seat)=>receptionAssignment(seatingPlan(state,'reception'),selection,'t',seat).command;
  assert.deepEqual(assign(4),{
    action:'assign',household_id:'h',guest_id:'b',split:true,unit_id:'t',seat:4,number_guest_id:'b'
  });
  assert.throws(()=>assign(2),/occupied/);
  assert.throws(()=>assign(5),/within the table/);
  assert.throws(()=>assign(1.5),/within the table/);
  state.seating_units[0].capacity=2;
  state.seating_placements.push({guest_id:'other',unit_id:'t',event:'reception',seat:null});
  assert.throws(()=>assign(1),/table is full/);
  const board=renderSeating(state,'reception','');
  assert.match(board,/2 \/ 2 assigned · Full · 1 any seat/);
  assert.doesNotMatch(board,/data-action="reception-chair"/);
  state.seating_revisions.reception++;
  assert.throws(()=>assign(1),/plan changed/);
  state.seating_revisions.reception--;
  state.seating_placements.push({guest_id:'b',unit_id:'t',event:'reception',seat:null});
  assert.throws(()=>assign(1),/no longer unassigned/);
});

for (const shape of ['round','square','rectangle']) {
  test(shape+' seats can reach and leave every point, including corners and the wrap',()=>{
    const table = {shape,capacity:2,seatPositions:{}};
    const top = seatPoint(table,0);
    assert.equal(top[0],150);
    assert.equal(seatPoint(table,1)[1],212-top[1]);
    assert.equal(seatOffset(shape,150,106,7500),7500);
    for (let offset=0;offset<10000;offset++) {
      table.seatPositions[2] = offset;
      const [x,y] = seatPoint(table,1);
      assert.ok(x>=37 && x<=263 && y>=25 && y<=187);
      assert.equal(seatOffset(shape,x,y),offset);
    }
    table.seatPositions[2] = 0;
    assert.deepEqual(seatPoint(table,1),top);
    table.seatPositions[1] = seatOffset(shape,1000,106);
    assert.equal(table.seatPositions[1],2500);
    assert.deepEqual(seatPoint(table,1),top);
    delete table.seatPositions[1];
    assert.deepEqual(seatPoint(table,0),top);
  });
}

test('a two-seat rectangle shares its custom positions without moving its guest',()=>{
  const state = {...data,seating_units:[{...data.seating_units[0],capacity:2}],
    reception_layout:{positions:{t:{x:28,y:28}},revision:1,seat_positions:{t:{2:625}}}};
  for (const view of ['grid','floor']) {
    const board = renderSeating(state,'reception','',{view});
    assert.match(board,/cx="190" cy="58" r="17".*?>2<\/text>/);
    assert.match(board,/chair 2, &lt;Alex&gt;/);
  }
  const detail = renderSeating(state,'reception','t',{canSeeGuests:false,readOnly:true,canAssign:false});
  assert.match(detail,/cx="190" cy="58"/);
  assert.doesNotMatch(detail,/Alex|seating-edit|chair assigned/);
  assert.deepEqual(data.seating_units[0].seatPositions,undefined);
});
