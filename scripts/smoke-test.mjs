import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync} from 'node:fs';
import {checkout} from './dev-server.mjs';
import {target,browserConfig} from './environment.mjs';

const name=process.argv[2];
const selected=target(name);
if(name!=='development') console.log('Read-only smoke',name,selected.site);
async function get(url,options={}) {
  const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)});
  assert(response.ok,'HTTP '+response.status+' at '+url);
  if(name==='production') assert.match(response.headers.get('cache-control') || '',/\bno-store\b/);
  return response.text();
}
async function assets(site) {
  const html=await get(site);
  if(name==='development') assert(html.includes('Local demo - Fictional data only'));
  if(name==='staging') assert(html.includes('Staging - Fictional data only'));
  if(name==='production'){
    assert.doesNotMatch(html,/Fictional data|demo-login|\*\.supabase\.co/);
    const api=selected.config.supabaseUrl;
    assert(html.includes("connect-src 'self' "+api+' '+api.replace('https:', 'wss:')));
    const release=JSON.parse(await get(site+'release.json'));
    const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.deepEqual(release,{environment:name,commit},'Run from the deployed revision or check the upload');
    console.log('Verified production revision',commit);
    assert.equal(JSON.parse(await get(site+'app.webmanifest')).start_url,'./');
    assert.match(await get(site+'brand.svg'),/<svg/);
    assert.match(await get(site+'styles.css'),/@import/);
  }
  assert.match(html,/src=".\/app\.js"/);
  assert.match(await get(site+'app.js'),/renderAccess/);
  return get(site+'config.js');
}
if(name==='development'){
  assert(existsSync('.local/dev-port'),'Start node scripts/serve.mjs in this worktree first');
  const port=Number(readFileSync('.local/dev-port','utf8'));
  assert(Number.isInteger(port) && port>=1024 && port<=65534,'Restart the development server');
  console.log('Read-only smoke development',port,port+1);
  const ids=new Set();
  for(const number of [port,port+1]){
    const site=`http://127.0.0.1:${number}/`;
    assert.equal(await get(site+'__checkout'),checkout,'Wrong worktree. Restart the development server.');
    assert.match(await assets(site),/sb_publishable_fixture/);
    assert.match(await get(site+'demo-login.js'),/Open as restricted member/);
    assert.match(await get(site+'demo-login.css'),/#demo-login/);
    for(const role of ['preview','partner']){
      const post=async(path,body,token='')=>JSON.parse(await get(site+'fixture-api/'+path,{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)
      }));
      const auth=await post('auth/v1/token?grant_type=password',{email:role+'@example.invalid'});
      const access=await post('rest/v1/rpc/planner_access',{},auth.access_token);
      const [wedding]=access.weddings;
      assert.equal(wedding.is_owner,role==='preview');
      const data=await post('rest/v1/rpc/shared_planner_snapshot',{w:wedding.id},auth.access_token);
      assert.equal(data.wedding.id,wedding.id);
      ids.add(wedding.id);
      if(role==='partner'){
        assert.equal(data.permissions.vendors,'view');
        assert(!data.payments && !data.inventory);
      } else {
        assert(Array.isArray(data.payments));
        assert(Array.isArray(data.inventory));
        assert(access.available_feature_permissions.inventory.includes('manage'));
      }
    }
  }
  assert.equal(ids.size,2);
  console.log('Both local demos, mock sign-in and member snapshots passed');
} else {
  const source=await assets(selected.site);
  if(name==='legacy'){
    assert(source.includes(selected.config.supabaseUrl) && source.includes(selected.config.publishableKey),'Unexpected legacy project');
  } else assert(source.trim()===browserConfig(selected).trim(),'Unexpected deployed configuration');
  await import('./check-public-access.mjs');
}
