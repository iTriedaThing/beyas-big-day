import test from 'node:test';
import assert from 'node:assert/strict';
import {activityFields,activityRecord,readClock} from '../docs/itinerary-form.js';
import {itineraryRows,renderItinerary} from '../docs/itinerary.js';

const names=['Iris','Rowan'],vendors=[{id:'a',name:'Venue'},{id:'b',name:'Photos'}];
const base={title:'Photoshoot',start_hour:'12',start_minute:'05',start_period:'PM',partner0:'on',end_period:'PM'};
test('blank end, partial time rejection, noon, midnight and overnight',()=>{
  assert.equal(readClock(base,'start'),'12:05');
  assert.equal(readClock({...base,start_period:'AM'},'start'),'00:05');
  assert.equal(readClock(base,'end'),'');
  for(const patch of [{end_hour:'1'},{end_minute:'2'},{end_hour:'13',end_minute:'00'},{end_hour:'1',end_minute:'60'}])
    assert.throws(()=>readClock({...base,...patch},'end'));
  const html=activityFields(null,names,vendors);
  assert.equal(html.match(/placeholder="(HH|MM)" maxlength="2" pattern="[^"]+" value=""/g).length,4);
  assert.equal(html.match(/type="radio"[^>]+checked/g).length,2);
});
test('combined selections filter once and retain each link on edit',()=>{
  const item=activityRecord({...base,partner1:'on',custom:'on',custom_name:' Family ',vendor0:'on',vendor1:'on'},names,vendors);
  assert.equal(item.track,'Together');
  assert.equal(item.custom_track,'Family');
  assert.equal(item.vendor_id,'a');
  assert.deepEqual(item.extra_vendor_ids,['b']);
  const data={itinerary_ready:true,itinerary_partners:names,itinerary_items:[item],vendors,wedding:{}};
  for(const filter of ['','Iris','Rowan','Family','Together'])assert.deepEqual(itineraryRows(data,filter),[item]);
  assert.match(renderItinerary(data),/Venue · Photos/);
  const html=activityFields(item,names,vendors);
  assert.equal(html.match(/type="checkbox"[^>]+checked/g).length,5);
  assert.match(html,/value="Family"/);
  assert.match(activityFields({...item,extra_vendor_ids:null},names,vendors),/name="vendor0" checked/);
});
test('custom only, missing selections and restricted vendor edits',()=>{
  const only=activityRecord({...base,partner0:false,custom:true,custom_name:'Band'},names,null);
  assert.equal(only.track,'Band');
  assert(!('vendor_id' in only||'extra_vendor_ids' in only));
  assert.throws(()=>activityRecord({...base,partner0:false},names,vendors));
  assert.throws(()=>activityRecord({...base,custom:true,custom_name:' '},names,vendors));
});
