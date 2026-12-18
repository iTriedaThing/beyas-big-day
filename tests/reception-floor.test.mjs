import test from 'node:test';
import assert from 'node:assert/strict';
import {canResizeReceptionFloor,floorPositionLimits,mountReceptionFloor,moveFloorPosition,receptionFloor,validFloorPosition,zoomFloorCamera} from '../docs/reception-floor.js';
import {renderSeating} from '../docs/seating.js';
import {seatingForm} from '../docs/seating-editor.js';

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
  assert.deepEqual(moveFloorPosition(start,-500,5000,1,room),{x:0,y:floorPositionLimits(room).y});
  const camera={zoom:1,x:300,y:160};
  assert.deepEqual(zoomFloorCamera(camera,1.5,600,300,room),{zoom:1.5,x:600,y:315});
  assert.deepEqual(zoomFloorCamera(camera,0.1,600,300,room),{zoom:0.1,x:0,y:0});
});

test('saved canvas bounds stay fixed with tables at the edge, moved inward or absent',()=>{
  const size={width:2016,height:1524}, units=[{id:'head'}];
  const edge=floorPositionLimits(size);
  for (const [tables,positions] of [[units,{head:edge}],[units,{head:{x:28,y:28}}],[[],{}]]) {
    const {width,height}=receptionFloor(tables,positions,size);
    assert.deepEqual({width,height},size);
  }
  assert.deepEqual(moveFloorPosition(edge,200,200,1,size),edge);
  assert.deepEqual(floorPositionLimits({width:1000284,height:1000368}),{x:1000000,y:1000000});
  assert.equal(canResizeReceptionFloor({width:1000284,height:1524},'wider'),false);
  assert.equal(canResizeReceptionFloor({width:1000284,height:1524},'deeper'),true);
  const edgeRoom = receptionFloor(units,{head:edge},size);
  assert.equal(canResizeReceptionFloor(edgeRoom,'narrower'),false);
  assert.equal(canResizeReceptionFloor(edgeRoom,'shallower'),false);
  const smallRoom = receptionFloor([],{}, {width:312,height:396});
  assert.equal(smallRoom.width,312);
  assert.equal(canResizeReceptionFloor(smallRoom,'narrower'),false);
});

test('table gestures finish once, ignore chairs and never save after cancellation or detachment',async()=>{
  const handlers=new Map(), saves=[];
  let captures=0, finishes=0, reject=false;
  const table={
    isConnected:true,
    dataset:{floorTable:'head',floorX:'155',floorY:'230'},style:{},hasAttribute:()=>true,
    classList:{add(){},remove(){}},setPointerCapture(){captures++;}
  };
  const surface={dataset:{width:'1448',height:'788',revision:'7'},style:{setProperty(){}},children:[table]};
  const viewport={
    isConnected:true,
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
  const controls=mountReceptionFloor(viewport,{zoom:2,x:0,y:0},{
    canStartMove:()=>true,onGestureEnd:()=>finishes++,
    saveMove:async(...args)=>{
      if (reject) throw new Error('Stale revision');
      saves.push(args);
    }
  });
  fire('pointerdown',10,10,chair);
  assert.equal(captures,0);
  assert.equal(controls.interacting,false);
  fire('pointerdown',10,10);
  fire('pointermove',70,90);
  assert.equal(controls.interacting,true);
  assert.equal(captures,1);
  assert.equal(table.style.left,'185px');
  assert.equal(saves.length,0);
  await fire('pointerup',90,100);
  await fire('lostpointercapture');
  assert.equal(controls.interacting,false);
  assert.equal(finishes,1);
  assert.equal(table.style.left,'195px');
  assert.deepEqual(saves,[['head',{x:195,y:275},7]]);
  for (const end of ['pointercancel','lostpointercapture','pointerup']) {
    reject=end==='pointerup';
    fire('pointerdown',10,10);
    fire('pointermove',70,90);
    await fire(end,70,90);
    assert.equal(controls.interacting,false);
    assert.equal(table.style.left,'155px');
  }
  assert.equal(finishes,4);
  reject=false;
  fire('pointerdown',10,10);
  fire('pointermove',70,90);
  viewport.isConnected=false;
  await fire('pointerup',70,90);
  assert.equal(finishes,4);
  assert.equal(saves.length,1);
});

test('floor plan uses the same available chair targets and keeps read-only layouts visible',()=>{
  const data={seating_ready:true,seating_revisions:{},seating_placements:[{event:'reception',unit_id:'head',guest_id:'g',seat:1}],
    seating_units:[{id:'head',event:'reception',label:'Head & party',shape:'rectangle',capacity:8,position:1}],
    invitations:[{id:'h',household_name:'Household'}],guests:[{id:'g',invitation_id:'h',name:'Guest name'}],
    reception_layout:{revision:2,room:{width:2016,height:1524},positions:{head:{x:155,y:230}}}};
  const floor=renderSeating(data,'reception','',{view:'floor'});
  assert.match(floor,/Head &amp; party/);
  const print=floor.split('class="floor-print"')[1];
  assert.match(print,/viewBox="0 0 2016 1524"/);
  assert.match(print,/<svg x="155" y="230"/);
  assert.match(print,/Head &amp; party/);
  assert.equal(print.match(/<circle /g).length,8);
  assert.doesNotMatch(print,/Guest name|Household|data-action/);
  assert.match(floor,/data-floor-table="head" data-floor-x="155" data-floor-y="230"/);
  assert.match(floor,/data-floor-draggable/);
  assert.match(floor,/data-action="reception-floor-move"/);
  assert.match(floor,/More width/);
  assert.match(floor,/More depth/);
  assert.match(floor,/Less width/);
  assert.match(floor,/Less depth/);
  assert.match(floor,/data-width="2016" data-height="1524"/);
  assert.match(floor,/data-action="reception-chair" data-id="head" data-value="2"/);
  assert.doesNotMatch(floor,/data-action="reception-chair" data-id="head" data-value="1"/);
  const anonymous=renderSeating(data,'reception','',{view:'floor',readOnly:true,canSeeGuests:false});
  assert.match(anonymous,/data-floor-table="head" data-floor-x="155" data-floor-y="230"/);
  assert.match(anonymous,/Print floor plan/);
  assert.match(anonymous,/1 \/ 8 assigned/);
  assert.match(anonymous,/data-width="2016" data-height="1524"/);
  assert.doesNotMatch(anonymous,/Guest name|data-floor-draggable|reception-floor-resize|data-action="reception-floor-move"|data-action="reception-chair"/);
  const empty=renderSeating({...data,seating_units:[],seating_placements:[]},'reception','',{view:'floor'});
  assert.match(empty,/No reception tables yet/);
  assert.doesNotMatch(empty,/Print floor plan|floor-print/);
  assert.match(empty,/More width/);
  const oldFloor=renderSeating({...data,reception_layout:{...data.reception_layout,room:undefined}},'reception','',{view:'floor'});
  assert.match(oldFloor,/data-width="1448" data-height="788"/);
  assert.doesNotMatch(oldFloor,/reception-floor-resize/);
  const oldSchema=renderSeating({...data,reception_layout:undefined},'reception','',{view:'floor'});
  assert.match(oldSchema,/reception-tables-grid/);
  assert.doesNotMatch(oldSchema,/reception-floor-view/);
  assert.doesNotMatch(renderSeating(data,'ceremony','',{view:'floor'}),/reception-floor-view/);
});

test('a zero-seat table is movable and editable in the reception plan and has no seat controls',()=>{
  const data={seating_ready:true,seating_revisions:{},seating_placements:[],invitations:[],guests:[],
    seating_units:[{id:'cake',event:'reception',label:'Cake table',shape:'square',capacity:0,position:1}],
    reception_layout:{revision:0,room:{width:1448,height:788},positions:{cake:{x:28,y:28}}}};
  for (const view of ['floor','grid']) {
    const board = renderSeating(data,'reception','',{view});
    assert.match(board,/Cake table/);
    assert.match(board,/No guest seats/);
    assert.doesNotMatch(board,/0 \/ 0 assigned|data-action="reception-chair"|reception-placement-bar/);
    if (view==='floor') assert.match(board,/data-floor-table="cake"[^>]*data-floor-draggable/);
  }
  const details = renderSeating(data,'reception','cake');
  assert.match(details,/No guest seats/);
  assert.match(details,/Edit table/);
  assert.doesNotMatch(details,/Assign household|Choose a numbered seat/);
});

test('zero-seat circles, squares and rectangles keep the regular tabletop diagram in both views',()=>{
  const data={seating_ready:true,seating_revisions:{},seating_placements:[],invitations:[],guests:[],
    seating_units:['round','square','rectangle'].map((shape,index)=>({
      id:shape,event:'reception',label:shape,shape,capacity:8,position:index+1
    })),
    reception_layout:{revision:0,room:{width:1448,height:788},positions:{}}};
  const noSeats={...data,seating_units:data.seating_units.map(unit=>({...unit,capacity:0}))};
  const diagrams = board => [...board.matchAll(/<svg class="([^"]*)" viewBox="([^"]*)"[^>]*><g class="surface">(.*?)<\/g>/g)]
    .map(match=>match.slice(1));
  for (const view of ['grid','floor']) {
    const withSeats = renderSeating(data,'reception','',{view});
    const withoutSeats = renderSeating(noSeats,'reception','',{view});
    assert.equal(diagrams(withSeats).length,3);
    assert.deepEqual(diagrams(withoutSeats),diagrams(withSeats),view);
    assert.doesNotMatch(withoutSeats,/class="reception-chair\b/);
  }
});

test('seat count accepts zero in reception add and edit forms on the new schema only',()=>{
  const table={id:'cake',event:'reception',label:'Cake',capacity:0,position:1,shape:'square'};
  const data={seating_ready:true,seating_revisions:{},seating_placements:[],invitations:[],guests:[],seating_units:[table],
    reception_layout:{minimum_table_capacity:0}};
  const saved=[];
  let fields, submit;
  const openForm=(_,html,onSave)=>{fields=html;submit=onSave;};
  const save=(event,revision,command)=>saved.push({event,revision,command});
  seatingForm('add','',{data,event:'reception',openForm,save});
  assert.match(fields,/name="capacity"[^>]*min="0"/);
  submit({capacity:'0',quantity:'2',shape:'square'});
  assert.equal(saved[0].command.capacity,0);
  assert.equal(saved[0].command.quantity,2);
  seatingForm('edit','cake',{data,event:'reception',openForm,save});
  assert.match(fields,/name="capacity"[^>]*value="0"[^>]*min="0"/);
  seatingForm('add','',{data,event:'ceremony',openForm,save});
  assert.match(fields,/name="capacity"[^>]*min="1"/);
  seatingForm('add','',{data:{...data,reception_layout:{}},event:'reception',openForm,save});
  assert.match(fields,/name="capacity"[^>]*min="1"/);
});
