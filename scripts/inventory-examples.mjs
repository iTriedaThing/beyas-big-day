// Render only the synthetic planner, without a server, Auth or network access.
import {mkdirSync, writeFileSync} from 'node:fs';
import {installMock} from '../tests/fixture.js';
import {customize} from './demo.mjs';
import {seedInventory} from './inventory-demo.mjs';
import {inventoryPlan} from '../docs/inventory.js';
import {inventorySheet} from '../docs/inventory-output.js';

const output='.local/inventory-examples';
mkdirSync(output,{recursive:true});
let data;
installMock(null,{customize:fixture=>{data=fixture;}});
customize(data,false);
seedInventory(data,false);
const plan=inventoryPlan(data);
const table=data.seating_units.find(r=>r.label==='Table 4');
for(const [name,type,scope] of [['setup','setup','table:'+table.id],['packing','packing'],['wedding','setup']]) {
  writeFileSync(output+'/'+name+'.html',`<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Our Inventory · ${name}</title>
<link rel="stylesheet" href="../../docs/styles.css">
<link rel="stylesheet" href="../../docs/inventory.css">
<link rel="stylesheet" href="../../docs/inventory-print.css">
<style>@media screen { #inventory-print {display:block;max-width:780px;margin:25px auto} }</style>
<body class="printing-inventory"><div id="inventory-print">${inventorySheet(data,plan,type,scope)}</div></body></html>`);
}
console.log('Fictional printable sheets in '+output);
