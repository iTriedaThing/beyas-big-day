import {mkdir,mkdtemp,copyFile,writeFile} from 'node:fs/promises';
import {legacy} from './environment.mjs';

await mkdir('.local',{recursive:true});
const root = await mkdtemp('.local/transition-');
const dir = root + new URL(legacy).pathname;
await mkdir(dir);
await writeFile(root+'/.nojekyll','');
await copyFile('transition/index.html',dir+'index.html');
await copyFile('transition/move.js',dir+'move.js');
await copyFile('docs/brand.svg',dir+'brand.svg');
console.log('GitHub user site for',legacy,'prepared in',root,'(no upload)');
