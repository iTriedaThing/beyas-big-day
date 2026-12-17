import {mkdir,mkdtemp} from 'node:fs/promises';
import {target} from './environment.mjs';
import {writeSite} from './site-assets.mjs';
import assert from 'node:assert/strict';

const [name,...extra] = process.argv.slice(2);
assert(['staging','production'].includes(name) && !extra.length,'Select staging or production');
const selected = target(name);
await mkdir('.local',{recursive:true});
const out = await mkdtemp(`.local/${name}-`);
await writeSite(name,selected,out);
console.log(name,selected.site,selected.config.supabaseUrl,'prepared in',out,'(no upload)');
