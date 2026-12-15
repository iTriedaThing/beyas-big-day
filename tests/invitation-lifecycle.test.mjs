import test from 'node:test';
import assert from 'node:assert/strict';
import {config} from '../docs/config.js';
import {menuEstimate} from '../docs/menu.js';
import {installMock} from './fixture.js';

const link = 'f0000000-0000-0000-0000-000000000001';
const other = {id:'f0000000-0000-0000-0000-000000000002',wedding:'Other invitation'};
const wedding = {id:'10000000-0000-0000-0000-000000000001',name:'Authorized wedding'};
const account = 'preview@example.invalid';
const base = 'http://localhost/planner/';
const linked = base+`?source=email&invitation=${link}&filter=a&filter=b#expenses`;
const clean = base+'?source=email&filter=a&filter=b#expenses';

let instance = 0;
const originalGlobals=Object.getOwnPropertyDescriptors(globalThis);
async function boot(t, {url=linked, storage=new Map(), lookup, accept, sharedSnapshot}={}) {
  const elements = new Map(), handlers = new Map(), browserEvents = new Map(), calls = [], replacements = [];
  const historyState = {position:1};
  let location = new URL(url), activeElement;
  class Element {
    style = {setProperty(){},removeProperty(){}};
    classList = {add(){},remove(){},toggle(){}};
    values = {};
    dataset = {};
    isConnected = true;
    addEventListener() {}
    focus() { activeElement=this.id; }
    select() {}
    reset() {}
    replaceChildren() { this.innerHTML=''; }
    querySelector(selector) { return selector==='button' ? (this.button ??= new Element()) : null; }
    querySelectorAll() { return []; }
    set innerHTML(html) {
      for (const id of this.childIds || []) {
        elements.get(id).isConnected=false;
        elements.delete(id);
      }
      this.html=html;
      this.childIds=Array.from(html.matchAll(/\sid="([^"]+)"/g), ([,id])=>id);
      for (const id of this.childIds) byId(id);
      if (this.childIds.includes('accept-planner-invite')) byId('accept-planner-invite').dataset.id=
        html.match(/id="accept-planner-invite" data-id="([^"]+)"/)[1];
    }
    get innerHTML() { return this.html || ''; }
    insertAdjacentHTML(position,html) {
      assert.equal(position,'afterbegin');
      const id=html.match(/ id="([^"]+)"/)[1];
      byId(id);
      this.childIds.push(id);
      this.html=html+this.html;
    }
  }
  function byId(id) {
    if (!elements.has(id)) elements.set(id,Object.assign(new Element(),{id}));
    return elements.get(id);
  }
  const globals = {
    document:{body:byId('body'),documentElement:byId('root'),querySelector:s=>elements.get(s.slice(1)) || null,
      querySelectorAll:()=>[],addEventListener:(name,fn)=>handlers.set(name,fn)},
    window:{get location(){return location;},history:{state:historyState,replaceState(state,_,path){
      replacements.push({state,path}); location=new URL(path,location);
    }},addEventListener:(name,fn)=>browserEvents.set(name,fn),scrollTo(){}},
    sessionStorage:{getItem:k=>storage.get(k) || null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    FormData:class extends Map {constructor(form){super(Object.entries(form.values));}},
    setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},WebSocket:undefined,
    fetch:async()=>{throw new Error('Unexpected network call');},
  };
  for (const id of ['main','account','editor','editor-body','edit-form','back-to-top','notice','cancel','fields','form-error','save','dialog-title']) byId(id);
  for (const [name,value] of Object.entries(globals)) {
    const prev=originalGlobals[name];
    Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
    t.after(()=>prev ? Object.defineProperty(globalThis,name,prev) : delete globalThis[name]);
  }
  installMock(menuEstimate);
  const fixtureFetch=globalThis.fetch;
  globalThis.fetch=async (url,options)=>{
    const path=new URL(url).pathname;
    const body=options.body ? JSON.parse(options.body) : null;
    calls.push({path,body});
    if (path.endsWith('/planner_access')) return lookup(body.link_id);
    if (path.endsWith('/weddings')) return Response.json([wedding]);
    if (path.endsWith('/accept_planner_invite')) return accept(body);
    if (path.endsWith('/shared_planner_snapshot') && sharedSnapshot) return sharedSnapshot(body.w);
    return fixtureFetch(String(url).replace(config.supabaseUrl,'https://fixture.supabase.co'),options);
  };
  await import(`../docs/app.js?invitation-fixture=${++instance}`);
  await settle();
  return {
    calls,replacements,storage,historyState,focus:()=>activeElement,url:()=>location.href,
    html:()=>byId('main').innerHTML,
    async click(action,id='') {
      const target={dataset:{action,id},closest:()=>target};
      await handlers.get('click')({target,preventDefault(){}});
    },
    async submit(id,values) {
      const form=byId(id);
      form.values=values;
      await form.onsubmit({currentTarget:form,preventDefault(){}});
    },
    windowEvent:name=>browserEvents.get(name)(),
  };
}

const settle = () => new Promise(resolve=>setImmediate(resolve));
const access = (incoming=[],extra={}) => Response.json({
  operator:true,incoming,weddings:[wedding],outgoing:[],accepted_wedding:null,...extra,
});
async function signIn(app) {
  await app.click('back-to-login');
  await app.submit('login',{email:account,password:'fixture-password'});
}

for (const incoming of [[],[other],[other,{id:'third',wedding:null}]]) {
  test(`rejected link shows account choices once with ${incoming.length} unrelated invitations`,async t=>{
    const app=await boot(t,{lookup:()=>access(incoming)});
    assert.match(app.html(),/already have an account or have accepted this invitation/);
    await signIn(app);
    assert.equal(app.url(),clean);
    assert.deepEqual(app.replacements,[{state:app.historyState,path:new URL(clean).pathname+new URL(clean).search+'#expenses'}]);
    assert.match(app.html(),/role="alert"[\s\S]*reopen the original invitation email/);
    assert.equal(app.focus(),'rejected-invitation');
    assert.match(app.html(),/Authorized wedding/);
    assert.doesNotMatch(app.html(),/id="accept-planner-invite"/);
    assert.equal((app.html().match(/data-action="choose-planner-invite"/g)||[]).length,incoming.length);
    assert.ok(!app.calls.some(call=>call.path.endsWith('/budget_snapshot')));
    if (incoming.length) {
      await app.click('choose-planner-invite',other.id);
      assert.match(app.html(),new RegExp(`id="accept-planner-invite" data-id="${other.id}"`));
      assert.doesNotMatch(app.html(),/rejected-invitation/);
    }
    await app.click('open-wedding',wedding.id);
    await app.click('wedding-access');
    await app.click('access-refresh');
    assert.doesNotMatch(app.html(),/rejected-invitation/);
    assert.deepEqual(app.calls.filter(c=>c.path.endsWith('/planner_access')).map(c=>c.body.link_id),[link,null,null,null]);
    await app.click('logout');
    assert.match(app.html(),/Sign in to your private wedding planner/);
  });
}

test('transient and malformed responses keep the link, as does the legacy fallback',async t=>{
  const replies=[
    ()=>Response.json({message:'Temporary failure'},{status:503}),
    ()=>Response.json(null),
    ()=>Response.json({code:'PGRST202'},{status:404}),
    ()=>access([{id:link,wedding:wedding.name}]),
  ];
  const app=await boot(t,{lookup:()=>replies.shift()()});
  await signIn(app);
  for (const message of [/Temporary failure/,/Couldn’t check your weddings/]) {
    assert.match(app.html(),message);
    assert.equal(app.url(),linked);
    await app.click('start');
  }
  assert.match(app.html(),/Refresh invitations to try again/);
  assert.doesNotMatch(app.html(),/rejected-invitation/);
  assert.equal(app.url(),linked);
  await app.click('access-refresh');
  assert.match(app.html(),new RegExp(`id="accept-planner-invite" data-id="${link}"`));
  assert.equal(app.url(),linked);
  await app.click('logout');
  assert.equal(app.url(),clean);
});

test('a superseded response cannot clear the link shown by the current request',async t=>{
  const {promise,resolve}=Promise.withResolvers();
  const pending=()=>access([{id:link,wedding:wedding.name}]);
  let lookups=0;
  const app=await boot(t,{lookup:()=>++lookups===1 ? promise : pending()});
  const signingIn=signIn(app);
  await settle();
  assert.equal(lookups,1);
  app.windowEvent('focus');
  await settle();
  assert.match(app.html(),/id="accept-planner-invite"/);
  resolve(access());
  await signingIn;
  assert.equal(app.url(),linked);
  assert.match(app.html(),/id="accept-planner-invite"/);
  assert.doesNotMatch(app.html(),/rejected-invitation/);
});

for (const permission of ['view','edit']) {
  test(`focus and reconnect preserve a rejected link warning while checking a pending save with Guests ${permission}`,async t=>{
    const pendingKey=`wedding:${config.supabaseUrl}:pending:00000000-0000-0000-0000-000000000001`;
    const storage=new Map([[pendingKey,JSON.stringify({
      path:'rpc/save_planning_record',options:{method:'POST',body:{w:wedding.id}},
      requiredGrants:{guests:'edit'},
    })]]);
    const snapshot=Promise.withResolvers();
    const app=await boot(t,{
      storage,
      lookup:()=>access([],{feature_permissions_ready:true,weddings:[{...wedding,is_owner:false}]}),
      sharedSnapshot:()=>snapshot.promise,
    });
    const signingIn=signIn(app);
    await settle();
    assert.equal(app.url(),clean);
    assert.deepEqual(app.calls.filter(c=>c.path.endsWith('_snapshot')).map(c=>c.body.w),[wedding.id]);
    app.windowEvent('focus');
    app.windowEvent('online');
    await settle();
    snapshot.resolve(Response.json({wedding,permissions:{guests:permission}}));
    await signingIn;
    await settle();

    assert.ok(app.html().includes('id="rejected-invitation"'),'the rejection warning stays visible');
    assert.match(app.html(),permission==='edit' ? /Finish your pending save/ : /data-action="open-wedding"/);
    assert.equal(storage.has(pendingKey),permission==='edit');
    app.windowEvent('focus');
    app.windowEvent('online');
    await settle();
    assert.match(app.html(),/id="rejected-invitation"/);
    assert.deepEqual(app.calls.filter(c=>c.path.endsWith('/planner_access')).map(c=>c.body.link_id),[link]);
    assert.equal(app.calls.filter(c=>c.path.endsWith('_snapshot')).length,1);
  });
}

test('reopening a rejected link evaluates it again and accepted links return to the wedding',async t=>{
  let status='unavailable';
  const lookups=[];
  const fixture={
    lookup:id=>{
      lookups.push(id);
      if (status==='pending') return access([{id:link,wedding:wedding.name},other]);
      return access([],{accepted_wedding:status==='accepted' && id===link ? wedding.id : null});
    },
    accept:body=>{
      assert.equal(body.invitation,link);
      status='accepted';
      return Response.json(wedding.id);
    },
  };
  const app=await boot(t,fixture);
  await signIn(app);
  assert.match(app.html(),/rejected-invitation/);
  status='pending';
  const reopened=await boot(t,{...fixture,storage:app.storage});
  assert.match(reopened.html(),new RegExp(`id="accept-planner-invite" data-id="${link}"`));
  await reopened.submit('accept-planner-invite',{member_name:'Fixture member'});
  assert.equal(reopened.url(),clean);
  assert.ok(reopened.calls.some(c=>c.path.endsWith('/budget_snapshot') && c.body.w===wedding.id));
  const returned=await boot(t,{...fixture,storage:app.storage});
  assert.equal(returned.url(),clean);
  assert.ok(returned.calls.some(c=>c.path.endsWith('/budget_snapshot') && c.body.w===wedding.id));
  assert.deepEqual(lookups,[link,link,link,link]);
});
