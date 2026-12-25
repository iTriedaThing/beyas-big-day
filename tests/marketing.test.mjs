import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, stat} from 'node:fs/promises';
import worker from '../beta-interest/worker.mjs';

const site = new URL('../marketing/', import.meta.url);
const read = path => readFile(new URL(path,site),'utf8');
const canonical = 'https://www.ourbigdayplanner.com/';

test('public page has local assets, real anchors and no active enrollment',async()=>{
  const html = await read('index.html');
  const css = await read('site.css');
  assert.ok(html.includes('rel="canonical" href="'+canonical+'"'));
  assert.doesNotMatch(html, /<form|supabase|example\.invalid|Aisle Assist/i);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  for (const [,link] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
    if (link.startsWith('#')) assert.ok(ids.includes(link.slice(1)),link);
    else if (!link.startsWith('images/')) assert.equal(link,'https://app.ourbigdayplanner.com/');
  }
  const paths = new Set((html+css).match(/images\/[\w-]+\.(?:webp|svg|png|jpg)/g));
  for (const asset of [...paths,'site.js','site.css','404.html','_headers']) {
    assert.ok((await stat(new URL(asset,site))).size > 0,asset);
  }
  assert.match(html,/script defer src="site.js"/);
  assert.match(css,/prefers-reduced-motion: no-preference/);
  assert.deepEqual((await read('sitemap.xml')).match(/<loc>.*?<\/loc>/g),['<loc>'+canonical+'</loc>']);
  assert.ok((await read('robots.txt')).includes(canonical+'sitemap.xml'));
});

const send = (env,body='email=test%40example.invalid',origin=canonical.slice(0,-1)) =>
  worker.fetch(new Request(canonical+'beta-interest',{
    method:'POST',body:body+'&ritual=tea&consent=yes',headers:{
      Origin:origin, 'Content-Type':'application/x-www-form-urlencoded',
      'Content-Length':String(body.length+'&ritual=tea&consent=yes'.length),'CF-Connecting-IP':'192.0.2.1'
    }
  }),env);

test('intake fails closed and rejects malformed, automated and cross-origin requests',async()=>{
  const env = {OPEN:'yes',THROTTLE:{limit:async()=>({success:true})},INTEREST:{}};
  assert.equal((await send({})).status,503);
  assert.equal((await send(env,'email=bad')).status,400);
  assert.equal((await send(env,'email=a%40example.invalid&website=spam')).status,400);
  assert.equal((await send(env,undefined,'https://other.invalid')).status,403);
  assert.equal((await send(env)).status,503);
  env.THROTTLE.limit = async()=>({success:false});
  assert.equal((await send(env)).status,429);
});

test('only confirmed writes or existing addresses receive the same acknowledgement',async()=>{
  const emails = new Set();
  const env = {
    OPEN:'yes',THROTTLE:{limit:async()=>({success:true})},
    INTEREST:{prepare:sql=>({bind:(id,email)=>({run:async()=>{
      if (!sql.endsWith('ON CONFLICT(email) DO NOTHING')) throw Error();
      emails.add(email);
      return {success:true};
    }})})}
  };
  const first = await send(env);
  assert.equal(first.status,200);
  assert.equal(await first.text(),await (await send(env,'email=Test%40Example.invalid')).text());
  assert.deepEqual([...emails],['test@example.invalid']);
  env.INTEREST.prepare = ()=>({bind:()=>({run:async()=>({success:false})})});
  assert.equal((await send(env)).status,503);
});
