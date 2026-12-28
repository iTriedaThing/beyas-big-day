import test from 'node:test';
import assert from 'node:assert/strict';
import {installMock} from './fixture.js';
import {seedInventory} from '../scripts/inventory-demo.mjs';
import {inventoryRequest,inventorySnapshot} from '../scripts/inventory-mock.mjs';
import {inventoryPlan} from '../docs/inventory.js';

function demo(second=false) {
  let data;
  const {fetch,WebSocket}=globalThis;
  try {
    installMock(null,{weddingId:crypto.randomUUID(),customize:d=>{data=d;seedInventory(d,second);}});
  } finally {
    Object.assign(globalThis,{fetch,WebSocket});
  }
  const request = (path,body,grants)=>inventoryRequest(data,'rpc/'+path,{w:data.wedding.id,...body},grants);
  const snapshot = grants=>{
    const copy=structuredClone(data);
    inventorySnapshot(copy,grants);
    return copy;
  };
  const save = (row,changes,grants)=>request('save_inventory',{record_id:row.id,expected:row.version??null,kind:row.kind,changes},grants);
  const remove = row=>request('delete_record',{t:'inventory_records',r:row.id,v:row.version});
  const manage = (action,confirmed,grants)=>request('manage_archive',{entry_token:data.archive_entries[0].token,action,confirmed},grants);
  return {data,request,snapshot,save,remove,manage,find:name=>data.inventory.find(r=>r.name===name)};
}

test('setup helper sees counts and instructions without financial, vendor or table links',()=>{
  const {snapshot,save,find}=demo();
  const helper={inventory:'view'};
  const copy=snapshot(helper);
  for (const row of copy.inventory) {
    for (const field of ['unit_cents','cost_cents','expense_id','vendor_id','tables']) assert.ok(!Object.hasOwn(row,field));
  }
  delete copy.seating_units; // outer demo-access projection
  const centerpiece = inventoryPlan(copy).arrangements.find(r=>r.mode==='all');
  assert.equal(centerpiece.required,8);
  assert.match(centerpiece.setup,/Switch on/);
  assert.equal(snapshot({budget:'view'}).inventory,undefined);
  const lamp=find('Lantern');
  assert.equal(save(lamp,{name:'Updated'},helper).status,403);
  const editor={inventory:'edit'};
  assert.equal(save(lamp,{unit_cents:30},editor).status,403);
  assert.equal(save(lamp,{vendor_id:'vendor'},editor).status,403);
  assert.equal(save(centerpiece,{tables:[]},editor).status,403);
  assert.ok(save(lamp,{storage:'Loft'},editor).ok);
  assert.equal(find('Lantern').unit_cents,1500);
  assert.equal(snapshot(helper).inventory.find(r=>r.id===lamp.id).storage,'Loft');
});

test('retries do not duplicate rows and stale writes cannot overwrite subsequent edits',()=>{
  const {data,save,find}=demo();
  const row={kind:'item',id:crypto.randomUUID()};
  const changes={name:'Paper fans',quantity:40};
  assert.ok(save(row,changes).ok);
  assert.ok(save(row,changes).ok);
  assert.equal(data.inventory.filter(r=>r.id===row.id).length,1);
  const first=find(changes.name);
  assert.ok(save(first,{quantity:50}).ok);
  assert.ok(save(first,{quantity:50}).ok);
  assert.equal(save(first,{quantity:60}).status,409);
  assert.equal(find(changes.name).quantity,50);
  const second=demo(true);
  assert.equal(second.request('save_inventory',{w:data.wedding.id,record_id:row.id,kind:row.kind,expected:null,changes}).status,403);
  assert.equal(second.find(changes.name),undefined);
});

test('Edit can unpack and repack without Archive privileges',()=>{
  const {data,save,find}=demo();
  const helper={inventory:'edit'};
  const name='Centerpieces in crate A';
  const free=()=>inventoryPlan(data).arrangements.find(r=>r.name==='Woodland centerpiece').free;
  assert.equal(free(),0);
  assert.ok(save(find(name),{released:true},helper).ok);
  assert.equal(free(),3);
  assert.ok(save(find(name),{released:false},helper).ok);
  assert.equal(free(),0);
  assert.equal(data.archive_entries.length,0);
});

test('two editors trying to pack the last free units cannot both reserve them',()=>{
  const {data,find,save}=demo();
  const lamp=find('Lantern');
  const editors=[crypto.randomUUID(),crypto.randomUUID()];
  const replies=editors.map(id=>save({id,kind:'packing'},
    {name:'Loose lanterns',target_id:lamp.id,quantity:2},{inventory:'edit'}));
  assert.deepEqual(replies.map(r=>r.status),[200,409]);
  assert.equal(inventoryPlan(data).items.find(r=>r.id===lamp.id).free,0);
});

test('invalid changes leave the original plan intact',()=>{
  const {data,save,remove,find}=demo();
  const before=structuredClone(data);
  for (const [name,changes] of [
    ['Woodland centerpiece',{components:[]}],['Head table swag',{tables:[crypto.randomUUID()]}],
    ['Lantern',{unit:'dozen'}],['Lantern',{vendor_id:crypto.randomUUID()}],
    ['Firefly Home order',{received:0}],['Firefly Home order',{expense_id:crypto.randomUUID()}],
    ['Linen napkin rental',{cost_cents:352000}]
  ]) assert.equal(save(find(name),changes).status,409,name);
  for (const name of ['Lantern','Altar greenery','Padded crate A']) assert.equal(remove(find(name)).status,409,name);
  assert.deepEqual(data,before);
  assert.ok(save(find('Linen napkin rental'),{cost_cents:351000},{inventory:'edit',budget:'view'}).ok);
});

test('category archive masks the link, protects labels and restores the same category',()=>{
  const {snapshot,remove,manage,find}=demo();
  const category=find('Lighting');
  assert.ok(remove(category).ok);
  assert.ok(remove(category).ok);
  assert.equal(snapshot({archive:'view'}).archive_entries.length,0);
  const reader=snapshot({archive:'view',inventory:'view'});
  assert.equal(reader.archive_entries[0].can_restore,false);
  assert.equal(reader.inventory.find(r=>r.name==='Lantern').category_id,undefined);
  assert.equal(manage('restore',null,{archive:'edit',inventory:'view'}).status,403);
  assert.ok(manage('restore',null,{archive:'edit',inventory:'edit'}).ok);
  assert.equal(snapshot().inventory.find(r=>r.name==='Lantern').category_id,category.id);
  assert.equal(find('Lighting').version,2);
});

test('restore checks active dependencies and purge needs the exact preview',async()=>{
  const {data,remove,manage,find}=demo();
  const packing=find('Centerpieces in crate A');
  assert.ok(remove(packing).ok);
  assert.ok(remove(find('Padded crate A')).ok);
  assert.equal(manage('restore').status,409);
  const impact=await manage('preview').json();
  assert.deepEqual(impact,{inventory_records:[{id:packing.id,label:packing.name}]});
  assert.equal(manage('purge',{}).status,409);
  assert.ok(manage('purge',impact).ok);
  assert.equal(data.archive_entries.length,1);
  assert.ok(manage('restore').ok);
  assert.equal(data.archive_entries.length,0);
  assert.equal(find(packing.name),undefined);
});
