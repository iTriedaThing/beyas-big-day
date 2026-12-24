import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoCore} from '../scripts/sync-demo-core.mjs';
import {seatPoint,seatOffset,ring} from '../marketing/demo-core.js';
import {
  sampleWedding, budget, repliesSummary, schedule, saveRow, reception, placeGuest, unseat
} from '../marketing/sample.js';

test('public demo matches the approved planner declarations and uses only in-memory state',async()=>{
  const source = async name => (await readFile(new URL('../marketing/'+name+'.js',import.meta.url),'utf8')).replaceAll('\r\n','\n');
  assert.equal(await source('demo-core'),await demoCore(),'Review planner changes and run node scripts/sync-demo-core.mjs');
  for (const file of ['demo','demo-core','demo-seating','sample']) {
    const js = await source(file);
    assert.doesNotMatch(js,/fetch\s*\(|supabase|XMLHttpRequest|localStorage|indexedDB|sessionStorage|document\.cookie|sendBeacon|https?:\/\//i);
  }
  assert.match(ring([[1,'red']],2,'One of two'),/stroke-dasharray="50 50"/);
});

test('budget keeps exact cents, supports edits and rejects invalid partial payments atomically',()=>{
  const sample = sampleWedding();
  const add = fields => saveRow(sample,'payments',null,{name:'Flowers',...fields});
  const item = add({amount:'245.25',paid:'90.25'});
  assert.equal(budget(sample).owed,595500);
  assert.equal(budget(sample).paid,229025);
  assert.throws(()=>add({amount:'4.999'}));
  assert.throws(()=>add({amount:'10',paid:'11'}));
  assert.equal(sample.payments.length,3);
  saveRow(sample,'payments',item.id,{name:'Roses',amount:'245.25',paid:'245.25'});
  assert.equal(budget(sample).owed,580000);
  assert.equal(sample.payments.length,3);
});

test('pending guests can be seated, a decline frees the seat, and another page starts fresh',()=>{
  const sample = sampleWedding();
  const guest = saveRow(sample,'rsvp',null,{name:'Taylor Reed',rsvp:'pending'});
  assert.equal(repliesSummary(sample).pending,2);
  placeGuest(sample,guest.id,'garden',4);
  assert.throws(()=>placeGuest(sample,'sam','garden',4),/occupied/);
  assert.throws(()=>placeGuest(sample,guest.id,'garden',5),/unassigned/);
  saveRow(sample,'rsvp',guest.id,{name:'Taylor',rsvp:'no'});
  assert.equal(repliesSummary(sample).no,1);
  assert.ok(!reception(sample).byGuest.has(guest.id));
  assert.throws(()=>placeGuest(sample,guest.id,'garden',4));
  placeGuest(sample,'sam','garden',4);
  unseat(sample,'sam');
  assert.equal(reception(sample).waiting.length,2);
  assert.equal(repliesSummary(sampleWedding()).invited,3);
});

test('moving a chair retains its guest and prevents inaccessible seats',()=>{
  const sample = sampleWedding();
  const before = sample.seats[0];
  const update = fields => saveRow(sample,'seats','garden',{...before,...fields});
  const offset = seatOffset('round',230,106);
  update({seatPositions:{2:offset}});
  assert.deepEqual(seatPoint(before,1),[230,106]);
  assert.equal(reception(sample).byGuest.get('alex').seat,2);
  assert.throws(()=>update({seatPositions:{2:0}}),/apart/);
  assert.equal(before.seatPositions[2],offset);
  placeGuest(sample,'sam','garden',6);
  assert.throws(()=>update({capacity:4}),/higher numbered/);
  assert.equal(before.capacity,6);
});

test('itinerary inserts and reorders activities by time',()=>{
  const sample = sampleWedding();
  const event = saveRow(sample,'timeline',null,{name:'Photos',time:'10:00'});
  assert.deepEqual(schedule(sample).map(i=>i.title),['Getting ready','Photos','Our ceremony']);
  saveRow(sample,'timeline',event.id,{name:'Photos',time:'12:00'});
  assert.equal(schedule(sample).at(-1).title,'Photos');
  assert.throws(()=>saveRow(sample,'timeline',null,{name:'Late',time:'26:00'}));
});

test('each sample is intentionally small and still editable at the limit',()=>{
  const sample = sampleWedding();
  for (const [section,extra,fields] of [
    ['payments',3,{amount:'56'}],['rsvp',3,{rsvp:'yes'}],
    ['seats',2,{shape:'square',capacity:4}],['timeline',3,{time:'11:45'}]
  ]) {
    const add = (name,id) => saveRow(sample,section,id,{...fields,name});
    for(let i=1;i<=extra;i++) add('Sample '+i);
    assert.throws(()=>add('Extra'),/full/);
    const last = sample[section].at(-1);
    add('Edited',last.id);
    assert.equal(last.name,'Edited');
  }
});
