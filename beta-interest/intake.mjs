const origin = 'https://www.ourbigdayplanner.com';
const unavailable = 'We couldn’t confirm your request. Please try again later.';
const accepted = 'Thanks for letting us get to know you two! We review requests by hand and will be in touch if a spot opens up. You’ll still need an invitation to join.';
const headers = {
  'Cache-Control':'no-store', 'X-Robots-Tag':'noindex', 'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'"
};

export async function intake(request, env) {
  function reply(status, message = unavailable) {
    if (request.headers.get('Accept') === 'application/json') {
      return Response.json({accepted:status===200,message},{status,headers});
    }
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Beta access | Our Big Day</title><link rel="stylesheet" href="/site.css">
      <main class="wrap"><h1>Beta access</h1><p>${message}</p>
      <a class="text-link" href="/#beta">Return to Our Big Day</a></main></html>`, {
      status,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}
    });
  }
  if (request.url !== origin+'/beta-interest' || request.method !== 'POST'
      || request.headers.get('Origin') !== origin) return reply(403);
  const address = request.headers.get('CF-Connecting-IP');
  if (env.OPEN !== 'yes' || !address || !env.INTEREST || !env.THROTTLE) return reply(503);
  const size = Number(request.headers.get('Content-Length'));
  const invalid = 'Please check your email, tick the consent box and answer at least one question in 300 characters or fewer.';
  if (!Number.isInteger(size) || size < 1 || size > 8192 ||
      request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return reply(400,invalid);
  try {
    const limit = await env.THROTTLE.limit({key:address});
    if (!limit.success) return reply(429,'Please wait a minute before trying again.');
    const body = await request.arrayBuffer();
    if (body.byteLength !== size) return reply(400,invalid);
    const data = new URLSearchParams(new TextDecoder().decode(body));
    const fields = ['email','ritual','detail','website','consent'];
    if ([...data.keys()].some(k=>!fields.includes(k) || data.getAll(k).length!==1)
        || data.get('website') || data.get('consent') !== 'yes') return reply(400,invalid);
    const email = data.get('email')?.trim().toLowerCase() || '';
    const [ritual,detail] = ['ritual','detail'].map(k=>(data.get(k)||'').replaceAll('\r\n','\n').trim());
    if ((!ritual && !detail) || [ritual,detail].some(s=>s.length>300 || /[\x00-\x08\x0b-\x1f\x7f]/.test(s))
        || email.endsWith('@ourbigdayplanner.com') || email.length>254 || email.includes('..') || email.startsWith('.') || email.includes('.@')
        || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email)) {
      return reply(400,invalid);
    }
    const result = await env.INTEREST.prepare(
      // A single write serializes the capacity check. The no-op update reports the
      // same change count as a new row, preserving answers, age and delivery flags.
      `INSERT INTO interest(id,email,ritual,detail,consent_version)
       SELECT ?,?,?,?,'v2'
       WHERE (SELECT count(*) FROM interest WHERE requested_at>datetime('now','-24 hours')) < 10
       ON CONFLICT(email) DO UPDATE SET email=excluded.email`
    ).bind(crypto.randomUUID(),email,ritual,detail).run();
    if (!result.success || !result.meta) return reply(503);
    if (result.meta.changes === 0) return reply(429,'We’re at capacity for today. Please try again tomorrow.');
    return result.meta.changes === 1 ? reply(200,accepted) : reply(503);
  } catch {
    return reply(503);
  }
}
