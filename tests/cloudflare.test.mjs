import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeStaging} from '../scripts/site-assets.mjs';
import {target} from '../scripts/environment.mjs';

async function output(t){
  const dir=await mkdtemp(join(tmpdir(),'planner-pages-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
const settings={
  CF_PAGES_BRANCH:'staging', STAGING_MODE:'app',
  STAGING_SITE:'https://staging.ourbigdayplanner.com/',
  STAGING_REF:'x'.repeat(20), STAGING_PUBLISHABLE_KEY:'sb_publishable_'+'x'.repeat(30)
};

test('Pages placeholder has no app assets or network access',async t=>{
  const dir=await output(t);
  await writeStaging({CF_PAGES_BRANCH:'staging',STAGING_MODE:'placeholder'},dir);
  assert.deepEqual((await readdir(dir)).sort(),['_headers','index.html']);
  assert.match(await readFile(dir+'/_headers','utf8'),/default-src 'none'/);
  assert.doesNotMatch(await readFile(dir+'/index.html','utf8'),/script|supabase/i);
});

test('Pages rejects other branches, missing settings and production before writing',async t=>{
  const dir=await output(t);
  for(const override of [{CF_PAGES_BRANCH:'main'},{CF_PAGES_BRANCH:undefined},{STAGING_MODE:undefined},
    {STAGING_REF:''},{STAGING_PUBLISHABLE_KEY:target('production').config.publishableKey}]){
    await assert.rejects(writeStaging({...settings,...override},dir));
  }
  assert.deepEqual(await readdir(dir),[]);
});

test('integrated Pages output uses only the staging project and disables invitation email',async t=>{
  const dir=await output(t);
  await writeStaging(settings,dir);
  const config=await readFile(dir+'/config.js','utf8');
  assert(config.includes('https://staging.ourbigdayplanner.com'));
  assert(config.includes('"invitationEmail":false'));
  assert(!config.includes(target('production').config.publishableKey));
  const html=await readFile(dir+'/index.html','utf8');
  assert(!(await readdir(dir)).some(file=>file.startsWith('demo-')));
  assert.doesNotMatch(html+await readFile(dir+'/app.js','utf8'),/demo-login|installShortcuts|fixture-api/);
  assert(html.includes('https://'+settings.STAGING_REF+'.supabase.co'));
  assert(!html.includes('*.supabase.co'));
  assert((await readdir(dir)).includes('app.js'));
});
