// A standalone GitHub Pages bridge. Never derive the destination from user input.
const source = new URL(location.href);
const destination = new URL('https://app.ourbigdayplanner.com/');
const invitation = source.searchParams.get('invitation');
if (/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invitation)) {
  destination.searchParams.set('invitation', invitation);
}

// Match docs/api.js. Only implicit callbacks are supported. Keep credentials
// in the fragment, out of HTTP requests, analytics and referrers.
const auth = new URLSearchParams(source.hash.slice(1));
if (['error','error_code','code'].some(key=>source.searchParams.has(key)) ||
    auth.has('error') || auth.has('error_code')) {
  destination.hash = 'error=unsupported_or_expired_link';
} else if (['access_token','refresh_token','type'].some(key=>auth.has(key))) {
  const fields = new URLSearchParams();
  for (const key of ['access_token','refresh_token','expires_in','type']) {
    if (auth.has(key)) fields.set(key,auth.get(key));
  }
  destination.hash = fields.toString();
}
history.replaceState(null, '', source.pathname);
location.replace(destination.href);
