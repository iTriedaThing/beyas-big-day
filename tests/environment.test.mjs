import test from 'node:test';
import assert from 'node:assert/strict';
import {target,browserConfig} from '../scripts/environment.mjs';
import {customize} from '../scripts/demo.mjs';
import {installMock} from './fixture.js';

const staging={STAGING_SITE:'https://demo.pages.dev/',STAGING_REF:'x'.repeat(20),STAGING_PUBLISHABLE_KEY:'sb_publishable_'+'x'.repeat(30)};
test('staging refuses live credentials, unsafe origins and incomplete settings',()=>{
  const live=target('production').config;
  for(const change of [{STAGING_REF:new URL(live.supabaseUrl).hostname.split('.')[0]},
    {STAGING_PUBLISHABLE_KEY:live.publishableKey},{STAGING_PUBLISHABLE_KEY:'sb_secret_example'},
    {STAGING_SITE:target('production').site},{STAGING_REF:''}]){
    assert.throws(()=>target('staging',{...staging,...change}));
  }
  assert.throws(()=>target());
  const result=target('staging',staging);
  assert.equal(result.config.invitationEmail,false);
  assert(!browserConfig(result).includes(live.supabaseUrl));
  assert.match(browserConfig(result),/location.origin/);
});

test('demos have repeatable paid, partial and unpaid installments',()=>{
  function demo(second){
    let snapshot;
    installMock(null,{customize:data=>{customize(data,second);snapshot=data;}});
    return snapshot;
  }
  const first=demo(false);
  assert.deepEqual(first,demo(false));
  assert.notEqual(first.wedding.primary_color,demo(true).wedding.primary_color);
  assert.deepEqual(first.installments.map(i=>i.amount_cents-first.payments.filter(p=>p.installment_id===i.id)
    .reduce((sum,p)=>sum+p.amount_cents,0)),[0,180000,45000]);
});
