import {intake} from './intake.mjs';

const inbox = 'beta@ourbigdayplanner.com';

// Only the scheduled handler has a delivery path. Never send from a public request.
export async function maintain(env, send) {
  const db = env.INTEREST;
  await db.prepare("DELETE FROM interest WHERE requested_at <= datetime('now','-90 days')").run();
  if (env.MAIL !== 'yes') return;
  if (!env.BETA_KEY || !env.BETA_FROM) throw Error('Beta mail configuration missing');
  let failed = false;
  const batch = await db.prepare(`SELECT id,email,notified,acknowledged FROM interest
    WHERE requested_at > datetime('now','-20 hours') AND (notified=0 OR acknowledged=0)
    ORDER BY requested_at LIMIT 5`).all();
  for (const row of batch.results) {
    for (const flag of ['notified','acknowledged']) {
      if (row[flag]) continue;
      const internal = flag === 'notified';
      const message = {
        from:env.BETA_FROM, to:[internal ? inbox : row.email], reply_to:inbox,
        subject:internal ? 'A beta request is ready for review' : 'Your Our Big Day beta request',
        text:internal ? 'A couple has requested beta access. Please check the private review list.'
          : 'Thanks for telling us a little about you two! We read each request ourselves. If a spot opens up for you, we’ll send a separate invitation. No account has been created. If this wasn’t you or you’d like us to delete your request, just reply to this email.'
      };
      try {
        const response = await send('https://api.resend.com/emails',{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
          headers:{Authorization:'Bearer '+env.BETA_KEY,'Content-Type':'application/json',
            'Idempotency-Key':row.id+'-'+flag},
          body:JSON.stringify(message)
        });
        if (!response.ok || !(await response.json()).id) throw Error('Beta delivery pending');
        await db.prepare('UPDATE interest SET '+flag+'=1 WHERE id=?').bind(row.id).run();
      } catch {
        failed = true;
      }
    }
  }
  if (failed) throw Error('Beta delivery pending');
}

export default {
  fetch:intake,
  async scheduled(event,env) {
    await maintain(env,fetch);
  }
};
