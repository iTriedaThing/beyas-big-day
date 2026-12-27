import {intake} from './intake.mjs';

import {betaMessage} from './mail.mjs';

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
      const message = betaMessage(flag==='notified',row.email);
      try {
        const response = await send('https://api.resend.com/emails',{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
          headers:{Authorization:'Bearer '+env.BETA_KEY,'Content-Type':'application/json',
            'Idempotency-Key':row.id+'-'+flag},
          body:JSON.stringify(message)
        });
        const id = response.ok && (await response.json()).id;
        if (typeof id!=='string' || !id) throw Error('Beta delivery pending');
        await db.prepare('UPDATE interest SET '+flag+'=1, '+flag+'_id=? WHERE id=?').bind(id,row.id).run();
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
