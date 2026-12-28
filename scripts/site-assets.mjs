import {execFileSync} from 'node:child_process';
import {readFile, writeFile} from 'node:fs/promises';
import {browserConfig,target} from './environment.mjs';
import assert from 'node:assert/strict';

// Explicit opt-in. An export, mock or helper committed under docs must stay out.
const assets = `
  index.html app.webmanifest brand.svg botanical.svg icon-192.png icon-512.png
  guest-list-template.csv pinterest.html pinterest.css pinterest.js
  colors.css comparison.css seating.css styles.css tokens.css
  inventory.js inventory-forms.js inventory-output.js inventory-view.js inventory-controller.js inventory.css inventory-print.css
  aisle.js api.js app.js archive.js budget.js colors.js comparison-editor.js
  comparison-view.js config.js criterion-catalog.js editor.js enrollment.js features.js
  guest-filters.js guest-import.js itinerary-form.js itinerary.js keyboard.js menu.js permissions.js photo-cache.js
  planner-views.js planner.js reception-floor.js seating-editor.js seating.js sync.js
  ui.js vendor-comparison.js vendor-packages.js
`.trim().split(/\s+/);

export async function writeStaging(env,out) {
  assert(env.CF_PAGES_BRANCH === 'staging','Cloudflare Pages must build the staging branch');
  if(env.STAGING_MODE === 'placeholder'){
    await writeFile(out+'/index.html',`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Our Big Day Planner | Staging</title>
<main><h1>Our Big Day Planner</h1><p>Staging setup in progress. Sign-in is unavailable.</p></main>
</html>`);
    await writeFile(out+'/_headers',"/*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n  Content-Security-Policy: default-src 'none'\n");
    return;
  }
  assert(env.STAGING_MODE === 'app','Set STAGING_MODE to placeholder or app');
  await writeSite('staging',target('staging',env),out);
}

export async function writeSite(name,selected,out) {
  if (name === 'production') {
    const expected=target('production');
    assert(selected.site===expected.site && selected.config===expected.config,'Production settings required');
    assert(selected.config.supabaseUrl==='https://nennjenlgfkblsmpkzfr.supabase.co','Wrong production project');
    assert(/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(selected.config.publishableKey),'Publishable key required');
    assert.equal(typeof selected.config.invitationEmail,'boolean');
    assert.deepEqual(Object.keys(selected.config).sort(),['invitationEmail','publishableKey','supabaseUrl']);
  }
  execFileSync('git',['ls-files','--error-unmatch','--',...assets.map(file=>'docs/'+file)]);
  for (const file of assets) {
    let data = await readFile('docs/'+file);
    if (file === 'config.js') data = browserConfig(selected);
    if (file === 'index.html') {
      const url = selected.config.supabaseUrl;
      data = data.toString().replace('https://*.supabase.co wss://*.supabase.co', url+' '+url.replace('https:', 'wss:'))
        .replace('<body>', name === 'staging' ? '<body><aside>Staging - Fictional data only</aside>' : '<body>');
      assert(data.includes(url) && !data.includes('*.supabase.co'));
    }
    if (name === 'staging') assert(!data.includes('nennjenlgfkblsmpkzfr'), 'Production reference in '+file);
    if (!file.endsWith('.png')) {
      assert(!/sb_secret_|sb_publishable_fixture|demo-login|fixture-api|SUPABASE_SERVICE_ROLE_KEY|RESEND_API_KEY\s*=/.test(data),
        'Unexpected fixture or server configuration in '+file);
    }
    if (file.endsWith('.csv')) assert.equal(data.toString().trim().split(/\r?\n/).length,1,'Template must be empty');
    await writeFile(out+'/'+file,data);
  }
  await writeFile(out+'/_headers','/*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n');
  await writeFile(out+'/404.html','<!doctype html><html lang="en"><title>Page unavailable</title><a href="/">Open Our Big Day</a></html>');
}
