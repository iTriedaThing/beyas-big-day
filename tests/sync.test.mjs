import test from 'node:test';
import assert from 'node:assert/strict';
import {subscribe} from '../docs/api.js';
import {createPlannerSync} from '../docs/sync.js';

function clock(t) {
  t.mock.timers.enable({apis:['Date','setInterval','setTimeout'],now:0});
  return async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
}

test('owner reconciliation is capped at 120 seconds, with 20 seconds for unconfirmed or failed reads',async t=>{
  const tick=clock(t), calls=[];
  let success=true;
  const sync=createPlannerSync(async()=>{calls.push(Date.now());return success;},()=>false);
  await sync.refresh();
  await tick(20000);
  await tick(20000);
  assert.deepEqual(calls,[0,20000,40000]);
  sync.setHealthy(true);
  await tick(90000);
  sync.setHealthy(true);
  await tick(29999);
  assert.equal(calls.length,3,'health does not reset the deadline');
  success=false;
  await tick(1);
  success=true;
  await tick(20000);
  assert.deepEqual(calls.slice(3),[160000,180000]);
  await tick(30000);
  assert.equal(calls.length,5);
  sync.setHealthy(false);
  await tick(0);
  assert.equal(calls.at(-1),210000,'overdue fallback starts immediately');
  await tick(20000);
  assert.equal(calls.at(-1),230000);
});

test('save echoes in either order, bursts and simultaneous return signals share reads',async t=>{
  const tick=clock(t);
  let count=0;
  const sync=createPlannerSync(async()=>{count++;return true;},()=>false);
  sync.setHealthy(true);
  for (const saveFirst of [false,true]) {
    const first=saveFirst?sync.afterSave():sync.changed();
    await tick(100);
    const second=saveFirst?sync.changed():sync.afterSave();
    assert.equal(first,second);
    for(let i=0;i<30;i++)sync.changed();
    await tick(50);
    await first;
  }
  assert.equal(count,2);
  sync.changed();
  sync.changed();
  await sync.refresh();
  await tick(200);
  assert.equal(count,3,'manual refresh consumes the queued batch');
});

test('one trailing snapshot covers changes committed during a slow read',async t=>{
  const tick=clock(t), delayed=Promise.withResolvers();
  let count=0;
  const sync=createPlannerSync(async()=>{if(++count===1)await delayed.promise;return true;},()=>false);
  const first=sync.refresh();
  sync.changed();
  await tick(150);
  sync.changed();
  await tick(150);
  const saved=sync.afterSave();
  assert.equal(count,1);
  delayed.resolve();
  await Promise.all([first,saved]);
  assert.equal(count,2);
});

test('hidden and retired weddings do not poll or drain stale queued work',async t=>{
  const tick=clock(t), delayed=Promise.withResolvers();
  let count=0, hidden=false;
  const sync=createPlannerSync(async()=>{if(++count===2)await delayed.promise;return true;},()=>hidden);
  await sync.refresh();
  sync.changed();
  hidden=true;
  sync.pause();
  sync.changed();
  await tick(120000);
  assert.equal(count,1);
  hidden=false;
  const returning=sync.changed();
  await tick(150);
  sync.changed();
  await tick(150);
  sync.stop();
  delayed.resolve();
  await returning;
  await tick(120000);
  assert.equal(count,2);
});

test('a late partner event after a save gets its own read and canceled batches release waiting callers',async t=>{
  const tick=clock(t);
  let count=0;
  const sync=createPlannerSync(async()=>{count++;return true;},()=>false);
  sync.setHealthy(true);
  const saved=sync.afterSave();
  await tick(150);
  await saved;
  await tick(10);
  sync.changed();
  await tick(150);
  assert.equal(count,2);
  const pending=sync.afterSave();
  sync.stop();
  await pending;
  await tick(120000);
  assert.equal(count,2);
});

function channel(t) {
  const tick=clock(t), sockets=[], health=[], changes=[];
  const original=globalThis.WebSocket;
  globalThis.WebSocket=class {
    static OPEN=1;
    readyState=1;
    constructor(){sockets.push(this);}
    send(raw){this.last=JSON.parse(raw);}
    close(){this.readyState=3;this.onclose?.();}
    receive(event,payload,ref){this.onmessage({data:JSON.stringify({event,payload,ref})});}
    join(bindings=this.last.payload.config.postgres_changes) {
      this.receive('phx_reply',{status:'ok',response:{postgres_changes:bindings}},'1');
    }
    ready(){this.receive('system',{status:'ok',extension:'postgres_changes'});}
  };
  const api={session:{access_token:'test'},url:'https://fixture.supabase.co',key:'test'};
  const stop=subscribe(api,'abc',()=>changes.push(Date.now()),ok=>health.push(ok),['guests','tasks']);
  t.after(()=>{stop();globalThis.WebSocket=original;});
  sockets[0].onopen();
  return {tick,sockets,health,changes,stop};
}

test('matching bindings and database readiness are required, then only matching heartbeat replies count',async t=>{
  const {tick,sockets,health,changes,stop}=channel(t);
  const socket=sockets[0];
  socket.join();
  socket.receive('system',{status:'ok',extension:'system'});
  assert.deepEqual(health,[]);
  socket.ready();
  assert.deepEqual(health,[true]);
  await tick(25000);
  assert.equal(socket.last.event,'heartbeat');
  socket.receive('phx_reply',{status:'ok'},socket.last.ref);
  await tick(25000);
  socket.receive('phx_reply',{status:'ok'},'2');
  await tick(10000);
  assert.deepEqual(health,[true,false]);
  await tick(5000);
  assert.equal(sockets.length,2);
  sockets[1].onopen();
  sockets[1].ready();
  sockets[1].join();
  socket.receive('postgres_changes',{});
  sockets[1].receive('postgres_changes',{});
  assert.equal(changes.length,1);
  assert.deepEqual(health,[true,false,true]);
  stop();
  await tick(120000);
  assert.equal(sockets.length,2);
});

test('partial subscriptions, silent joins and channel errors return to fallback',async t=>{
  const {tick,sockets,health}=channel(t);
  sockets[0].join(sockets[0].last.payload.config.postgres_changes.slice(1));
  assert.deepEqual(health,[false]);
  await tick(5000);
  sockets[1].onopen();
  sockets[1].join();
  await tick(15000);
  assert.deepEqual(health,[false,false]);
  await tick(5000);
  sockets[2].onopen();
  sockets[2].join();
  sockets[2].ready();
  sockets[2].receive('system',{status:'error',extension:'postgres_changes'});
  assert.deepEqual(health,[false,false,true,false]);
});
