import test from 'node:test';
import assert from 'node:assert/strict';
import {Api,realtimeTables,subscribe} from '../docs/api.js';
import {chooseWedding,invitationId,invitationURL,invitationRequest,loadPlannerAccess,renderAccess,renderFeatureManagement} from '../docs/enrollment.js';
import {plannerFeatures} from '../docs/permissions.js';

const id='160da7f3-cdc5-4869-9401-4bf647eb85a7';
const base='https://example.invalid/planner/';
const single={enabled:true,weddings:[{id:'first',name:'Our <Wedding>'}],incoming:[],outgoing:[]};

test('scoped invitations submit explicit grants and list them for the recipient',()=>{
  const recipient='relative@example.invalid';
  assert.deepEqual(invitationRequest({target:'first',recipient,'access-guests':'view','access-moodboard':'none'},true),{
    command:'issue_scoped_planner_invite',args:{w:'first',recipient,grants:{guests:'view'}}
  });
  assert.deepEqual(invitationRequest({target:'new',recipient,'access-guests':'view'},true),{
    command:'issue_planner_invite',args:{w:null,recipient}
  });
  const restricted={...single,feature_permissions_ready:true,weddings:[{...single.weddings[0],is_owner:false}]};
  assert.doesNotMatch(renderAccess(restricted,{origin:base}),/issue-planner-invite/);
  const owner={...restricted,weddings:[{...restricted.weddings[0],is_owner:true}]};
  assert.match(renderAccess(owner,{origin:base}),/name="access-guests"><option value="none" selected>/);
  const joining={...restricted,incoming:[{id,wedding:'Big Day',feature_grants:{guests:'view',moodboard:'view'}}]};
  assert.match(renderAccess(joining,{origin:base}),/Our Guests · View[\s\S]*Our Aesthetic · View/);
});

test('grant pickers show supported levels and limit manager delegation',()=>{
  const available={guests:['view'],moodboard:['view','edit','delete','manage']};
  const recipient='relative@example.invalid';
  assert.deepEqual(invitationRequest({target:'first',recipient,'access-moodboard':'manage','access-guests':'edit'},true,available),{
    command:'issue_scoped_planner_invite',args:{w:'first',recipient,grants:{moodboard:'manage'}}
  });
  const wedding={...single.weddings[0],is_owner:true,can_manage_features:true};
  const invite=renderAccess({...single,weddings:[wedding],feature_permissions_ready:true,available_feature_permissions:available},{origin:base});
  assert.equal([...invite.matchAll(/<select id="f-access-/g)].length,plannerFeatures.length);
  assert.match(invite,/id="f-access-inventory" disabled/);
  assert.deepEqual([...invite.matchAll(/<select id="f-access-([^"]+)"/g)].map(match=>match[1]),
    plannerFeatures.map(([feature])=>feature));
  assert.match(invite,/id="f-access-archive" disabled/);
  assert.match(invite,/<option value="manage" >Manage<\/option>/);
  const members=[{user_id:'member',display_name:'Member',grants:{moodboard:'edit'}}];
  const ownerMarkup=renderFeatureManagement(wedding,{owner:true,members},available);
  assert.match(ownerMarkup,/<option value="edit" selected>Edit/);
  assert.match(ownerMarkup,/<option value="manage" >Manage/);
  const managerMarkup=renderFeatureManagement(wedding,{owner:false,members},available);
  assert.match(managerMarkup,/<option value="delete" >Delete/);
  assert.doesNotMatch(managerMarkup,/value="manage"|grant-guests/);
});

test('feature access identifies members by account email when available',()=>{
  const members=[
    {user_id:'first',display_name:'Sam',email:'sam&team@example.invalid',grants:{}},
    {user_id:'second',display_name:'Sam',email:'sam@example.invalid',is_active:false,grants:{}},
    {user_id:'third',display_name:'Morgan',grants:{}}
  ];
  const markup=renderFeatureManagement(single.weddings[0],{owner:true,members},{},'second');
  assert.match(markup,/<option value="first" >Sam • sam&amp;team@example\.invalid<\/option>/);
  assert.match(markup,/<option value="second" selected>Sam • sam@example\.invalid \(removed\)<\/option>/);
  assert.match(markup,/<option value="third" >Morgan<\/option>/);
});

test('shared invitation URL retains the app path and removes previous auth parameters',()=>{
  const created=invitationURL(base+'?code=private#access_token=private',id);
  assert.equal(created,base+'?invitation='+id);
  assert.equal(invitationId(created),id);
  assert.equal(invitationId(base+'?invitation=oops'),null);
});

test('verified recipients can continue on another device and explicitly select a membership',()=>{
  assert.equal(chooseWedding(single),'first');
  const pending={...single,incoming:[{id,wedding:null}]};
  assert.equal(chooseWedding(pending),null);
  assert.match(renderAccess(pending,{origin:base}),/Create your private wedding/);
  const multiple={...single,weddings:[...single.weddings,{id:'second',name:'Two'}]};
  assert.equal(chooseWedding(multiple),null);
  assert.equal(chooseWedding(multiple,{wedding:'second'}),'second');
  assert.equal(chooseWedding(multiple,{wedding:'outsider'}),null);
  assert.equal(chooseWedding(single,{linkId:id}),null);
  assert.equal(chooseWedding({...single,accepted_wedding:'first'},{linkId:id}),'first');
  assert.equal(chooseWedding({...single,accepted_wedding:'another'},{linkId:id}),null);
});

test('invitation screen escapes wedding names, distinguishes joining from founding, and scopes controls',()=>{
  const incoming={...single,incoming:[{id,wedding:'<script>wedding</script>'}]};
  const html=renderAccess(incoming,{origin:base,linkId:id});
  assert.match(html,/Join &lt;script&gt;wedding/);
  assert.doesNotMatch(html,/<script>|f-wedding_name|New beta wedding/);
  assert.match(html,/Our &lt;Wedding&gt;/);
  const operator=renderAccess({...single,operator:true},{origin:base});
  assert.match(operator,/New beta wedding/);
  const outsider=renderAccess({...single,weddings:[]},{origin:base,linkId:id});
  assert.doesNotMatch(outsider,/issue-planner-invite|accept-planner-invite/);
});

test('founders can open their wedding directly from a single invitation without entering an email again',()=>{
  const empty={...single,weddings:[]};
  assert.match(renderAccess(empty,{origin:base}),/ask your beta operator for a new-wedding invitation/);
  const pending={...empty,incoming:[{id,wedding:null}]};
  for(const linkId of [null,id]){
    const html=renderAccess(pending,{origin:base,linkId});
    assert.match(html,/Create your private wedding[\s\S]*Create wedding opens your planner/);
    assert.doesNotMatch(html,/type="email"|choose-planner-invite|issue-planner-invite/);
  }
  const both=renderAccess({...pending,weddings:single.weddings,operator:true},{origin:base});
  assert.match(both,/<\/form>[\s\S]*<details><summary>Manage invitations you send<\/summary>[\s\S]*Recipient’s email address/);
  const issued={id:'outgoing',email:'other@example.invalid'};
  assert.match(renderAccess({...pending,operator:true,outgoing:[issued]},{origin:base,issued:issued.id}),/<details open>/);
  assert.equal(chooseWedding({...single,accepted_wedding:'first'},{wedding:'first',linkId:id}),'first');
});

test('only a missing enrollment RPC falls back to legacy membership discovery',async()=>{
  const calls=[];
  const api={request:async path=>{
    calls.push(path);
    if(path==='rpc/planner_access')throw Object.assign(new Error('Missing function'),{code:'PGRST202'});
    return single.weddings;
  }};
  const result=await loadPlannerAccess(api,null);
  assert.equal(result.enabled,false);
  assert.equal(chooseWedding(result),'first');
  assert.deepEqual(calls,['rpc/planner_access','weddings?select=id,name']);
  await assert.rejects(loadPlannerAccess({request:async()=>{throw new Error('Access denied');}},id),/Access denied/);
});

test('invited signup checks the normalized address before sending the password only to Auth',async()=>{
  const requests=[];
  const api=new Api({supabaseUrl:'https://fixture.supabase.co',publishableKey:'fixture'},{getItem:()=>null},async(url,options)=>{
    requests.push({url:new URL(url),headers:options.headers,body:JSON.parse(options.body)});
    return Response.json(requests.length===1 ? true : {id:'unconfirmed',identities:[{provider:'email'}]});
  });
  await api.registerInvited('  MEMBER@example.invalid  ','synthetic-password',id.toUpperCase(),base);
  assert.equal(requests.length,2);
  const [check,request]=requests;
  assert.equal(check.url.pathname,'/rest/v1/rpc/check_planner_signup');
  assert.equal(check.headers.apikey,'fixture');
  assert.deepEqual(check.body,{invitation:id,email:'member@example.invalid'});
  assert.equal(request.url.pathname,'/auth/v1/signup');
  assert.equal(request.url.searchParams.get('redirect_to'),base);
  assert.deepEqual(request.body,{email:'member@example.invalid',password:'synthetic-password',data:{planner_invitation:id}});
  assert.equal(api.session,null);
});

test('both invited-signup email mismatches get identical feedback without contacting Auth',async()=>{
  for (const email of ['unregistered@example.invalid','existing@example.invalid']) {
    const paths=[];
    const api=new Api({supabaseUrl:'https://fixture.supabase.co',publishableKey:'fixture'},{getItem:()=>null},async url=>{
      paths.push(new URL(url).pathname);
      return Response.json(false);
    });
    await assert.rejects(api.registerInvited(email,'synthetic-password',id,base),{
      message:'Please use the email address that received this invitation.',
    });
    assert.deepEqual(paths,['/rest/v1/rpc/check_planner_signup']);
  }
});

test('missing or malformed links and unavailable eligibility checks fail closed',async()=>{
  for (const invitation of [null,'not-a-uuid']) {
    const api=new Api({supabaseUrl:'https://fixture.supabase.co',publishableKey:'fixture'},{getItem:()=>null},async()=>{
      assert.fail('Invalid URL must not contact either endpoint');
    });
    await assert.rejects(api.registerInvited('member@example.invalid','synthetic-password',invitation,base),/Open.*invitation link/);
  }
  for (const result of [
    () => Response.json({message:'missing RPC'},{status:404}),
    () => Response.json(true,{status:503}),
    () => Response.json({eligible:true}),
    () => new Response('bad JSON'),
    () => { throw new TypeError('offline'); },
  ]) {
    const paths=[];
    const api=new Api({supabaseUrl:'https://fixture.supabase.co',publishableKey:'fixture'},{getItem:()=>null},async url=>{
      paths.push(new URL(url).pathname);
      return result();
    });
    await assert.rejects(api.registerInvited('member@example.invalid','synthetic-password',id,base),/Couldn’t check your invitation.*try again/);
    assert.deepEqual(paths,['/rest/v1/rpc/check_planner_signup']);
  }
});

test('signup success, empty identities and explicit duplicate errors use the same outcome',async()=>{
  for (const signup of [
    Response.json({id:'unconfirmed',identities:[{provider:'email'}]}),
    Response.json({id:'obfuscated',identities:[]}),
    Response.json({}),
    Response.json({error_code:'user_already_exists',msg:'User already registered'},{status:422}),
  ]) {
    const api=new Api({supabaseUrl:'https://fixture.supabase.co',publishableKey:'fixture'},{getItem:()=>null},async url=>
      url.includes('/rest/v1/') ? Response.json(true) : signup);
    assert.equal(await api.registerInvited('member@example.invalid','synthetic-password',id,base),undefined);
    assert.equal(api.session,null);
  }
});

test('signup failures after an eligible check keep retry or invitation guidance',async()=>{
  for (const [signup,message] of [
    [() => Response.json({msg:'Hook denied'},{status:403}), /invitation.*unavailable/],
    [() => Response.json({error_code:'weak_password',msg:'Password needs a number'},{status:422}), /Password needs a number/],
    [() => Response.json({msg:'Slow down'},{status:429}), /try again/],
    [() => { throw new TypeError('offline'); }, /try again/],
  ]) {
    const api=new Api({supabaseUrl:'https://fixture.supabase.co',publishableKey:'fixture'},{getItem:()=>null},async url=>
      url.includes('/rest/v1/') ? Response.json(true) : signup());
    await assert.rejects(api.registerInvited('member@example.invalid','synthetic-password',id,base),message);
  }
});

test('switching weddings replaces every live filter and discards late events from the previous wedding',t=>{
  const sockets=[];
  const original=globalThis.WebSocket;
  t.after(()=>{globalThis.WebSocket=original;});
  globalThis.WebSocket=class {
    static OPEN=1;
    readyState=1;
    constructor(){sockets.push(this);}
    send(payload){this.last=JSON.parse(payload);}
    close(){this.onclose?.();}
  };
  const api={url:'https://fixture.supabase.co',key:'fixture',session:{access_token:'synthetic'}};
  const changes=[];
  const tables=realtimeTables({planner_ready:true,feedback_ready:true,itinerary_ready:true,menu_ready:true,seating_ready:true,comparison_ready:true,reception_layout:{revision:0}});
  assert.ok(!realtimeTables({menu_ready:true}).includes('comparison_answers'));
  assert.ok(!realtimeTables({seating_ready:true}).includes('reception_layout_changes'));
  for(const wedding of ['first','second']){
    const stop=subscribe(api,wedding,()=>changes.push(wedding),()=>{},tables);
    t.after(stop);
    const socket=sockets.at(-1);
    socket.onopen();
    const filters=socket.last.payload.config.postgres_changes;
    assert.ok(filters.some(f=>f.table==='seating_changes'));
    assert.ok(filters.some(f=>f.table==='reception_layout_changes'));
    assert.ok(filters.some(f=>f.table==='comparison_answers'));
    assert.ok(filters.every(f=>f.filter===(f.table==='weddings'?'id':'wedding_id')+'=eq.'+wedding));
    const message={data:JSON.stringify({event:'postgres_changes'})};
    socket.onmessage(message);
    stop();
    socket.onmessage(message);
    socket.onopen();
  }
  assert.deepEqual(changes,['first','second']);
});
