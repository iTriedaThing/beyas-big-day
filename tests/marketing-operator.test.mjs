import test from 'node:test';
import assert from 'node:assert/strict';
import {operatorBuild} from '../beta-interest/operator-build.mjs';
import {localDatabase} from '../beta-interest/local.mjs';

const origin='https://ourbigday-beta-review.example.workers.dev';
const email='owner@example.invalid';
const source=operatorBuild(email,origin);
const {default:app}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const identity=address=>({access:{getIdentity:async()=>({email:address})}});
const owner=identity(email);
const request=(path='/reviews',opts={})=>new Request(origin+path,{...opts,
  headers:{'X-Review-Request':'1',...opts.headers}});
const data={id:'one',revision:0,from:'pending',to:'approved'};
const post=(body=data,headers={})=>{
  const text=JSON.stringify(body);
  return request('/reviews',{method:'POST',body:text,headers:{'Content-Type':'application/json',
    Origin:origin,'Content-Length':String(Buffer.byteLength(text)),...headers}});
};

test('hosted bundle omits local fixtures, public intake and mail',async()=>{
  assert.throws(()=>operatorBuild('all',origin));
  assert.throws(()=>operatorBuild(email,'https://www.ourbigdayplanner.com'));
  assert.doesNotMatch(source,/api\.resend|BETA_KEY|scheduled\(|INSERT INTO|example\.invalid.*pancakes|reviewPreview|node:sqlite/);
  const page=await app.fetch(request('/'),{},owner);
  assert.equal(page.status,200);
  assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
  const html=await page.text();
  assert.match(html,/Sign out/);
  assert.doesNotMatch(html,/Fictional|Operator preview/);
  for(const path of ['/review.js','/review.css','/brand.svg']){
    assert.equal((await app.fetch(request(path),{},owner)).status,200);
  }
  assert.equal((await app.fetch(request('/beta-interest',{method:'POST'}),{},owner)).status,404);
  assert.equal((await app.fetch(request('/operator.mjs'),{},owner)).status,404);
});

test('Cloudflare identity is mandatory for every asset, read and decision, even with spoofed headers',async()=>{
  let touched=0;
  const env={INTEREST:{prepare(){touched++;throw Error();}}};
  for(const ctx of [undefined,{},identity('other@example.invalid'),identity(undefined),
      {access:{getIdentity:()=>{throw Error('revoked');}}}]){
    for(const req of [request('/'),request('/review.css'),request('/review.js'),request('/brand.svg'),request(),post()]){
      req.headers.set('Cf-Access-Authenticated-User-Email',email);
      req.headers.set('Cookie','CF_Authorization=untrusted');
      const res=await app.fetch(req,env,ctx);
      assert.equal(res.status,403);
      assert.match(res.headers.get('Cache-Control'),/no-store/);
      assert.equal(await res.text(),'');
    }
  }
  assert.equal((await app.fetch(new Request('https://preview.invalid/'),env,owner)).status,403);
  assert.equal(touched,0);
});

test('operator reads and changes persist, cross-origin and malformed requests cannot change them',async t=>{
  const {db,INTEREST}=localDatabase();
  t.after(()=>db.close());
  db.exec("INSERT INTO interest(id,email,ritual,detail,consent_version) VALUES ('one','couple@example.invalid','Tea','Jam','v2')");
  const call=(req,ctx=owner)=>app.fetch(req,{INTEREST},ctx);
  const list=async()=>await (await call(request())).json();
  const [row]=await list();
  assert.equal(row.review_status,'pending');
  assert.equal(row.ritual,'Tea');
  for(const headers of [{Origin:'https://foreign.invalid'},{Origin:''},{'Sec-Fetch-Site':'cross-site'},
      {'X-Review-Request':''},{'Content-Type':'text/plain'}]){
    assert.equal((await call(post(data,headers))).status,403);
  }
  assert.equal((await call(new Request(origin+'/reviews'))).status,403);
  assert.equal((await call(post({...data,detail:'edited'}))).status,400);
  assert.equal((await call(post({...data,id:'x'.repeat(600)}))).status,413);
  assert.equal((await call(post({...data,to:'invited'}))).status,400);
  assert.equal((await call(post())).status,200);
  assert.equal((await call(post())).status,409);
  assert.equal((await call(request(),identity('another@example.invalid'))).status,403);
  const [saved]=await list();
  assert.equal(saved.review_status,'approved');
  assert.equal(saved.revision,1);
  assert.equal(saved.detail,'Jam');
  assert.equal(saved.notified+saved.acknowledged,0);
  assert.equal((await app.fetch(request(),{},owner)).status,503);
});
