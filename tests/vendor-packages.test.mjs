import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteTotal} from '../docs/budget.js';
import {packagePrice,renderPackageTerms} from '../docs/vendor-packages.js';
import {canRunPlannerAction,scopedSaveRequirements} from '../docs/permissions.js';

const wedding={currency:'USD',planning_headcount:70};
const offer={pricing_basis:'per_person',unit_cents:1000,headcount:70,minimum_spend_cents:120000,minimum_guests:100};

test('package prices preserve unknown and zero and use saved guest counts without minimums',()=>{
  assert.equal(quoteTotal(offer),70000);
  assert.equal(quoteTotal({...offer,pricing_basis:'fixed'}),1000);
  assert.equal(quoteTotal({...offer,unit_cents:null}),null);
  assert.equal(quoteTotal({...offer,headcount:null}),null);
  assert.equal(quoteTotal({...offer,unit_cents:0}),0);
  assert.match(packagePrice(offer,wedding),/\$700\.00[\s\S]*Estimate below minimum spend[\s\S]*Planning guest count below minimum/);
  assert.match(packagePrice({...offer,unit_cents:null},{currency:'USD'}),/Price unknown[\s\S]*Estimate unknown[\s\S]*Planning guest count unknown/);
  assert.match(packagePrice({...offer,headcount:null},wedding),/Estimate needs a guest count[\s\S]*\$10\.00 per guest/);
});

test('package terms keep both groups, optional add-on prices and escaped multiline notes',()=>{
  const html=renderPackageTerms({
    notes:'Ask <Maya>\n\nConfirm & save',
    package_items:[
      {label:'Linens',offer:'included',notes:'30 colors\nAsk for <samples>'},
      {label:'Lighting',offer:'extra',notes:'Only after dark',addon_cents:0},
      {label:'Heating',offer:'extra',notes:''}
    ]
  },'USD');
  assert.match(html,/Inclusions[\s\S]*Linens[\s\S]*30 colors\nAsk for &lt;samples&gt;/);
  assert.match(html,/Exclusions[\s\S]*Lighting[\s\S]*Add-on · \$0\.00[\s\S]*Heating[\s\S]*price unknown/);
  assert.match(html,/Ask &lt;Maya&gt;\n\nConfirm &amp; save/);
});

test('Vendor Edit can create a package while expense linking also needs Budget View',()=>{
  const data={shared:true,permissions:{vendors:'edit',budget:'none'}};
  assert.equal(canRunPlannerAction(data,'package-new'),true);
  assert.equal(canRunPlannerAction(data,'package-link'),false);
  assert.deepEqual(scopedSaveRequirements('rpc/save_vendor_package',{changes:{package_name:'Example'}},data),{vendors:'edit'});
  assert.deepEqual(scopedSaveRequirements('rpc/save_vendor_package',{changes:{expense_id:'example'}},data),{vendors:'edit',budget:'view'});
});
