const planner = 'https://itriedathing.github.io/beyas-big-day/';
const headers = {
  'Access-Control-Allow-Origin': new URL(planner).origin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const labels = {
  guests:'Guest list', moodboard:'Mood board', budget:'Budget', vendors:'Vendors & quotes',
  planning:'Our checklist', schedule:'Schedule', itinerary:'Day-of itinerary',
  menu:'Our menu', archive:'Archive', seating:'Seating chart',
};

function escape(value) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function message(invite, id) {
  const link = planner + '?invitation=' + id;
  const expires = new Date(invite.expires).toLocaleString('en-US', {
    timeZone:'UTC', dateStyle:'long', timeStyle:'short'
  }) + ' UTC';
  const sender = invite.sender || 'Our Big Day';
  const title = invite.wedding ? 'Help plan ' + invite.wedding : 'A place to plan your wedding together';
  const intro = invite.wedding
    ? sender + ' invited you to join their private wedding planner on Our Big Day.'
    : 'You’re invited to try Our Big Day. Create a private space for your wedding and invite your partner when you’re ready.';
  const access = Object.entries(invite.grants || {}).map(([feature, level]) =>
    (labels[feature] || feature) + ' · ' + level);
  const instructions = 'Sign in or create an account with ' + invite.email +
    '. You can review the invitation before accepting.';
  const footer = 'If you weren’t expecting this invitation, you can ignore this email.';
  const subject = invite.wedding
    ? sender + ' invited you to help plan ' + invite.wedding
    : 'Your invitation to start a wedding planner on Our Big Day';
  return {
    subject: subject.replace(/[\r\n\t]+/g,' '),
    text: [title, intro, ...access, instructions, 'Review invitation: ' + link,
      'This invitation expires ' + expires + '.', footer].join('\n\n'),
    html: `<!doctype html><html lang="en"><body style="background:#f5f2f6;padding:16px">
      <div style="max-width:500px;margin:auto;background:white;border-radius:14px;padding:7%;color:#342d3e;font:16px/1.6 Arial,sans-serif">
      <div style="color:#526863;font:24px Georgia,serif"><img src="${planner}brand.svg" width="40" height="40" alt="" style="vertical-align:middle"> Our Big Day</div>
      <h1 style="font:normal 31px/1.2 Georgia,serif">${escape(title)}</h1>
      <p>${escape(intro)}</p>
      ${access.length ? '<ul>' + access.map(item=>'<li>'+escape(item)+'</li>').join('') + '</ul>' : ''}
      <p>${escape(instructions)}</p>
      <a href="${link}" style="display:inline-block;background:#425c54;color:white;border-radius:8px;padding:12px 22px;text-decoration:none">Review invitation</a>
      <p style="font-size:14px">This invitation expires ${expires}.</p>
      <p style="border-top:1px solid #ded5e5;padding-top:16px;color:#655c6d;font-size:14px">${footer}</p>
      </div></body></html>`,
  };
}

function reply(status, code = 200) {
  return Response.json({status}, {headers, status:code});
}

export async function handleInvitation(request, env, send = fetch) {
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
      body:JSON.stringify({from, to:[invite.email], ...message(invite, body.id)}),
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
