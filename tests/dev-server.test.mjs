import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {listenPair,liveReload,preferredPort} from '../scripts/dev-server.mjs';

test('a busy second port releases the first and only automatic mode retries',async t=>{
  const pair=[createServer(),createServer()];
  const busy=createServer();
  t.after(()=>[...pair,busy].forEach(server=>server.close()));
  busy.listen(0,'127.0.0.1');
  await once(busy,'listening');
  const base=busy.address().port-1;
  await assert.rejects(listenPair(pair,base,false),{code:'EADDRINUSE'});
  assert(!pair[0].listening);
  const actual=await listenPair(pair,base,true);
  assert(actual>base);
  assert.deepEqual(pair.map(server=>server.address().port),[actual,actual+1]);
  assert(preferredPort>=12000 && preferredPort<42000);
});

test('frontend saves notify every connected demo over the local event stream',{timeout:8000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'planner-watch-'));
  const file=join(directory,'styles.css');
  const reload=liveReload(directory);
  const server=createServer((req,res)=>reload.subscribe(res));
  t.after(async()=>{
    reload.close();
    server.close();
    await unlink(file).catch(()=>{});
    await rmdir(directory);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const readers=await Promise.all([1,2].map(async()=>{
    const result=await fetch('http://127.0.0.1:'+server.address().port);
    assert.equal(result.headers.get('content-type'),'text/event-stream');
    const reader=result.body.pipeThrough(new TextDecoderStream()).getReader();
    await reader.read();
    return reader;
  }));
  await writeFile(file,'body { color: green }');
  for(const reader of readers){
    assert.match((await reader.read()).value,/data: reload/);
    await reader.cancel();
  }
});
