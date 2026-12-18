// Room coordinates are whole logical units. Zoom and scroll offsets are local to a view.
const gap = 28;
const tableWidth = 256;
const tableHeight = 340;
const columns = 5;
const defaultWidth = columns*(tableWidth+gap)+gap;
const defaultHeight = 788;
const coordinateLimit = 1_000_000;
const maximumZoom = 2;
const clamp = (value,min,max) => Math.min(max,Math.max(min,value));

export function validFloorPosition(point) {
  return !!point && [point.x,point.y].every(value=>Number.isInteger(value) && value>=0 && value<=coordinateLimit);
}

export function receptionFloor(units, saved, size) {
  const positions = new Map(units.filter(unit=>Object.hasOwn(saved,unit.id) && validFloorPosition(saved[unit.id]))
    .map(unit=>[unit.id,saved[unit.id]]));
  const placed = [...positions.values()];
  let slot = 0;
  for (const unit of units) {
    if (positions.has(unit.id)) continue;
    let point;
    do {
      point={x:gap+(slot%columns)*(tableWidth+gap),y:gap+Math.floor(slot/columns)*(tableHeight+gap)};
      slot++;
    } while (placed.some(other=>Math.abs(other.x-point.x)<tableWidth && Math.abs(other.y-point.y)<tableHeight));
    positions.set(unit.id,point);
  }
  let right = 0, bottom = 0;
  for (const {x,y} of positions.values()) {
    right=Math.max(right,x+tableWidth);
    bottom=Math.max(bottom,y+tableHeight);
  }
  const minimumWidth = Math.max(tableWidth+2*gap,right), minimumHeight = Math.max(tableHeight+2*gap,bottom);
  // Older snapshots infer room size from the tables and include a trailing gap.
  const width = size ? Math.max(size.width,minimumWidth) : Math.max(defaultWidth,right+gap);
  const height = size ? Math.max(size.height,minimumHeight) : Math.max(defaultHeight,bottom+gap);
  return {positions,width,height,minimumWidth,minimumHeight};
}

export function canResizeReceptionFloor(room,change) {
  switch (change) {
    case 'wider': return room.width<coordinateLimit+tableWidth+gap;
    case 'deeper': return room.height<coordinateLimit+tableHeight+gap;
    case 'narrower': return room.width>room.minimumWidth;
    case 'shallower': return room.height>room.minimumHeight;
    default: return false;
  }
}

export function floorPositionLimits(room) {
  return {x:Math.min(coordinateLimit,room.width-tableWidth),y:Math.min(coordinateLimit,room.height-tableHeight)};
}

export function moveFloorPosition(origin,dx,dy,zoom,room) {
  const limit = floorPositionLimits(room);
  return {
    x:clamp(Math.round(origin.x+dx/zoom),0,limit.x),
    y:clamp(Math.round(origin.y+dy/zoom),0,limit.y)
  };
}

export function zoomFloorCamera(camera,zoom,width,height,room) {
  const centerX=width/2, centerY=height/2;
  return {zoom,
    x:clamp((camera.x+centerX)*zoom/camera.zoom-centerX,0,Math.max(0,room.width*zoom-width)),
    y:clamp((camera.y+centerY)*zoom/camera.zoom-centerY,0,Math.max(0,room.height*zoom-height))
  };
}

export function mountReceptionFloor(viewport, previous, {canStartMove,saveMove,onGestureEnd}) {
  const spacer=viewport.firstElementChild, surface=spacer.firstElementChild;
  const room={width:Number(surface.dataset.width),height:Number(surface.dataset.height)};
  const revision=Number(surface.dataset.revision), zoomLabel=viewport.parentElement.querySelector('output');
  const fit=()=>Math.min(1,viewport.clientWidth/room.width,viewport.clientHeight/room.height);
  const setTablePosition=(table,point)=>{
    table.style.left=point.x+'px';
    table.style.top=point.y+'px';
  };
  let zoom, fitted, gesture, blockClick=false;
  function showCamera(camera) {
    fitted=!!camera.fitted;
    zoom=camera.zoom;
    spacer.style.width=Math.ceil(room.width*zoom)+'px';
    spacer.style.height=Math.ceil(room.height*zoom)+'px';
    surface.style.transform=`scale(${zoom})`;
    surface.style.setProperty('--floor-zoom',zoom);
    viewport.scrollLeft=camera.x;
    viewport.scrollTop=camera.y;
    zoomLabel.value=Math.round(zoom*100)+'%';
  }
  const camera=()=>({zoom,x:viewport.scrollLeft,y:viewport.scrollTop,fitted});
  const fitCamera=()=>({zoom:fit(),x:0,y:0,fitted:true});
  surface.style.width=room.width+'px';
  surface.style.height=room.height+'px';
  surface.style.setProperty('--floor-table-width',tableWidth+'px');
  surface.style.setProperty('--floor-table-height',tableHeight+'px');
  for (const table of surface.children) {
    setTablePosition(table,{x:Number(table.dataset.floorX),y:Number(table.dataset.floorY)});
  }
  showCamera(previous && (previous.fitted || previous.zoom<fit()) ? fitCamera()
    : previous || {zoom:Math.max(fit(),Math.min(1,viewport.clientWidth/770)),x:0,y:0});

  viewport.addEventListener('pointerdown',event=>{
    if (!event.isPrimary || event.button!==0) return;
    blockClick=false;
    const table=event.target.closest('[data-floor-table]');
    const control=event.target.closest('a,button,[data-action]');
    const handle=control?.dataset.action==='reception-floor-move' ? control : null;
    if (table) {
      if (!table.hasAttribute('data-floor-draggable') || (control && !handle) || !canStartMove()) return;
    } else if (event.pointerType==='touch' || !surface.contains(event.target)
      || (viewport.scrollWidth<=viewport.clientWidth && viewport.scrollHeight<=viewport.clientHeight)) return;
    (handle || viewport).focus({preventScroll:true});
    const source=handle || table || viewport;
    source.setPointerCapture(event.pointerId);
    gesture={source,pointerId:event.pointerId,table,x:event.clientX,y:event.clientY,view:camera(),
      origin:table?{x:Number(table.dataset.floorX),y:Number(table.dataset.floorY)}:null};
    event.preventDefault();
  });
  const positionAt=(active,event)=>moveFloorPosition(active.origin,
    event.clientX-active.x+viewport.scrollLeft-active.view.x,
    event.clientY-active.y+viewport.scrollTop-active.view.y,zoom,room);
  viewport.addEventListener('pointermove',event=>{
    if (gesture?.pointerId!==event.pointerId) return;
    const dx=event.clientX-gesture.x, dy=event.clientY-gesture.y;
    if (!gesture.moved && Math.hypot(dx,dy)<4) return;
    gesture.moved=true;
    if (gesture.table) {
      gesture.table.classList.add('moving');
      setTablePosition(gesture.table,positionAt(gesture,event));
    } else {
      viewport.classList.add('panning');
      viewport.scrollLeft=gesture.view.x-dx;
      viewport.scrollTop=gesture.view.y-dy;
    }
  });
  async function finish(event) {
    if (gesture?.pointerId!==event.pointerId) return;
    const active=gesture;
    gesture=null;
    if (!viewport.isConnected) return;
    const {table,origin,moved}=active;
    try {
      viewport.classList.remove('panning');
      if (!table) return;
      table.classList.remove('moving');
      blockClick=!!moved;
      if (!moved) return;
      const point=event.type==='pointerup' ? positionAt(active,event) : origin;
      setTablePosition(table,point);
      if (point.x===origin.x && point.y===origin.y) return;
      await saveMove(table.dataset.floorTable,point,revision).catch(()=>{
        if (table.isConnected) setTablePosition(table,origin);
      });
    } finally {
      if (viewport.isConnected) onGestureEnd?.();
    }
  }
  for (const event of ['pointerup','pointercancel','lostpointercapture']) viewport.addEventListener(event,finish);
  viewport.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || !gesture) return;
    const {source,pointerId}=gesture;
    finish({type:'pointercancel',pointerId});
    if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId);
    event.preventDefault();
    event.stopPropagation();
  });
  viewport.addEventListener('click',event=>{
    if (!blockClick || !event.target.closest('[data-action="reception-floor-move"]') || event.detail===0) return;
    blockClick=false;
    event.preventDefault();
    event.stopPropagation();
  },true);

  return {camera,get interacting(){return !!gesture;},zoom(action) {
    if (gesture) return;
    if (action==='fit') showCamera(fitCamera());
    else {
      const next=clamp(action==='in'?zoom*1.25:zoom/1.25,fit(),maximumZoom);
      showCamera(zoomFloorCamera(camera(),next,viewport.clientWidth,viewport.clientHeight,room));
    }
  }};
}
