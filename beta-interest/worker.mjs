// Proposed standalone Worker. No deployment configuration or planner access.
const origin = 'https://www.ourbigdayplanner.com';
const unavailable = 'We couldn’t confirm your request. Please try again later.';

function reply(status, message) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Beta access | Our Big Day</title><link rel="stylesheet" href="/site.css">
    <main class="wrap"><h1>Beta access</h1><p role="status">${message}</p>
    <a class="text-link" href="/#beta">Return to Our Big Day</a></main></html>`, {
    status, headers: {
      'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store',
      'X-Robots-Tag':'noindex', 'Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'"
    }
  });
}

export default {
  async fetch(request, env) {
    if (request.url !== origin+'/beta-interest' || request.method !== 'POST'
        || request.headers.get('Origin') !== origin) return reply(403, unavailable);
    const address = request.headers.get('CF-Connecting-IP');
    if (env.OPEN !== 'yes' || !address || !env.INTEREST || !env.THROTTLE) return reply(503, unavailable);
    const size = Number(request.headers.get('Content-Length'));
    if (!size || size > 1024 || request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
      return reply(400, 'Please submit the email form on our website.');
    }
    try {
      const limit = await env.THROTTLE.limit({key:address});
      if (!limit.success) return reply(429, 'Please wait a minute before trying again.');
      const data = new URLSearchParams(await request.text());
      const email = data.get('email')?.trim().toLowerCase() || '';
      if (data.get('website') || data.getAll('email').length !== 1 || email.length > 254 ||
          !/^[^@\s<>]+@[^@\s<>.]+(?:\.[^@\s<>.]+)+$/.test(email)) {
        return reply(400, 'Please check your email address and try again.');
      }
      const result = await env.INTEREST.prepare(
        'INSERT INTO interest (email) VALUES (?) ON CONFLICT(email) DO NOTHING'
      ).bind(email).run();
      if (result.success !== true) return reply(503, unavailable);
      return reply(200, 'Your email is on the beta interest list. You’ll still need an invitation to sign in.');
    } catch {
      return reply(503, unavailable);
    }
  }
};
