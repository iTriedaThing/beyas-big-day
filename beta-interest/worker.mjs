import {intake} from './intake.mjs';

const inbox = 'beta@ourbigdayplanner.com';

// Only the scheduled handler has a delivery path. Never send from a public request.
export async function maintain(env, send) {
  const db = env.INTEREST;
  await db.prepare("DELETE FROM interest WHERE requested_at <= datetime('now','-89 days')").run();
  await db.prepare("DELETE FROM mail_attempt WHERE at <= datetime('now','-24 hours')").run();
  if (env.MAIL !== 'yes') return;
  if (!env.BETA_KEY) throw Error('Beta mail configuration missing');
  let failed = false;
  const batch = await db.prepare(`SELECT id,email,notified,acknowledged FROM interest
    WHERE requested_at > datetime('now','-20 hours') AND (notified=0 OR acknowledged=0)
      AND attempts < 3 AND (last_attempt IS NULL OR last_attempt <= datetime('now','-15 minutes'))
    ORDER BY attempts, requested_at LIMIT 5`).all();
  for (const row of batch.results) {
    // Claim once across overlapping schedules. A crash leaves a bounded retry window.
    const claim = await db.prepare(`UPDATE interest SET attempts=attempts+1, last_attempt=CURRENT_TIMESTAMP
      WHERE id=? AND attempts<3 AND (last_attempt IS NULL OR last_attempt<=datetime('now','-15 minutes'))
      AND acknowledged=? AND notified=?`).bind(row.id,row.acknowledged,row.notified).run();
    if (claim.meta.changes !== 1) continue;
    for (const flag of ['notified','acknowledged']) {
      if (row[flag]) continue;
      // Reserve before sending, even on network failure. Keep capacity for planner mail.
      const slot = await db.prepare(`INSERT INTO mail_attempt(at) SELECT CURRENT_TIMESTAMP
        WHERE (SELECT count(*) FROM mail_attempt WHERE at>datetime('now','-24 hours')) < 20`).run();
      if (slot.meta.changes !== 1) throw Error('Beta mail budget reached');
      const internal = flag === 'notified';
      const message = {
        from:internal ? 'Our Big Day Requests <requests@ourbigdayplanner.com>' : 'Our Big Day <'+inbox+'>',
        to:[internal ? inbox : row.email], reply_to:inbox,
        subject:internal ? 'A beta request is ready for review' : 'We got your beta request!',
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
