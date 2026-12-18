import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {target} from './environment.mjs';
import {writeSite} from './site-assets.mjs';
import assert from 'node:assert/strict';

const [name,...extra] = process.argv.slice(2);
assert(['staging','production'].includes(name) && !extra.length,'Select staging or production');
const selected = target(name);
const git = (...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
if (name==='production') {
  assert(!git('status','--porcelain','--untracked-files=no'),'Commit tracked changes before labeling a production package');
}
const commit=git('rev-parse','HEAD');
await mkdir('.local',{recursive:true});
const out = await mkdtemp(`.local/${name}-`);
await writeSite(name,selected,out);
await writeFile(out+'/release.json',JSON.stringify({environment:name,commit})+'\n');
console.log(name,selected.site,selected.config.supabaseUrl,commit,'prepared in',out,'(no upload)');
