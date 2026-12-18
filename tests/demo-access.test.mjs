import test from 'node:test';
import assert from 'node:assert/strict';
import {menuEstimate} from '../docs/menu.js';
import * as demoAccess from '../scripts/demo-access.mjs';
import {installMock} from './fixture.js';

function mock(){
  const {fetch,WebSocket}=globalThis;
  try {
    installMock(menuEstimate,{demoAccess});
    const request=globalThis.fetch;
    return (path,token,body={})=>request('https://fixture.supabase.co/'+path,{
      method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)
    });
  } finally { Object.assign(globalThis,{fetch,WebSocket}); }
}

const rpc='rest/v1/rpc/';
const snapshot=rpc+'shared_planner_snapshot';

test('demo permissions survive refresh and isolate concurrent roles',async()=>{
  const post=mock();
  const login=async demoGrants=>(await post('auth/v1/token?grant_type=password','',{
    email:'partner@example.invalid',demoGrants
  })).json();
  const {refresh_token}=await login({seating:'edit',menu:'view'});
  const {access_token}=await (await post('auth/v1/token?grant_type=refresh_token','',{refresh_token})).json();
  const data=await (await post(snapshot,access_token)).json();
  assert.deepEqual(data.permissions,{seating:'edit',menu:'view'});
  assert(data.reception_layout && data.menu_courses);
  assert(!data.guests && !data.payments && !data.vendors);
  assert.deepEqual(data.guest_meals,[]);
  assert.equal((await post(rpc+'budget_snapshot',access_token)).status,403);
  assert.equal((await post(snapshot,'unknown')).status,403);
  const empty=await (await post(snapshot,(await login({})).access_token)).json();
  assert.deepEqual(empty.permissions,{});
  assert(!empty.vendors && !empty.tasks);
  const manual=await (await post(snapshot,(await login()).access_token)).json();
  assert.deepEqual(manual.permissions,{vendors:'view'});
  assert((await (await post(snapshot,'fixture')).json()).payments);
  for(const grants of [{budget:'owner'},{unknown:'view'},null,[]]){
    assert.throws(()=>demoAccess.memberToken(grants));
  }
});

test('restricted saves respect edit, delete and dependent permissions',async()=>{
  const post=mock();
  const viewer=demoAccess.memberToken({planning:'view'});
  const editor=demoAccess.memberToken({planning:'edit',menu:'edit'});
  const owner=async()=> (await post(rpc+'budget_snapshot','fixture')).json();
  const w=(await owner()).wedding.id;
  const change={w,kind:'tasks',record_id:'vision',expected:1,changes:{title:'Demo edit'}};
  assert.equal((await post(rpc+'save_planning_record',viewer,change)).status,403);
  assert.equal((await post(rpc+'save_planning_record',editor,change)).status,200);
  assert.equal((await owner()).tasks.find(t=>t.id==='vision').title,'Demo edit');
  assert.equal((await post(rpc+'delete_record',editor,{w,t:'tasks'})).status,403);
  assert.equal((await post(rpc+'save_shared_menu_link',editor,{w})).status,403);
  assert(demoAccess.allowed('rpc/delete_record',{w,t:'tasks'},await owner(),{planning:'delete'}));
});

test('Manage delegates only the selected feature to a fictional recipient',async()=>{
  const post=mock();
  const manager=demoAccess.memberToken({planning:'manage',budget:'view'});
  const member=async()=> (await (await post(rpc+'feature_management',manager)).json()).members[0];
  const recipient=(await member()).user_id;
  const update=(feature,level)=>post(rpc+'update_feature_grant',manager,{recipient,feature,level});
  assert.equal((await update('planning','edit')).status,200);
  assert.deepEqual((await member()).grants,{planning:'edit'});
  assert.equal((await update('budget','edit')).status,403);
  assert.equal((await update('planning','manage')).status,403);
});
