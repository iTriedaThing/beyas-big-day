import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker,{maintain} from '../beta-interest/worker.mjs';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../beta-interest/schema.sql',import.meta.url),'utf8'));
  const env = {OPEN:'yes',MAIL:'yes',BETA_FROM:'test@example.invalid',BETA_KEY:'fiction',
    THROTTLE:{limit:async()=>({success:true})},
    INTEREST:{prepare(sql) {
      const query = db.prepare(sql);
      return {
        all:()=>({results:query.all()}), run:()=>query.run(),
        bind:(...args)=>({run:()=>({...query.run(...args),success:true})})
      };
    }}
  };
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
    sent.push(JSON.parse(options.body).to[0]);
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
  assert.equal(keys.length,3);
  assert.equal(keys[1],keys[2]);
});
