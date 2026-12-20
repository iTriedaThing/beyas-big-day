import test from 'node:test';
import assert from 'node:assert/strict';
import {handleInvitation,message} from '../supabase/functions/send-invitation/mail.js';
import {invitationCopy} from '../supabase/functions/send-invitation/copy.js';
import {invitationNotice,renderAccess} from '../docs/enrollment.js';
import {Api} from '../docs/api.js';

const id='160da7f3-cdc5-4869-9401-4bf647eb85a7';
const invite={attempt:'first',email:'recipient@example.invalid',sender:'Alex',wedding:'A & B <test>',
  expires:'2026-12-19T13:00:00Z',grants:{guests:'view',seating:'edit'}};
const origin='https://example.invalid/';
const env=name=>name==='PLANNER_URL' ? undefined : name==='SUPABASE_URL' ? 'https://example.invalid' : name;

test('both email formats use the trusted planner URL and escape wedding details',()=>{
  const mail=message(invite,id);
  assert.match(mail.html,/A &amp; B &lt;test&gt;/);
  assert.match(mail.html,/Click the button below to get started\./);
  assert.match(mail.html,/>Join Alex’s Big Day<\/a>/);
  for(const body of [mail.text,mail.html]){
    assert.ok(body.includes('https://itriedathing.github.io/beyas-big-day/?invitation='+id));
    assert.ok(body.includes('Join Alex’s Big Day'));
    assert.ok(!body.includes(invite.email));
    assert.doesNotMatch(body,/Seating chart|Guest list|Review invitation|\b(view|edit)\b/i);
  }
  const custom=message({...invite,sender:' Pat & <Sam> '},id);
  assert.match(custom.html,/>Join Pat &amp; &lt;Sam&gt;’s Big Day<\/a>/);
  assert.match(message({...invite,sender:null},id).text,/Join the Big Day/);
  const founder=message({...invite,wedding:null,grants:null},id);
  assert.match(founder.html,/private space/);
  assert.match(founder.html,/>Start planning your Big Day\.<\/a>/);
  assert.match(founder.text,/Start planning your Big Day\./);
  assert.doesNotMatch(founder.text,/Alex|Guest list/);
});

test('a copy variant changes both formats while preserving the invitation destination',()=>{
  const variant=context=>({...invitationCopy(context),action:'Open & plan'});
  const mail=message(invite,id,variant);
  assert.match(mail.html,/>Open &amp; plan<\/a>/);
  assert.match(mail.text,/Open & plan/);
  assert.equal(mail.html.match(/href="([^"]+)"/)[1],message(invite,id).html.match(/href="([^"]+)"/)[1]);
  assert.match(message(invite,id).text,/Join Alex’s Big Day/);
});

function request() {
  return new Request(origin,{method:'POST',headers:{Authorization:'Bearer fixture'},
    body:JSON.stringify({id,resend:false,email:'other@example.invalid',actor:'spoof',url:origin})});
}

test('only verified sender identity and claimed recipient reach the provider',async()=>{
  const calls=[];
  const send=async(url,options)=>{
    calls.push(url);
    if(url.endsWith('/user')) return Response.json({id:'verified'});
    const body=JSON.parse(options.body);
    if(url.endsWith('claim_invitation_mail')){
      assert.deepEqual(body,{actor:'verified',invitation_id:id,resend:false});
      return Response.json(invite);
    }
    if(url==='https://api.resend.com/emails'){
      assert.deepEqual(body.to,[invite.email]);
      assert.equal(options.headers['Idempotency-Key'],'planner/first');
      return Response.json({id:'provider-id'});
    }
    assert.deepEqual(body,{attempt_id:'first',outcome:'sent'});
    return new Response(null,{status:204});
  };
  assert.deepEqual(await (await handleInvitation(request(),env,send)).json(),{status:'sent'});
  assert.equal(calls.length,4);
});

test('denied, limited and duplicate requests stop before sending',async()=>{
  for(const claim of [null,{status:'limited'},{status:'existing'}]){
    let calls=0;
    const result=await handleInvitation(request(),env,async()=>{
      calls++;
      return Response.json(calls===1?{id:'verified'}:claim);
    });
    assert.equal(calls,2);
    assert.equal((await result.json()).status,claim?.status || 'unavailable');
  }
  assert.equal((await handleInvitation(request(),()=>undefined)).status,503);
  assert.equal((await handleInvitation(request(),env,async()=>new Response(null,{status:401}))).status,401);
});

test('provider rejection and ambiguous timeouts are recorded distinctly',async()=>{
  for(const expected of ['failed','unknown']){
    let recorded;
    const result=await handleInvitation(request(),env,async(url,options)=>{
      if(url.endsWith('/user')) return Response.json({id:'verified'});
      if(url.endsWith('claim_invitation_mail')) return Response.json(invite);
      if(url.endsWith('/emails')){
        if(expected==='unknown') throw new Error('timeout');
        return new Response(null,{status:422});
      }
      recorded=JSON.parse(options.body).outcome;
      return new Response(null,{status:204});
    });
    assert.equal(recorded,expected);
    assert.equal((await result.json()).status,expected);
  }
});

function browserApi(fetcher){
  const api=new Api({supabaseUrl:origin,publishableKey:'public'},{getItem:()=>null},fetcher);
  api.session={user:{id:'member'},access_token:'fixture',expires_at:Date.now()/1000+3600};
  return api;
}

test('missing sender setting survives the function and browser error path',async()=>{
  let calls=0;
  const settings={SUPABASE_URL:origin,SUPABASE_SERVICE_ROLE_KEY:'fixture',RESEND_API_KEY:'fixture',INVITATION_FORM:'typo'};
  const api=browserApi((url,options)=>handleInvitation(new Request(url,options),name=>settings[name],async()=>{calls++;}));
  const status=await api.sendInvitation(id);
  assert.equal(status,'missing_sender');
  assert.match(invitationNotice(status),/wasn’t sent.*INVITATION_FROM/);
  settings.INVITATION_FROM='   ';
  assert.equal(await api.sendInvitation(id,true),'missing_sender');
  delete settings.RESEND_API_KEY;
  assert.match(invitationNotice(await api.sendInvitation(id)),/RESEND_API_KEY/);
  assert.equal(calls,0);
});

test('browser distinguishes configuration failures from denied and ambiguous responses',async()=>{
  for(const [code,status,expected] of [
    [503,'unavailable','missing_config'],[403,'unavailable','unavailable'],
    [503,'unknown','unknown'],[503,'sent','unknown'],[502,'private detail','unknown'],
  ]){
    const api=browserApi(async()=>Response.json({status},{status:code}));
    assert.equal(await api.sendInvitation(id),expected);
  }
  const api=browserApi(async()=>new Response('unavailable',{status:503}));
  assert.equal(await api.sendInvitation(id),'unknown');
  assert.doesNotMatch(invitationNotice('private detail'),/private detail/);
});

test('a database failure before sending differs from one after acceptance',async()=>{
  for(const failAt of ['auth','claim','finish']){
    let sends=0;
    const api=browserApi((url,options)=>handleInvitation(new Request(url,options),env,async path=>{
      if(path.endsWith('/user') && failAt!=='auth') return Response.json({id:'verified'});
      if(path.endsWith('claim_invitation_mail') && failAt!=='claim') return Response.json(invite);
      if(path.endsWith('/emails')){
        sends++;
        return Response.json({id:'accepted'});
      }
      throw new Error('private detail');
    }));
    const expected={auth:'auth_unavailable',claim:'claim_failed',finish:'sent_unrecorded'};
    assert.equal(await api.sendInvitation(id),expected[failAt]);
    assert.equal(sends,failAt==='finish'?1:0);
  }
});

test('browser sends only the invitation ID and explicit resend intent',async()=>{
  const api=browserApi(async(url,options)=>{
    assert.equal(url,origin+'functions/v1/send-invitation');
    assert.equal(options.headers.Authorization,'Bearer fixture');
    assert.deepEqual(JSON.parse(options.body),{id,resend:true});
    return Response.json({status:'sent'});
  });
  assert.equal(await api.sendInvitation(id,true),'sent');
});

test('manual mode and pending email controls',()=>{
  const access={enabled:true,operator:true,weddings:[],incoming:[],
    outgoing:[{id,email:invite.email,expires_at:invite.expires,mail_status:'sent',sent_at:invite.expires}]};
  const manual=renderAccess(access,{origin,issued:id});
  assert.match(manual,/Create invitation link/);
  assert.match(manual,/Copy link/);
  assert.doesNotMatch(manual,/Resend email/);
  const html=renderAccess(access,{origin,emailEnabled:true});
  assert.match(html,/Send invitation/);
  assert.match(html,/Resend email/);
  assert.match(html,/Last sent/);
});

test('production domain controls preflight and mail links, unknown URLs fail closed',async()=>{
  const planner='https://app.ourbigdayplanner.com/';
  const settings=name=>name==='PLANNER_URL'?planner:env(name);
  const preflight=await handleInvitation(new Request(origin,{method:'OPTIONS'}),settings);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),new URL(planner).origin);
  for(const bad of [origin,'https://ourbigdayplanner.com/',planner+'other','https://app.ourbigdayplanner.com.evil.invalid/']){
    assert.equal((await handleInvitation(request(),()=>bad)).status,503);
  }
  const old=request();
  old.headers.set('Origin','https://itriedathing.github.io');
  assert.equal((await handleInvitation(old,settings)).status,403);
  assert.equal((await handleInvitation(new Request(origin,{method:'OPTIONS'}),env))
    .headers.get('Access-Control-Allow-Origin'),'https://itriedathing.github.io');
  let mail;
  const current=request();
  current.headers.set('Origin',new URL(planner).origin);
  await handleInvitation(current,settings,async(url,options)=>{
    if(url.endsWith('/user'))return Response.json({id:'verified'});
    if(url.endsWith('claim_invitation_mail'))return Response.json(invite);
    if(url.includes('resend.com'))mail=JSON.parse(options.body);
    return Response.json({id:'sent'});
  });
  for(const body of [mail.text,mail.html])assert(body.includes(planner+'?invitation='+id));
  assert(mail.html.includes(planner+'brand.svg'));
});
