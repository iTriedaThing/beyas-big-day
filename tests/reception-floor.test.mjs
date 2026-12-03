import test from 'node:test';
import assert from 'node:assert/strict';
import {mountReceptionFloor,moveFloorPosition,receptionFloor,validFloorPosition,zoomFloorCamera} from '../docs/reception-floor.js';
import {renderSeating} from '../docs/seating.js';

test('a shared position stays fixed and new tables start in unoccupied grid slots',()=>{
  const units=[{id:'head'},{id:'garden'},{id:'new'}];
  const saved={head:{x:312,y:28},archived:{x:700,y:80},new:{x:-1,y:0}};
  const room=receptionFloor(units,saved);
  assert.deepEqual([...room.positions],[
    ['head',{x:312,y:28}],['garden',{x:28,y:28}],['new',{x:596,y:28}]
  ]);
  assert.deepEqual(receptionFloor(units.slice(1),saved).positions.get('garden'),{x:28,y:28});
  assert.ok(receptionFloor([{id:'head'}],{head:{x:5000,y:6000}}).height>6000);
  assert.equal(validFloorPosition({x:2.5,y:0}),false);
  assert.equal(validFloorPosition({x:0,y:1000001}),false);
});

test('table movement uses logical units and zoom keeps the same point in view when possible',()=>{
  const room=receptionFloor([{id:'head'}],{});
  const start={x:100,y:90};
  assert.deepEqual(moveFloorPosition(start,100,-40,2,room),{x:150,y:70});
  assert.deepEqual(moveFloorPosition(start,-500,5000,1,room),{x:0,y:room.height-room.tableHeight});
  const camera={zoom:1,x:300,y:160};
  assert.deepEqual(zoomFloorCamera(camera,1.5,600,300,room),{zoom:1.5,x:600,y:315});
  assert.deepEqual(zoomFloorCamera(camera,0.1,600,300,room),{zoom:0.1,x:0,y:0});
});

test('dragging a table card saves the release position and leaves chair controls alone',()=>{
  const handlers=new Map(), saves=[];
  let captures=0;
  const table={
    dataset:{floorTable:'head',floorX:'155',floorY:'230'},style:{},hasAttribute:()=>true,
    classList:{add(){},remove(){}},setPointerCapture(){captures++;}
  };
  const surface={dataset:{width:'1448',height:'788',revision:'7'},style:{setProperty(){}},children:[table]};
  const viewport={
    scrollLeft:0,scrollTop:0,clientWidth:800,clientHeight:500,focus(){},
    firstElementChild:{firstElementChild:surface,style:{}},parentElement:{querySelector:()=>({})},
    classList:{remove(){}},addEventListener:(name,handler)=>handlers.set(name,handler)
  };
  const body={closest:selector=>selector==='[data-floor-table]'?table:null};
  const chair={closest:selector=>selector==='[data-floor-table]'?table:
    selector.includes('a,')?{dataset:{action:'reception-chair'}}:null};
  const fire=(type,clientX,clientY,target=body)=>handlers.get(type)({
    type,clientX,clientY,target,isPrimary:true,button:0,pointerId:1,pointerType:'mouse',preventDefault(){}
  });
  mountReceptionFloor(viewport,{zoom:2,x:0,y:0},{
    canStartMove:()=>true,saveMove:async(...args)=>{saves.push(args);}
  });
  fire('pointerdown',10,10,chair);
  assert.equal(captures,0);
  fire('pointerdown',10,10);
  fire('pointermove',70,90);
  assert.equal(captures,1);
  assert.equal(table.style.left,'185px');
  assert.equal(saves.length,0);
  fire('pointerup',90,100);
  assert.equal(table.style.left,'195px');
  assert.deepEqual(saves,[['head',{x:195,y:275},7]]);
});

test('floor plan uses the same available chair targets and keeps read-only layouts visible',()=>{
  const data={seating_ready:true,seating_revisions:{},seating_placements:[{event:'reception',unit_id:'head',guest_id:'g',seat:1}],
    seating_units:[{id:'head',event:'reception',label:'Head & party',shape:'rectangle',capacity:8,position:1}],
    invitations:[{id:'h',household_name:'Household'}],guests:[{id:'g',invitation_id:'h',name:'Guest name'}],
    reception_layout:{revision:2,positions:{head:{x:155,y:230}}}};
  const floor=renderSeating(data,'reception','',{view:'floor'});
  assert.match(floor,/Head &amp; party/);
  assert.match(floor,/data-floor-table="head" data-floor-x="155" data-floor-y="230"/);
  assert.match(floor,/data-floor-draggable/);
  assert.match(floor,/data-action="reception-floor-move"/);
  assert.match(floor,/data-action="reception-chair" data-id="head" data-value="2"/);
  assert.doesNotMatch(floor,/data-action="reception-chair" data-id="head" data-value="1"/);
  const anonymous=renderSeating(data,'reception','',{view:'floor',readOnly:true,canSeeGuests:false});
  assert.match(anonymous,/data-floor-table="head" data-floor-x="155" data-floor-y="230"/);
  assert.match(anonymous,/1 \/ 8 assigned/);
  assert.doesNotMatch(anonymous,/Guest name|data-floor-draggable|data-action="reception-floor-move"|data-action="reception-chair"/);
  const oldSchema=renderSeating({...data,reception_layout:undefined},'reception','',{view:'floor'});
  assert.match(oldSchema,/reception-tables-grid/);
  assert.doesNotMatch(oldSchema,/reception-floor-view/);
  assert.doesNotMatch(renderSeating(data,'ceremony','',{view:'floor'}),/reception-floor-view/);
});
