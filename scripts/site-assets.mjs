import {execFileSync} from 'node:child_process';
import {readFile, writeFile} from 'node:fs/promises';
import {browserConfig,target} from './environment.mjs';
import assert from 'node:assert/strict';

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
  const tracked = execFileSync('git',['ls-files','-z','--','docs'],{encoding:'utf8'});
  for (const path of tracked.split('\0')) {
    const file = path.slice('docs/'.length);
    if (!/^[\w-]+\.(html|js|css|svg|png|webmanifest|csv)$/.test(file)) continue;
    let data = await readFile('docs/'+file);
    if (file === 'config.js') data = browserConfig(selected);
    if (file === 'index.html') {
      const url = selected.config.supabaseUrl;
      data = data.toString().replace('https://*.supabase.co wss://*.supabase.co', url+' '+url.replace('https:', 'wss:'))
        .replace('<body>', name === 'staging' ? '<body><aside>Staging - Fictional data only</aside>' : '<body>');
      assert(data.includes(url) && !data.includes('*.supabase.co'));
    }
    if (name === 'staging') assert(!data.includes('nennjenlgfkblsmpkzfr'), 'Production reference in '+file);
    await writeFile(out+'/'+file,data);
  }
  await writeFile(out+'/_headers','/*\n  Cache-Control: no-store\n'+(name==='staging'?'  X-Robots-Tag: noindex, nofollow\n':''));
}
