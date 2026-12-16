import {execFileSync} from 'node:child_process';
import {mkdir, readFile, writeFile, mkdtemp} from 'node:fs/promises';
import {target,browserConfig} from './environment.mjs';
import assert from 'node:assert/strict';

const [name,...extra] = process.argv.slice(2);
assert(['staging','production'].includes(name) && !extra.length,'Select staging or production');
const selected = target(name);
await mkdir('.local',{recursive:true});
const out = await mkdtemp(`.local/${name}-`);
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
console.log(name,selected.site,selected.config.supabaseUrl,'prepared in',out,'(no upload)');
