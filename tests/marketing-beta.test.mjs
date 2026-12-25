import test from 'node:test';
import assert from 'node:assert/strict';
import {localDatabase,preview} from '../beta-interest/local.mjs';
import {once} from 'node:events';
import worker,{maintain} from '../beta-interest/worker.mjs';

function fixture() {
  const {db,INTEREST}=localDatabase();
  const env = {OPEN:'yes',MAIL:'yes',BETA_KEY:'fiction',INTEREST,
    THROTTLE:{limit:async()=>({success:true})}};
  function post(values={},extra='') {
    const origin = 'https://www.ourbigdayplanner.com';
    const body = new URLSearchParams({email:'A@example.invalid',ritual:'tea',consent:'yes',...values})+extra;
    return worker.fetch(new Request(origin+'/beta-interest',{method:'POST',body,headers:{
      Origin:origin,Accept:'application/json','Content-Type':'application/x-www-form-urlencoded',
      'Content-Length':String(body.length),'CF-Connecting-IP':'192.0.2.1'
    }}),env);
  }
  return {db,env,post};
}

test('one short answer, consent and a single safe address required',async()=>{
  const {post,db}=fixture();
  for (const values of [{ritual:'  '},{consent:''},{detail:'x'.repeat(301)},{email:'a,b@example.invalid'},
    {email:'x@example.invalid\r\nBcc:x@example.invalid'},{website:'bot'},{other:'unknown'}]) {
    assert.equal((await post(values)).status,400);
  }
  assert.equal((await post({},'&email=b@example.invalid')).status,400);
  assert.equal((await post({ritual:'',detail:'☕'.repeat(150)})).status,200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM interest').get().n,1);
});

test('concurrent duplicates preserve original, no echo, two private mail jobs, expiry even with mail off',async()=>{
  const {post,env,db}=fixture();
  const both=await Promise.all([post(),post({email:'a@example.invalid',ritual:'changed'})]);
  assert.equal(both[0].status,200);
  assert.equal(await both[0].text(),await both[1].text());
  assert.equal(db.prepare('SELECT ritual FROM interest').get().ritual,'tea');
  const sent=[];
  const fake=async(url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    assert.doesNotMatch(options.body,/tea|changed/);
    const message = JSON.parse(options.body);
    assert.equal(message.reply_to,'beta@ourbigdayplanner.com');
    if (!sent.length) assert.doesNotMatch(options.body,/a@example.invalid/);
    else assert.equal(message.from,'Our Big Day <beta@ourbigdayplanner.com>');
    sent.push(message.to[0]);
    return Response.json({id:'fake'});
  };
  await maintain(env,fake);
  await maintain(env,fake);
  assert.deepEqual(sent,['beta@ourbigdayplanner.com','a@example.invalid']);
  db.exec("UPDATE interest SET requested_at=datetime('now','-90 days')");
  await maintain({...env,MAIL:'no'});
  assert.equal(db.prepare('SELECT count(*) AS n FROM interest').get().n,0);
});

test('failed delivery leaves durable pending state and stable retry key',async()=>{
  const {post,env,db}=fixture();
  await post();
  const keys=[];
  const fake=async(url,options)=>{
    keys.push(options.headers['Idempotency-Key']);
    return keys.length===2 ? new Response(null,{status:503}) : Response.json({id:'fake'});
  };
  await assert.rejects(maintain(env,fake));
  assert.equal(db.prepare('SELECT acknowledged FROM interest').get().acknowledged,0);
  await maintain(env,fake);
  assert.equal(keys.length,2);
  db.exec("UPDATE interest SET last_attempt=datetime('now','-16 minutes')");
  await maintain(env,fake);
  assert.equal(keys.length,3);
  assert.equal(keys[1],keys[2]);
});


test('parallel jobs cannot double-send or exceed rolling budget',async()=>{
  const {post,env,db}=fixture();
  let count=0;
  const fake=async()=>{count++;return Response.json({id:'fake'})};
  for(let i=0;i<10;i++) await post({email:i+'@example.invalid'});
  assert.equal((await post({email:'extra@example.invalid'})).status,429);
  assert.equal((await post({email:'0@example.invalid'})).status,429);
  await Promise.all([maintain(env,fake),maintain(env,fake)]);
  assert.equal(count,10);
  await maintain(env,fake);
  // Deleting an application frees space but cannot reset the mail budget.
  db.exec("DELETE FROM interest WHERE email='0@example.invalid'");
  assert.equal((await post({email:'extra@example.invalid'})).status,200);
  await assert.rejects(maintain(env,fake),/budget/);
  assert.equal(count,20);
  db.exec("UPDATE mail_attempt SET at=datetime('now','-25 hours'); UPDATE interest SET last_attempt=NULL");
  await maintain(env,fake);
  assert.equal(count,22);
});

test('rejects self-addressed submissions and never sends expired or disabled jobs',async()=>{
  const {post,env,db}=fixture();
  assert.equal((await post({email:'beta@ourbigdayplanner.com'})).status,400);
  await post();
  await maintain({...env,MAIL:'no'},assert.fail);
  await assert.rejects(maintain({...env,BETA_KEY:''},assert.fail),/configuration/);
  db.exec("UPDATE interest SET requested_at=datetime('now','-21 hours')");
  await maintain(env,assert.fail);
  assert.equal(db.prepare('SELECT count(*) AS n FROM mail_attempt').get().n,0);
});

test('preview includes the demos, isolates local POSTs, supports native form and JSON',async t=>{
  const server=preview();
  server.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const page=await fetch(origin);
  assert.match(page.headers.get('Content-Security-Policy'),/form-action 'self'/);
  const html=await page.text();
  assert.match(html,/Request beta access/);
  assert.match(html,/src="site.js"/);
  assert.doesNotMatch(html,/https:\/\/app\.ourbigdayplanner/);
  for (const asset of ['form.css','form.js','demo.js','site.js','demo-core.js']) {
    assert.equal((await fetch(origin+'/'+asset)).status,200);
  }
  assert.equal((await fetch(origin+'/worker.mjs')).status,404);
  const body=new URLSearchParams({email:'pair@example.invalid',detail:'pie',consent:'yes'});
  const send=(Origin,Accept)=>fetch(origin+'/beta-interest',{method:'POST',body,headers:{Origin,Accept}});
  assert.equal((await send('null','text/html')).status,403);
  const native=await send(origin,'text/html');
  assert.equal(native.status,200);
  assert.match(await native.text(),/invitation/);
  assert.equal((await (await send(origin,'application/json')).json()).accepted,true);
});
