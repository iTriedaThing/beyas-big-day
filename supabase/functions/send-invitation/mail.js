import {invitationCopy} from './copy.js';

const legacy = 'https://itriedathing.github.io/beyas-big-day/';
function cors(planner) {
  return {
    'Access-Control-Allow-Origin': new URL(planner).origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

function escape(value) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function message(invite, id, copy = invitationCopy, planner = legacy) {
  const link = planner + '?invitation=' + id;
  const expires = new Date(invite.expires).toLocaleString('en-US', {
    timeZone:'UTC', dateStyle:'long', timeStyle:'short'
  }) + ' UTC';
  const {subject, title, intro, htmlPrompt, textPrompt, action, expiry, footer} = copy({
    wedding: invite.wedding, sender: invite.sender?.trim(), expires,
  });
  return {
    subject: subject.replace(/[\r\n\t]+/g,' '),
    text: [title, intro, textPrompt, action + '\n' + link, expiry, footer].join('\n\n'),
    html: `<!doctype html><html lang="en"><body style="background:#f5f2f6;padding:16px">
      <div style="max-width:500px;margin:auto;background:white;border-radius:14px;padding:7%;color:#342d3e;font:16px/1.6 Arial,sans-serif">
      <div style="color:#526863;font:24px Georgia,serif"><img src="${planner}brand.svg" width="40" height="40" alt="" style="vertical-align:middle"> Our Big Day</div>
      <h1 style="font:normal 31px/1.2 Georgia,serif">${escape(title)}</h1>
      <p>${escape(intro)}</p>
      <p>${escape(htmlPrompt)}</p>
      <a href="${link}" style="display:inline-block;background:#425c54;color:white;border-radius:8px;padding:12px 22px;text-decoration:none;overflow-wrap:anywhere">${escape(action)}</a>
      <p style="font-size:14px">${escape(expiry)}</p>
      <p style="border-top:1px solid #ded5e5;padding-top:16px;color:#655c6d;font-size:14px">${escape(footer)}</p>
      </div></body></html>`,
  };
}

export async function handleInvitation(request, env, send = fetch) {
  const planner = env('PLANNER_URL') ?? legacy;
  if (![legacy,'https://app.ourbigdayplanner.com/'].includes(planner)) {
    return Response.json({status:'invalid_planner_url'}, {status:503});
  }
  const headers = cors(planner);
  const origin = request.headers.get('Origin');
  if (origin && origin !== headers['Access-Control-Allow-Origin']) {
    return new Response(null,{status:403});
  }
  function reply(status, code = 200) {
    return Response.json({status}, {headers, status:code});
  }
  if (request.method === 'OPTIONS') return new Response(null,{headers});
  if (request.method !== 'POST') return reply('invalid',405);
  const token = request.headers.get('Authorization');
  if (!token?.startsWith('Bearer ')) return reply('unauthorized',401);
  const body = await request.json().catch(()=>null);
  if (typeof body?.id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id)
      || typeof body.resend !== 'boolean') return reply('invalid',400);

  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const provider = env('RESEND_API_KEY');
  const from = env('INVITATION_FROM');
  if (!url?.trim() || !key?.trim()) return reply('missing_backend',503);
  if (!provider?.trim()) return reply('missing_provider_key',503);
  if (!from?.trim()) return reply('missing_sender',503);

  async function rpc(name, args) {
    const result = await send(url+'/rest/v1/rpc/'+name, {
      method:'POST', headers:{apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json'},
      body:JSON.stringify(args), signal:AbortSignal.timeout(5000),
    });
    if (!result.ok) throw new Error('Mail status unavailable');
    return result;
  }

  let invite;
  let stage = 'auth_unavailable';
  try {
    const auth = await send(url+'/auth/v1/user', {
      headers:{apikey:key, Authorization:token}, signal:AbortSignal.timeout(5000),
    });
    if (auth.status === 401 || auth.status === 403) return reply('unauthorized',401);
    if (!auth.ok) return reply(stage,503);
    const user = await auth.json();
    stage = 'claim_failed';
    const claim = await rpc('claim_invitation_mail', {
      actor:user.id, invitation_id:body.id, resend:body.resend,
    });
    invite = await claim.json();
    if (!invite) return reply('unavailable',403);
    if (invite.status) return reply(invite.status);
  } catch {
    return reply(stage,503);
  }

  let outcome = 'unknown';
  try {
    const response = await send('https://api.resend.com/emails', {
      method:'POST', signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+provider, 'Content-Type':'application/json',
        'Idempotency-Key':'planner/'+invite.attempt},
      body:JSON.stringify({from, to:[invite.email], ...message(invite, body.id, invitationCopy, planner)}),
    });
    if (response.ok && (await response.json()).id) outcome = 'sent';
    else if (response.status >= 400 && response.status < 500) outcome = 'failed';
  } catch {
    // A timeout can occur after the provider accepted the message.
  }
  try {
    await rpc('finish_invitation_mail',{attempt_id:invite.attempt, outcome});
  } catch {
    if (outcome === 'sent') return reply('sent_unrecorded');
  }
  return reply(outcome);
}
