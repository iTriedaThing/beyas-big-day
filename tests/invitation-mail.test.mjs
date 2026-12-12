import test from 'node:test';
import assert from 'node:assert/strict';
import {handleInvitation,message} from '../supabase/functions/send-invitation/mail.js';
import {renderAccess} from '../docs/enrollment.js';
import {Api} from '../docs/api.js';

const id='160da7f3-cdc5-4869-9401-4bf647eb85a7';
const invite={attempt:'first',email:'recipient@example.invalid',sender:'Alex',wedding:'A & B <test>',
  expires:'2026-12-19T13:00:00Z',grants:{guests:'view',seating:'edit'}};
const origin='https://example.invalid/';
const env=name=>name==='SUPABASE_URL' ? 'https://example.invalid' : name;

test('both email formats use the trusted planner URL and escape wedding details',()=>{
  const mail=message(invite,id);
  assert.match(mail.html,/A &amp; B &lt;test&gt;/);
  assert.match(mail.text,/Seating chart · edit/);
  assert.match(mail.html,/Guest list · view/);
  for(const body of [mail.text,mail.html]) assert.ok(body.includes('https://itriedathing.github.io/beyas-big-day/?invitation='+id));
  const founder=message({...invite,wedding:null,grants:null},id);
  assert.match(founder.html,/private space/);
  assert.doesNotMatch(founder.text,/Alex|Guest list/);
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

test('browser sends only the invitation ID and explicit resend intent',async()=>{
  const api=new Api({supabaseUrl:origin,publishableKey:'public'},{getItem:()=>null},async(url,options)=>{
    assert.equal(url,origin+'functions/v1/send-invitation');
    assert.equal(options.headers.Authorization,'Bearer fixture');
    assert.deepEqual(JSON.parse(options.body),{id,resend:true});
    return Response.json({status:'sent'});
  });
  api.session={user:{id:'member'},access_token:'fixture',expires_at:Date.now()/1000+3600};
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
