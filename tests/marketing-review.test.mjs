import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {reviewPreview} from '../beta-interest/review-local.mjs';
import {intake} from '../beta-interest/intake.mjs';
import {closedBuild} from '../beta-interest/closed-build.mjs';
import {preview,localDatabase} from '../beta-interest/local.mjs';

test('closed Worker refuses valid submissions even if a flag is changed',async()=>{
  const source=closedBuild();
  assert.doesNotMatch(source,/api\.resend|BETA_KEY|scheduled\(|\/reviews/);
  const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const origin='https://www.ourbigdayplanner.com';
  const body='email=a%40example.invalid&consent=yes&detail=coffee';
  const res=await worker.fetch(new Request(origin+'/beta-interest',{method:'POST',body,
    headers:{Origin:origin,'CF-Connecting-IP':'192.0.2.9','Content-Length':String(body.length),
      'Content-Type':'application/x-www-form-urlencoded'}}),
    {OPEN:'yes',MAIL:'yes',INTEREST:{prepare:assert.fail},THROTTLE:{limit:assert.fail}});
  assert.equal(res.status,503);
  assert.equal((await worker.fetch(new Request(origin+'/reviews'),{})).status,403);
});

test('only local fictional reviews can be changed, stale or impossible decisions fail',async t=>{
  const server=reviewPreview();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const list=()=>fetch(origin+'/reviews').then(r=>r.json());
  const body=(row,to)=>({id:row.id,revision:row.revision,from:row.review_status,to});
  const save=async(data,source=origin)=> (await fetch(origin+'/reviews',{method:'POST',
    headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(data)})).status;
  const rows=await list();
  assert.ok(rows.every(r=>r.email.endsWith('@example.invalid') && !r.notified_id));
  const app=rows[0];
  assert.equal(await save(body(app,'approved'),'https://foreign.invalid'),403);
  assert.equal(await save(body(app,'invited')),400);
  assert.equal(await save(body(app,'approved')),200);
  assert.equal(await save(body(app,'declined')),409);
  const approved=(await list()).find(r=>r.id===app.id);
  assert.equal(approved.review_status,'approved');
  assert.equal(approved.revision,1);
  assert.equal(approved.ritual,app.ritual);
  assert.equal(await save(body(approved,'invited')),200);
  assert.equal((await fetch(origin+'/worker.mjs')).status,404);
  assert.equal((await fetch(origin+'/beta-interest',{method:'POST'})).status,404);
  assert.equal((await intake(new Request('https://www.ourbigdayplanner.com/reviews'),{OPEN:'yes'})).status,403);
});

test('a local form submission reaches a separate review screen exactly once',async t=>{
  const storage=localDatabase();
  const form=preview(storage), operator=reviewPreview(storage);
  t.after(()=>{operator.close();form.close();});
  const url=async server=>{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  };
  const origin=await url(form), reviews=await url(operator)+'/reviews';
  const email='test-pair@example.invalid';
  const submit=ritual=>fetch(origin+'/beta-interest',{method:'POST',headers:{Origin:origin},
    body:new URLSearchParams({email,ritual,detail:'Handmade menus',consent:'yes'})});
  assert.equal((await fetch(origin+'/reviews')).status,404);
  assert.equal((await submit('Picnics ☀')).status,200);
  assert.equal((await submit('Duplicate')).status,200);
  const rows=(await (await fetch(reviews)).json()).filter(r=>r.email===email);
  assert.equal(rows.length,1);
  const [row]=rows;
  assert.equal(row.ritual,'Picnics ☀');
  assert.equal(row.detail,'Handmade menus');
  assert.equal(row.review_status,'pending');
  assert.equal(row.notified+row.acknowledged+row.attempts,0);
  const change=to=>fetch(reviews,{method:'POST',headers:{Origin:new URL(reviews).origin,
    'Content-Type':'application/json'},body:JSON.stringify({id:row.id,revision:0,from:'pending',to})});
  const results=await Promise.all([change('waitlisted'),change('approved')]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
});
