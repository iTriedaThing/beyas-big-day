// App wiring test with an in-memory DOM adapter and mock HTTP. Not a browser/layout test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {installMock} from './fixture.js';
import {menuEstimate} from '../docs/menu.js';
import {config} from '../docs/config.js';

test('feedback flows render and save through the app; Forecast survives polling and tab changes',async t=>{
  // Start before the fixture's December 1 venue tour so it appears in Today & upcoming.
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-27T12:00:00Z')});
  const names=['document','window','sessionStorage','fetch','WebSocket','FormData','setInterval','clearInterval','setTimeout','clearTimeout'];
  const previous=new Map(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  t.after(()=>{for(const [name,descriptor]of previous){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];}});
  const elements=new Map(),listeners=new Map(),windowListeners=new Map(),timeouts=new Map();
  class Element {
    constructor(id){this.id=id;this.textContent='';this.open=false;this.isConnected=true;this.disabled=false;this.value='';this.dataset={};this.style={setProperty(){},removeProperty(){}};this.classList={toggle(){},add(){},remove(){}};this.listeners=new Map();}
    set innerHTML(html){
      this.html=html;
      this.htmlWrites=(this.htmlWrites||0)+1;
      for(const match of html.matchAll(/(?:^|\s)id="([^"]+)"/g))elements.set(match[1],new Element(match[1]));
      this.regions=new Map(Array.from(html.matchAll(/<div id="([^"]+)"><\/div>/g),([,id])=>[id,elements.get(id)]));
      for(const [,id,options] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){
        elements.get(id).value=options.match(/<option value="([^"]*)" selected>/)?.[1]??options.match(/<option value="([^"]*)"/)?.[1]??'';
      }
    }
    get innerHTML(){
      return (this.html||'').replace(/(<div id="([^"]+)">)<\/div>/g,(_,tag,id)=>
        `${tag}${this.regions.get(id).innerHTML}</div>`);
    }
    replaceChildren(){this.innerHTML='';}
    querySelector(selector){return selector.startsWith('#') ? this.regions?.get(selector.slice(1))||null : new Element('button');}
    querySelectorAll(){return [];}
    showModal(){this.open=true;}
    close(){this.open=false;this.listeners.get('close')?.();}
    append(){}reset(){}scrollIntoView(){}focus(options){this.focusOptions=options;}select(){}
    setSelectionRange(...args){this.selection=args;}
    addEventListener(name,handler){this.listeners.set(name,handler);}
  }
  const el=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id);};
  const storage=new Map(), rootClasses=new Set(), scrollRestores=[];
  Object.assign(globalThis,{
    document:{hidden:false,body:{style:el('body').style,classList:{toggle(){}}},documentElement:{classList:{add:name=>rootClasses.add(name),remove:name=>rootClasses.delete(name)}},querySelector:s=>s.startsWith('#')&&s!=='#reception-floor-viewport'?el(s.slice(1)):null,querySelectorAll:()=>[],addEventListener:(name,handler)=>listeners.set(name,handler)},
    window:{location:new URL('http://localhost/'),history:{replaceState(){}},confirm:()=>true,scrollY:420,scrollTo:options=>scrollRestores.push(options),addEventListener:(name,handler)=>windowListeners.set(name,handler)},
    sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    FormData:class extends Map{constructor(form){super(Object.entries(form.values||{}));}},
    setInterval:()=>1,clearInterval(){},
    setTimeout(fn,ms){
      if(ms===150) queueMicrotask(()=>{if(timeouts.has(fn))fn();});
      timeouts.set(fn,ms);return fn;
    },clearTimeout(fn){timeouts.delete(fn);},
    fetch:async()=>{throw new Error('Unexpected real network request in app fixture');}
  });
  installMock(menuEstimate,{legacyColors:true});const mockFetch=globalThis.fetch;
  const sockets=[], snapshots=[];
  globalThis.WebSocket=class extends globalThis.WebSocket {
    constructor(...args) { super(...args); sockets.push(this); }
  };
  let historyDelay, snapshotDelay, secondWedding, archiveEntries, sharedSnapshot, archivePreviewDelay, guestSaveOffline, rejectSeat;
  let partnerVersion=0;
  const archiveRequests=[], grantRequests=[], membershipRequests=[], guestRequests=[], planningRequests=[], seatingRequests=[], layoutRequests=[], resizeRequests=[];
  let managesAsOwner=false, memberActive=true, moodboardGrant='view', rejectGrant=false;
  const management=()=>({owner:managesAsOwner,members:[{user_id:'third-member',display_name:'Third member',
    is_active:memberActive,grants:memberActive?{moodboard:moodboardGrant}:{}}]});
  globalThis.fetch=async(url,options)=>{
    if (String(url).endsWith('_snapshot')) snapshots.push(JSON.parse(options.body).w);
    if (String(url).endsWith('/rpc/change_reception_layout')) layoutRequests.push(JSON.parse(options.body));
    if (String(url).endsWith('/rpc/resize_reception_room')) resizeRequests.push(JSON.parse(options.body));
    if (String(url).endsWith('/rpc/change_seating')) {
      seatingRequests.push(JSON.parse(options.body));
      if (rejectSeat) return Response.json({message:'The seating plan changed. Refresh and reopen it before saving.'},{status:400});
    }
    if (sharedSnapshot && String(url).endsWith('/rpc/feature_management')) {
      return Response.json(management());
    }
    if (sharedSnapshot && String(url).endsWith('/rpc/update_feature_grant')) {
      const change=JSON.parse(options.body);
      grantRequests.push(change);
      if (rejectGrant) return Response.json({message:'Feature grant unavailable'},{status:403});
      moodboardGrant=change.level;
      return Response.json(null);
    }
    if (sharedSnapshot && String(url).endsWith('/rpc/set_wedding_member_active')) {
      const change=JSON.parse(options.body);
      membershipRequests.push(change);
      memberActive=change.active;
      return Response.json(management());
    }
    if (sharedSnapshot && String(url).endsWith('/rpc/save_guest_record')) {
      const body=JSON.parse(options.body);
      guestRequests.push(body);
      if (guestSaveOffline) throw new TypeError('The guest save response was lost');
      sharedSnapshot.guests=sharedSnapshot.guests.map(guest=>guest.id===body.record_id
        ? {...guest,...body.changes,version:guest.version+1} : guest);
      return Response.json(null);
    }
    if (sharedSnapshot && String(url).endsWith('/rpc/save_planning_record')) {
      planningRequests.push(JSON.parse(options.body));
      return Response.json(null);
    }
    if (sharedSnapshot && String(url).endsWith('/rpc/shared_planner_snapshot')) {
      assert.equal(JSON.parse(options.body).w, secondWedding.id);
      return Response.json(sharedSnapshot);
    }
    if (archivePreviewDelay && String(url).endsWith('/rpc/manage_archive')) {
      assert.equal(JSON.parse(options.body).action,'preview');
      await archivePreviewDelay;
      return Response.json({guests:[{id:'private-guest',label:'Private preview label'}]});
    }
    if (archiveEntries && String(url).endsWith('/rpc/manage_archive')) {
      const body=JSON.parse(options.body);
      archiveRequests.push(body);
      if (body.action==='preview') return Response.json({tasks:[{id:'task',label:'Book <music>'}]});
      archiveEntries=archiveEntries.filter(entry=>entry.token!==body.entry_token);
      return Response.json(null);
    }
    const response=await mockFetch(String(url).replace(config.supabaseUrl,'https://fixture.supabase.co'),options);
    if (archiveEntries && String(url).endsWith('/rpc/budget_snapshot')) {
      return Response.json({...await response.json(),archive_ready:true,archive_entries:archiveEntries});
    }
    if(secondWedding && String(url).endsWith('/rpc/planner_access')){
      const access=await response.json();
      access.weddings.push(secondWedding);
      if(sharedSnapshot) {
        access.feature_permissions_ready=true;
        access.available_feature_permissions={guests:['view'],moodboard:['view','edit','delete','manage']};
      }
      return Response.json(access);
    }
    if(secondWedding && String(url).endsWith('/rpc/budget_snapshot') && JSON.parse(options.body).w===secondWedding.id){
      const snapshot=await response.json();
      snapshot.wedding={...snapshot.wedding,...secondWedding};
      for(const key of Object.keys(snapshot))if(Array.isArray(snapshot[key]))snapshot[key]=[];
      snapshot.invitations=[{id:'second-household',household_name:'Second household'}];
      snapshot.guests=[{id:'second-guest',invitation_id:'second-household',name:'Second-only guest'}];
      return Response.json(snapshot);
    }
    if(historyDelay&&String(url).includes('/record_history?'))await historyDelay;
    if(snapshotDelay&&String(url).includes('/rpc/budget_snapshot'))await snapshotDelay;
    if(partnerVersion && String(url).endsWith('/rpc/budget_snapshot')) {
      const snapshot=await response.json();
      snapshot.wedding.name='Updated wedding '+partnerVersion;
      return Response.json(snapshot);
    }
    return response;
  };
  const settle=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
  await import('../docs/app.js');await settle();
  assert.match(el('main').innerHTML,/Sign in/);
  el('login').values={email:'example@example.invalid',password:'mock-only'};
  await el('login').onsubmit({preventDefault(){},currentTarget:el('login')});await settle();
  let focusedAction;
  const click=async(action,id='',value)=>{const target={dataset:{action,id,value},disabled:false,isConnected:true,focus(){focusedAction=action;}};await listeners.get('click')({preventDefault(){},target:{closest:()=>target}});await settle();};
  const checkFilter=(guestFilterGroup,value)=>listeners.get('change')({target:{checked:true,value,dataset:{guestFilterGroup}}});
  const clearFilters=async view=>listeners.get('click')({target:el(view+'-clear-guest-filters')});
  const submit=async (values,expectedError=/^$/)=>{el('edit-form').values=values;await el('edit-form').onsubmit({preventDefault(){},currentTarget:el('edit-form')});await settle();assert.match(el('form-error').textContent,expectedError);};
  await t.test('identical owner reads keep the planner and editor mounted, but a new wedding day redraws',async()=>{
    const writes=el('main').htmlWrites, accountWrites=el('account').htmlWrites;
    await click('expense-new');
    const field=el('f-title');
    field.value='Unsaved draft';
    await click('refresh');
    assert.equal(el('main').htmlWrites,writes);
    assert.equal(el('account').htmlWrites,accountWrites);
    assert.equal(el('f-title'),field);
    assert.equal(field.value,'Unsaved draft');
    assert.equal(el('editor').open,true);
    el('cancel').onclick();
    scrollRestores.length=0;
    const now=Date.now();
    t.mock.timers.setTime(now+86400000);
    await click('refresh');
    assert.equal(el('main').htmlWrites,writes+1);
    t.mock.timers.setTime(now);
    await click('refresh');
  });
  await click('task-new');
  assert.equal(el('editor').open,true);
  assert.equal(rootClasses.has('editor-open'),true);
  el('cancel').onclick();
  assert.equal(rootClasses.has('editor-open'),false);
  assert.deepEqual(scrollRestores,[{top:420,behavior:'instant'}]);
  assert.equal(focusedAction,'task-new');
  assert.match(el('main').innerHTML,/class="intro-note"[\s\S]*class="intro-countdown"/);
  assert.match(el('main').innerHTML,/class="forecast-link"/);
  const chart=el('comparison');
  await click('refresh');
  assert.equal(el('comparison'),chart);
  // Check that a partner change also preserves the selected chart.
  partnerVersion++;
  listeners.get('change')({target:{id:'comparison',value:'forecast'}});
  const polls=()=>[...timeouts].filter(([,ms])=>ms===20000 || ms===120000);
  function poll() {
    const scheduled=polls();
    assert.equal(scheduled.length,1,'one active wedding poll');
    scheduled[0][0]();
  }
  await t.test('owner reconnect catches up and returning to a visible tab groups simultaneous refreshes',async()=>{
    assert.deepEqual(polls().map(([,ms])=>ms),[120000]);
    const before=snapshots.length;
    sockets.at(-1).close();
    assert.deepEqual(polls().map(([,ms])=>ms),[20000]);
    const [reconnect]=[...timeouts].find(([,ms])=>ms===5000);
    timeouts.delete(reconnect);
    reconnect();
    await settle();
    assert.equal(snapshots.length,before+1);
    assert.deepEqual(polls().map(([,ms])=>ms),[120000]);
    document.hidden=true;
    listeners.get('visibilitychange')();
    assert.equal(polls().length,0);
    sockets.at(-1).onmessage({data:JSON.stringify({event:'postgres_changes'})});
    await settle();
    assert.equal(snapshots.length,before+1);
    document.hidden=false;
    listeners.get('visibilitychange')();
    windowListeners.get('focus')();
    windowListeners.get('online')();
    await settle();
    assert.equal(snapshots.length,before+2);
  });
  poll();await settle();
  assert.match(el('main').innerHTML,/<option value="forecast" selected>/);
  await click('tab-seating');assert.match(el('main').innerHTML,/<h2>Our Seating Chart<\/h2>/);
  assert.match(el('main').innerHTML,/data-action="tab-seating"[^>]*aria-pressed="true"/);
  await t.test('move a reception table through the position editor and recover a stale draft',async()=>{
    await click('reception-floor-view','floor');
    assert.match(el('main').innerHTML,/data-floor-table="head" data-floor-x="28" data-floor-y="28"/);
    await click('reception-floor-move','head');
    assert.match(el('fields').innerHTML,/From the left/);
    await submit({x:'230',y:'64'});
    assert.match(el('main').innerHTML,/data-floor-table="head" data-floor-x="230" data-floor-y="64"/);
    const {request_id,...request}=layoutRequests[0];
    assert.match(request_id,/^[\da-f-]{36}$/);
    assert.deepEqual(request,{w:'10000000-0000-0000-0000-000000000001',expected:0,unit_id:'head',x:230,y:64});
    assert.equal(seatingRequests.length,0);
    await click('reception-floor-move','head');
    await mockFetch('https://fixture.supabase.co/rest/v1/rpc/change_reception_layout',{method:'POST',
      body:JSON.stringify({...request,expected:1,request_id:crypto.randomUUID(),x:490,y:70})});
    await click('refresh');
    await submit({x:'243',y:'64'},/floor plan changed.*Refresh/);
    assert.equal(layoutRequests.length,1);
    assert.match(el('main').innerHTML,/data-floor-table="head" data-floor-x="490" data-floor-y="70"/);
    el('editor').close();
    await click('reception-floor-view','grid');
    assert.match(el('main').innerHTML,/class="reception-tables-grid"/);
    await click('reception-floor-view','floor');
    assert.match(el('main').innerHTML,/data-floor-table="head" data-floor-x="490" data-floor-y="70"/);
    await click('reception-floor-view','grid');
  });
  await t.test('resize the shared floor plan and move tables without changing its saved size',async()=>{
    await click('reception-floor-view','floor');
    await click('reception-floor-resize','wider');
    await click('reception-floor-resize','deeper');
    assert.match(el('main').innerHTML,/data-width="2016" data-height="1524"/);
    assert.match(el('main').innerHTML,/data-floor-table="head" data-floor-x="490" data-floor-y="70"/);
    await click('reception-floor-move','head');
    await submit({x:'1759',y:'1183'});
    await click('reception-floor-resize','narrower');
    await click('reception-floor-resize','shallower');
    assert.match(el('main').innerHTML,/data-width="2015" data-height="1523"/);
    await click('reception-floor-resize','narrower');
    assert.deepEqual(resizeRequests.map(({size_change,expected})=>[size_change,expected]),[
      ['wider',2],['deeper',3],['narrower',5],['shallower',6]
    ]);
    assert.equal(seatingRequests.length,0);
    await click('reception-floor-move','head');
    await submit({x:'490',y:'70'});
    await click('reception-floor-view','grid');
    await click('reception-floor-view','floor');
    await click('refresh');
    assert.match(el('main').innerHTML,/data-width="2015" data-height="1523"/);
    await click('reception-floor-view','grid');
  });
  const searchField=el('f-seating-search');
  listeners.get('input')({target:{id:searchField.id,value:'sAm'}});
  assert.match(el('unassigned-guest-results').innerHTML,/Sam Rivera/);
  assert.doesNotMatch(el('unassigned-guest-results').innerHTML,/Alex Rivera/);
  assert.equal(el('f-seating-search'),searchField);
  await t.test('a guest drag keeps its source until release and then shows the latest partner edit',async()=>{
    const source=el('reception-guest-sam');
    source.dataset.id='sam';
    listeners.get('dragstart')({target:{closest:()=>source},dataTransfer:{setData(){}}});
    const writes=el('main').htmlWrites;
    for (let i=0;i<2;i++) {
      partnerVersion++;
      await click('refresh');
      assert.equal(el('main').htmlWrites,writes);
      assert.equal(el('reception-guest-sam'),source);
    }
    source.listeners.get('dragend')();
    assert.equal(el('main').htmlWrites,writes+1);
    assert.ok(el('main').innerHTML.includes('Updated wedding '+partnerVersion));
    assert.equal(seatingRequests.length,0);
  });
  await t.test('exact-chair save preserves search and other event placements',async()=>{
    await click('reception-guest','sam');
    await click('reception-chair','head','1');
    assert.match(el('reception-status').textContent,/occupied/);
    assert.equal(seatingRequests.length,0);
    rejectSeat=true;
    await click('reception-guest','sam');
    await click('reception-chair','head','2');
    assert.match(el('reception-status').textContent,/Could not assign.*plan changed.*Refresh/);
    assert.match(el('main').innerHTML,/id="reception-guest-sam"/);
    await click('refresh');
    assert.match(el('main').innerHTML,/id="reception-guest-sam"/);
    rejectSeat=false;
    await click('reception-guest','sam');
    await click('reception-chair','head','2');
    assert.match(el('reception-status').textContent,/Sam Rivera assigned to Head table, chair 2/);
    assert.match(el('main').innerHTML,/No unassigned guests match your search/);
    assert.match(el('main').innerHTML,/id="f-seating-search"[^>]*value="sAm"/);
    for (const {plan,expected,command,request_id} of seatingRequests) {
      assert.equal(plan,'reception');
      assert.equal(expected,0);
      assert.match(request_id,/^[\da-f-]{36}$/);
      assert.deepEqual(command,{action:'assign',household_id:'rivera',guest_id:'sam',split:true,unit_id:'head',seat:2,number_guest_id:'sam'});
    }
    assert.notEqual(seatingRequests[0].request_id,seatingRequests[1].request_id);
  });
  checkFilter('tag','Family');
  assert.equal(el('seating-clear-guest-filters').hidden,false);
  assert.match(el('unassigned-guest-results').innerHTML,/No unassigned guests match your filters/);
  await click('seating-event','ceremony');
  assert.match(el('main').innerHTML,/id="f-seating-search"[^>]*value="sAm"/);
  assert.match(el('main').innerHTML,/value="Family" checked/);
  await click('tab-guests');
  assert.match(el('main').innerHTML,/id="guests-clear-guest-filters" hidden/);
  checkFilter('rsvp','no');
  const results=el('guest-results');
  await click('refresh');
  assert.equal(el('guest-results'),results);
  partnerVersion++;
  assert.match(el('guest-results').innerHTML,/Jules Chen/);
  assert.doesNotMatch(el('guest-results').innerHTML,/Morgan Chen/);
  poll();await settle();
  assert.match(el('main').innerHTML,/value="no" checked/);
  await clearFilters('guests');
  assert.equal(el('guests-clear-guest-filters').hidden,true);
  assert.match(el('guest-results').innerHTML,/Morgan Chen/);
  await t.test('Clear Selection resets the reception table and preserves search and view',async(t)=>{
    const select=(id,value)=>{
      const element=el(id);
      element.value=value;
      listeners.get('change')({target:element});
    };
    t.after(()=>{
      select('f-guest-table','');
      select('f-guest-view','active');
      listeners.get('input')({target:{id:'f-guest-search',value:''}});
    });
    listeners.get('input')({target:{id:'f-guest-search',value:'Chen'}});
    select('f-guest-view','all');
    select('f-guest-table','head');
    assert.equal(el('guests-clear-guest-filters').hidden,false);
    assert.match(el('guest-results').innerHTML,/Morgan Chen/);
    assert.doesNotMatch(el('guest-results').innerHTML,/Jules Chen/);
    await click('refresh');
    assert.equal(el('guests-clear-guest-filters').hidden,false);
    await clearFilters('guests');
    assert.equal(el('f-guest-table').value,'');
    assert.equal(el('guests-clear-guest-filters').hidden,true);
    assert.match(el('guest-results').innerHTML,/Morgan Chen[\s\S]*Jules Chen/);
    assert.doesNotMatch(el('guest-results').innerHTML,/Alex Rivera/);

    select('f-guest-table','head');
    checkFilter('rsvp','no');
    assert.match(el('guest-results').innerHTML,/No matches just yet/);
    await clearFilters('guests');
    partnerVersion=0;
    await click('refresh');
    assert.match(el('main').innerHTML,/id="f-guest-search"[^>]*value="Chen"/);
    assert.match(el('main').innerHTML,/id="f-guest-view"[^>]*>[\s\S]*?<option value="all" selected>/);
    assert.match(el('main').innerHTML,/id="f-guest-table"[^>]*><option value="" selected>All tables/);
  });
  await click('tab-seating');
  assert.match(el('main').innerHTML,/value="Family" checked/);
  await clearFilters('seating');
  assert.equal(el('seating-clear-guest-filters').hidden,true);
  assert.match(el('unassigned-guest-results').innerHTML,/Sam Rivera/);
  assert.doesNotMatch(el('unassigned-guest-results').innerHTML,/Alex Rivera/);
  listeners.get('input')({target:{id:searchField.id,value:''}});
  assert.match(el('unassigned-guest-results').innerHTML,/Alex Rivera/);
  await click('tab-planning');assert.match(el('main').innerHTML,/<h2>Our Checklist/);
  await click('tab-vendors');assert.match(el('main').innerHTML,/<a href="https:\/\/example.invalid\//);
  assert.ok(el('main').innerHTML.includes('<p class="preline">Seasonal menu.\nIncludes service.\n\nAsk about &lt;rain&gt; &amp; wind.</p>'));
  await click('vendor-note','vendor');
  assert.doesNotMatch(el('fields').innerHTML,/Contact person|Website/);
  await submit({note:' \n '},/Enter a note/);
  await submit({note:'Tour with Sam\n\nAsk about <candles> & power.'});
  assert.ok(el('main').innerHTML.includes('Ask about &lt;rain&gt; &amp; wind.\n\nTour with Sam\n\nAsk about &lt;candles&gt; &amp; power.'));
  await click('compare-vendor','vendor');
  await click('compare-create','Caterers');
  await submit({name:'Catering shortlist'});
  assert.match(el('main').innerHTML,/Dietary accommodations/);
  assert.match(el('main').innerHTML,/No package selected/);
  await click('compare-home');
  const listId=el('main').innerHTML.match(/data-action="compare-list" data-id="([^"]+)"/)[1];
  await click('compare-close');
  await click('expense-open','catering');
  assert.ok(el('main').innerHTML.includes('<p class="preline">Three courses\n\nService &amp; setup</p>'));
  assert.ok(el('main').innerHTML.includes('<p class="preline">Unused reference offer\nAsk about &lt;dessert&gt;.</p>'));
  await click('compare-quote','q2');
  await click('compare-list',listId);
  assert.match(el('main').innerHTML,/Garden dinner/);
  assert.match(el('main').innerHTML,/View agreement/);
  assert.doesNotMatch(el('main').innerHTML,/data-action="quote-edit"/);
  assert.match(el('main').innerHTML,/data-action="compare-add"[^]*data-action="compare-criterion"[^]*data-action="compare-delete"/);
  const [[,criterion,vendorColumn],[,,packageColumn]]=[...el('main').innerHTML.matchAll(/data-action="compare-answer" data-id="([^"]+)" data-value="([^"]+)"/g)];
  await click('compare-answer',criterion,vendorColumn);
  await submit({offer:'included',fit:'auto',notes:'Service included\n\nAsk about <chairs> & tables.'});
  await click('compare-answer',criterion,packageColumn);
  assert.ok(el('fields').innerHTML.includes('<p class="preline">Vendor answer: Included Service included\n\nAsk about &lt;chairs&gt; &amp; tables.</p>'));
  el('editor').close();
  await click('compare-delete',listId);
  assert.match(el('fields').innerHTML,/Type DELETE to confirm/);
  await submit({confirm:'delete'},/Type DELETE to confirm/);
  assert.match(el('main').innerHTML,/Catering shortlist/);
  el('editor').close();
  await click('compare-delete',listId);
  await submit({confirm:'DELETE'});
  assert.match(el('main').innerHTML,/Start a checklist/);
  assert.doesNotMatch(el('main').innerHTML,/Catering shortlist/);
  await click('compare-close');
  await click('tab-budget');assert.match(el('main').innerHTML,/<option value="forecast" selected>/);
  await click('settings');assert.match(el('fields').innerHTML,/<select id="f-time_zone"/);el('editor').close();
  await click('expense-edit','catering');assert.match(el('fields').innerHTML,/Budgeted amount/);el('editor').close();
  await click('payment-edit','p1');assert.match(el('fields').innerHTML,/value="900.00"/);
  await submit({expense_id:'catering',kind:'payment',amount:'1000',paid_on:'2026-11-14',payer_id:'00000000-0000-0000-0000-000000000002',installment_id:'deposit',notes:'Corrected deposit'});
  assert.match(el('main').innerHTML,/\$1,000.00/);assert.match(el('main').innerHTML,/\$2,600.00/);
  await click('payment-history','p1');assert.match(el('fields').innerHTML,/\$900.00[\s\S]*\$1,000.00/);el('editor').close();
  await click('unbook','catering');await submit({reason:'Considering another vendor'});
  assert.match(el('main').innerHTML,/\$4,000.00/);assert.match(el('main').innerHTML,/Planning/);assert.match(el('main').innerHTML,/Schedule paused while unbooked/);
  await click('payment-edit','p1');
  const selectedInstallment=el('f-installment_id').value;
  assert.equal(selectedInstallment,'deposit','a note edit must keep the payment linked to its paused schedule');
  await submit({expense_id:'catering',kind:'payment',amount:'1000',paid_on:'2026-11-14',payer_id:'00000000-0000-0000-0000-000000000002',installment_id:selectedInstallment,notes:'Deposit confirmed'});
  assert.match(el('main').innerHTML,/Schedule paused while unbooked/);
  await click('tab-guests');await click('guests-import');
  assert.match(el('fields').innerHTML,/guest-list-template.csv/);
  const guestFile=el('f-guest-file');
  guestFile.files=[new File(['household,guest_name,rsvp\nFirst,Person,maybe'],'guests.csv')];
  await guestFile.onchange();
  assert.match(el('import-preview').textContent,/Line 2 · rsvp/);
  assert.equal(el('save').disabled,true);
  const cancelEvent=new Event('cancel',{cancelable:true});
  el('editor').listeners.get('cancel')(cancelEvent);
  assert.equal(cancelEvent.defaultPrevented,false,'Escape can dismiss an invalid CSV preview');
  guestFile.files=[new File(['household,guest_name,rsvp\nFirst,<Person>,pending'],'guests.csv')];
  await guestFile.onchange();
  assert.match(el('import-preview').innerHTML,/&lt;Person&gt;/);
  assert.equal(el('save').disabled,false);
  await submit({});assert.match(el('main').innerHTML,/&lt;Person&gt;/);
  await click('household-new');
  await submit({household_name:'Sample household',guest_names:'Taylor',unnamed_count:'0',invited_by:'00000000-0000-0000-0000-000000000002',contact_email:'',phone:'',mailing_address:'',notes:'',save_the_date_sent_on:'',invitation_sent_on:''});
  assert.match(el('main').innerHTML,/From Ben/);
  await click('tab-schedule');assert.match(el('main').innerHTML,/Garden venue tour/);
  await click('event-new');await submit({title:'Cake tasting',kind:'Tasting',event_date:'2027-01-05',start_time:'14:30',location:'Sample bakery',vendor_id:'vendor',notes:'Bring questions'});
  assert.match(el('main').innerHTML,/Cake tasting/);assert.match(el('main').innerHTML,/14:30/);
  const tour={title:'Walk through <Atrium>',kind:'Tour',event_date:'2099-05-01',start_time:'11:45',location:'North & South entrance',vendor_id:'vendor',notes:''};
  await click('event-new');await submit(tour);
  const scheduledId=el('main').innerHTML.match(/Walk through &lt;Atrium&gt;[\s\S]*?data-action="event-edit" data-id="([^"]+)"/)[1];
  await click('tab-vendors');
  assert.match(el('main').innerHTML,/overall rating[\s\S]*?Scheduled tours[\s\S]*?Walk through &lt;Atrium&gt;[\s\S]*?2099-05-01[\s\S]*?11:45 · North &amp; South entrance[\s\S]*?menu dishes/);
  assert.doesNotMatch(el('main').innerHTML,/Cake tasting/);
  await click('tab-schedule');await click('event-edit',scheduledId);await submit({...tour,vendor_id:''});
  await click('tab-vendors');assert.doesNotMatch(el('main').innerHTML,/Atrium/);
  await click('tab-moodboard');await click('moodboard-edit');
  const fixtureAPI='https://fixture.supabase.co/rest/v1';
  const [wedding]=await (await mockFetch(fixtureAPI+'/weddings?select=id,version')).json();
  const partnerBoard='https://www.pinterest.com/example/partner-board/';
  await mockFetch(`${fixtureAPI}/weddings?id=eq.${wedding.id}&version=eq.${wedding.version}`,{
    method:'PATCH',body:JSON.stringify({pinterest_board_url:partnerBoard})
  });
  poll();await settle();
  await submit({url:'https://www.pinterest.com/example/wedding/'},/Someone changed this record/);
  assert.ok(el('main').innerHTML.includes(partnerBoard));
  el('editor').close();await click('moodboard-edit');await submit({url:'https://www.pinterest.com/example/wedding/'});
  assert.match(el('main').innerHTML,/<iframe class="moodboard-frame"/);
  const ownerPreview=el('main').querySelector('#moodboard-preview');
  const ownerPreviewWrites=ownerPreview.htmlWrites;
  poll();await settle();
  windowListeners.get('focus')();await settle();
  assert.equal(el('main').querySelector('#moodboard-preview'),ownerPreview);
  assert.equal(ownerPreview.htmlWrites,ownerPreviewWrites,'owner sync leaves the preview DOM untouched');
  await click('tab-itinerary');assert.match(el('main').innerHTML,/<h2>Our Day-of/);assert.match(el('main').innerHTML,/Ben gets ready/);assert.match(el('main').innerHTML,/Maya gets ready/);
  await click('itinerary-new');await submit({title:'Shared first look',custom:'on',custom_name:'Wedding party',start_hour:'10',start_minute:'30',start_period:'AM',end_hour:'11',end_minute:'00',end_period:'AM',location:'Courtyard',vendor_id:'',notes:'Bring flowers'});
  listeners.get('change')({target:{id:'f-itinerary-track',value:'Wedding party'}});
  assert.match(el('main').innerHTML,/Shared first look/);assert.ok(!el('main').innerHTML.includes('Maya gets ready'));
  const itineraryId=el('main').innerHTML.match(/data-action="itinerary-edit" data-id="([^"]+)"/)[1];
  await click('itinerary-edit',itineraryId);await submit({title:'Updated first look',custom:'on',custom_name:'Wedding party',start_hour:'10',start_minute:'15',start_period:'AM',end_hour:'11',end_minute:'00',end_period:'AM',location:'Courtyard',vendor_id:'',notes:'Bring flowers'});
  assert.match(el('main').innerHTML,/Updated first look/);
  await click('itinerary-delete',itineraryId);await submit({confirm:'DELETE'});assert.ok(!el('main').innerHTML.includes('Updated first look'));assert.match(el('main').innerHTML,/Maya gets ready/);
  await click('tab-menu');assert.match(el('main').innerHTML,/<h2>Our Menu/);assert.match(el('main').innerHTML,/Garden vegetable tart/);
  const menuSearch = el('f-menu-search');
  menuSearch.value = 'vegetable';
  listeners.get('input')({target:menuSearch});
  assert.equal(el('f-menu-search'),menuSearch,'typing keeps the active search control in place');
  assert.match(el('menu-dish-results').innerHTML,/Garden vegetable tart/);
  menuSearch.value = 'no such dish';
  listeners.get('input')({target:menuSearch});
  assert.doesNotMatch(el('menu-dish-results').innerHTML,/Garden vegetable tart/);
  menuSearch.value = '';
  listeners.get('input')({target:menuSearch});
  await t.test('a partner edit restores menu search focus and backward selection without scrolling',async()=>{
    const field=el('f-menu-search');
    document.activeElement=Object.assign(field,{closest:()=>null,selectionStart:1,selectionEnd:3,selectionDirection:'backward'});
    partnerVersion++;
    await click('refresh');
    document.activeElement=null;
    assert.notEqual(el('f-menu-search'),field);
    assert.deepEqual(el('f-menu-search').focusOptions,{preventScroll:true});
    assert.deepEqual(el('f-menu-search').selection,[1,3,'backward']);
    partnerVersion=0;
    await click('refresh');
  });
  await click('menu-course-new');await submit({name:'Desserts',sort_order:'3'});
  const dessertId=el('main').innerHTML.match(/<h3>Desserts<\/h3>[\s\S]*?data-action="menu-course-edit" data-id="([^"]+)"/)[1];
  await click('menu-dish-new');await submit({name:'Lemon cakes',course_id:dessertId,vendor_id:'vendor',pricing_basis:'per_quantity',price:'3.25',quantity:'90',unit:'cake',selected:'on',rating:'5',notes:'Lemon zest'});
  assert.match(el('main').innerHTML,/Lemon cakes/);assert.match(el('main').innerHTML,/90 cake planned/);
  await click('menu-meal','sam');el('f-course_id').value='main';el('f-course_id').onchange();
  await submit({course_id:'main',option_id:'fish'});assert.match(el('main').innerHTML,/1 confirmed choices · ★★★★/);
  await click('menu-meal','morgan-guest');el('f-course_id').value='main';el('f-course_id').onchange();
  await submit({course_id:'main',option_id:'tart'});assert.match(el('main').innerHTML,/\$372.50/);
  await click('menu-service-style','buffet');
  assert.match(el('fields').innerHTML,/Sections that ask guests to choose will keep asking/);
  assert.match(el('fields').innerHTML,/per-choice dish pricing/);
  assert.match(el('main').innerHTML,/data-id="plated" aria-pressed="true"/);
  await submit({});
  assert.match(el('main').innerHTML,/data-id="buffet" aria-pressed="true"/);
  assert.match(el('main').innerHTML,/Buffet caterer report/);
  assert.match(el('main').innerHTML,/\$372.50/);
  await click('menu-course-new');
  assert.match(el('dialog-title').textContent,/Add a section/);
  assert.match(el('fields').innerHTML,/name="choices_offered" value="on"\s*>/);
  el('editor').close();
  await click('menu-course-edit','main');
  assert.match(el('fields').innerHTML,/name="choices_offered" value="on" checked/);
  el('editor').close();
  await click('menu-service-style','plated');await submit({});
  assert.match(el('main').innerHTML,/data-id="plated" aria-pressed="true"/);
  await click('menu-link');await submit({expense_id:'catering'});
  await click('tab-budget');assert.match(el('main').innerHTML,/\$372.50/);assert.match(el('main').innerHTML,/\$1,000.00/);
  await click('menu-vendor-open','vendor');assert.match(el('main').innerHTML,/value="vendor" selected/);assert.match(el('main').innerHTML,/Lemon cakes/);
  const cakeId=el('main').innerHTML.match(/<h4>Lemon cakes<\/h4>[\s\S]*?data-action="menu-toggle" data-id="([^"]+)"/)[1];
  await click('menu-dish-delete',cakeId);await submit({confirm:'DELETE'});assert.ok(!el('main').innerHTML.includes('Lemon cakes'));assert.match(el('main').innerHTML,/\$80.00/);
  await click('tab-guests');
  const privateQuery='example search from first session';
  listeners.get('input')({target:{id:'f-guest-search',value:privateQuery,selectionStart:privateQuery.length}});
  await click('tab-budget');await click('payment-edit','p1');el('editor').close();
  assert.match(el('fields').innerHTML,/Deposit confirmed/);
  let releaseHistory, releaseSnapshot;
  historyDelay=new Promise(resolve=>{releaseHistory=resolve;});
  snapshotDelay=new Promise(resolve=>{releaseSnapshot=resolve;});
  const historyClick=click('payment-history','p1');
  poll();
  await settle();
  await click('logout');
  assert.equal(el('fields').innerHTML,'');
  assert.equal(el('edit-form').onsubmit,null);
  snapshotDelay=null;
  el('login').values={email:'another@example.invalid',password:'mock-only'};
  await el('login').onsubmit({preventDefault(){},currentTarget:el('login')});await settle();
  assert.match(el('main').innerHTML,/Budget vs. paid/,'sign-in can finish while the prior session is still refreshing');
  releaseHistory();releaseSnapshot();await historyClick;
  assert.equal(el('editor').open,false,'history from the prior session must not open in this one');
  await click('tab-guests');assert.ok(!el('main').innerHTML.includes(privateQuery));
  await click('tab-budget');await click('expense-delete','catering');assert.match(el('fields').innerHTML,/quotes, installments, and payments/);
  await submit({confirm:'DELETE'});assert.ok(!el('main').innerHTML.includes('Deposit confirmed'));
  await click('wedding-access');
  assert.match(el('main').innerHTML,/Your Big Days/);
  assert.doesNotMatch(el('main').innerHTML,/Garden Table Catering/);
  const issue=el('issue-planner-invite');
  issue.values={target:'new',recipient:'founder@example.invalid'};
  for(const name of ['focus','online']){
    windowListeners.get(name)();
    await settle();
    assert.equal(el('issue-planner-invite'),issue,`Invitation draft survives ${name}`);
    assert.match(el('main').innerHTML,/Your Big Days/);
  }
  await issue.onsubmit({preventDefault(){},currentTarget:issue});
  assert.match(el('main').innerHTML,/Share this invitation/);
  const link=el('main').innerHTML.match(/data-action="revoke-planner-invite" data-id="([^"]+)"/)[1];
  await click('revoke-planner-invite',link);
  assert.doesNotMatch(el('main').innerHTML,/founder@example.invalid/);
  await click('open-wedding','10000000-0000-0000-0000-000000000001');
  assert.match(el('main').innerHTML,/Budget vs. paid/);
  assert.doesNotMatch(el('main').innerHTML,/id="aisle-panel"/,'existing weddings opt in');
  await click('aisle-toggle');
  assert.match(el('main').innerHTML,/Set wedding details/);
  await click('aisle-settings');
  assert.match(el('fields').innerHTML,/Wedding budget \(optional\)/);
  await submit({name:'Beya’s big day',currency:'USD',cap:'10000',wedding_date:'2027-06-19',time_zone:'America/New_York',planning_headcount:'90'});
  assert.match(el('main').innerHTML,/Follow up with a vendor/);
  assert.match(el('main').innerHTML,/guests are in your planner/,'the earlier CSV import counts in Aisle');
  await click('aisle-pause');
  assert.match(el('main').innerHTML,/Setup is paused/);
  await click('wedding-access');
  await click('open-wedding','10000000-0000-0000-0000-000000000001');
  assert.doesNotMatch(el('main').innerHTML,/id="aisle-panel"/);
  await click('aisle-toggle');
  assert.match(el('main').innerHTML,/Resume setup/);
  await click('aisle-resume');
  await click('aisle-vendor');
  await submit({name:'Sample florist',next_step:'Ask for a quote',vendor_kind:'vendor',rating:''});
  assert.match(el('main').innerHTML,/You’ve saved a vendor and a next step/);
  await click('aisle-finish');
  assert.match(el('main').innerHTML,/What to do next/);
  await click('tab-vendors');
  assert.match(el('main').innerHTML,/Ask for a quote/);
  let exported;
  globalThis.document.createElement=()=>({click(){exported=this.href;}});
  await click('guests-export');
  assert.match(await (await previous.get('fetch').value(exported)).text(),/Alex Rivera/);
  URL.revokeObjectURL(exported);
  archiveEntries=[{kind:'tasks',token:'restore-token',label:'Choose flowers'},{kind:'tasks',token:'purge-token',label:'Book <music>'}];
  await click('refresh');
  assert.match(el('main').innerHTML,/tab-archive/);
  await click('tab-planning');
  await click('task-filter','archived');
  assert.match(el('main').innerHTML,/Archived checklist items/);
  await click('archive-restore','restore-token');
  assert.equal(archiveRequests.at(-1).action,'restore');
  await click('tab-archive');
  assert.doesNotMatch(el('main').innerHTML,/Choose flowers/);
  assert.match(el('main').innerHTML,/Book &lt;music&gt;/);
  await click('archive-purge','purge-token');
  assert.match(el('fields').innerHTML,/Checklist items \(1\)/);
  await submit({confirm:'delete'},/Type DELETE/);
  assert.equal(archiveRequests.at(-1).action,'preview');
  await submit({confirm:'DELETE'});
  assert.equal(archiveRequests.at(-1).confirmed.tasks[0].id,'task');
  assert.match(el('main').innerHTML,/No archived items/);
  archiveEntries=undefined;
  secondWedding={id:'20000000-0000-0000-0000-000000000002',name:'Second wedding'};
  let finishOldRefresh;
  snapshotDelay=new Promise(resolve=>{finishOldRefresh=resolve;});
  poll();await settle();
  await click('wedding-access');
  snapshotDelay=null;
  await click('open-wedding',secondWedding.id);
  finishOldRefresh();await settle();
  assert.equal(document.title,'Second wedding · Our Big Day');
  await click('guests-export');
  const secondCSV=await (await previous.get('fetch').value(exported)).text();
  URL.revokeObjectURL(exported);
  assert.match(secondCSV,/Second-only guest/);
  assert.doesNotMatch(secondCSV,/Alex Rivera/);
  secondWedding.is_owner=false;
  sharedSnapshot={
    wedding:{id:secondWedding.id,name:secondWedding.name,pinterest_board_url:'https://www.pinterest.com/test/board/'},
    permissions:{guests:'view',moodboard:'view'},members:[],
    invitations:[{id:'shared-household',household_name:'Shared household',contact_email:'',phone:''}],
    guests:[{id:'shared-guest',invitation_id:'shared-household',name:'Shared guest',rsvp:'pending',version:1}]
  };
  await click('wedding-access');
  await click('open-wedding',secondWedding.id);
  assert.match(el('main').innerHTML,/tab-guests" aria-pressed="true"[\s\S]*Shared guest/);
  const sharedWrites=el('main').htmlWrites;
  await click('refresh');
  assert.equal(el('main').htmlWrites,sharedWrites,'identical scoped data leaves the guest list intact');
  assert.doesNotMatch(el('main').innerHTML,/data-action="(?:tab-budget|tab-seating|guest-rsvp)"/);
  sharedSnapshot.permissions.guests='edit';
  poll();await settle();
  assert.match(el('main').innerHTML,/data-action="guest-rsvp"/);
  assert.doesNotMatch(el('main').innerHTML,/data-action="(?:guest-delete|settings)"/);
  await click('guest-rsvp','shared-guest','yes');
  assert.deepEqual(guestRequests,[{w:secondWedding.id,kind:'guests',record_id:'shared-guest',expected:1,changes:{rsvp:'yes'}}]);
  sharedSnapshot.wedding.time_zone='UTC';
  sharedSnapshot.permissions.schedule='edit';
  sharedSnapshot.permissions.itinerary='view';
  sharedSnapshot.events=[{id:'shared-event',title:'Shared tour',kind:'Tour',event_date:'2099-01-01',version:1}];
  sharedSnapshot.itinerary_items=[{id:'shared-activity',title:'Ceremony',track:'Together',start_time:'13:00',day_offset:0}];
  poll();await settle();
  await click('tab-schedule');
  assert.match(el('main').innerHTML,/Shared tour/);
  assert.doesNotMatch(el('main').innerHTML,/data-action="(?:event-delete|tab-planning|payment-installment)"/);
  await click('event-edit','shared-event');
  assert.doesNotMatch(el('fields').innerHTML,/f-vendor_id/);
  await submit({title:'Updated tour',kind:'Tour',event_date:'2099-01-01',start_time:'09:00',location:'',notes:''});
  assert.deepEqual(planningRequests,[{w:secondWedding.id,kind:'events',record_id:'shared-event',expected:1,
    changes:{title:'Updated tour',kind:'Tour',event_date:'2099-01-01',start_time:'09:00',location:'',notes:'',completed:false}}]);
  await click('tab-itinerary');
  assert.match(el('main').innerHTML,/Ceremony/);
  assert.match(el('main').innerHTML,/data-action="itinerary-print"/);
  assert.doesNotMatch(el('main').innerHTML,/data-action="itinerary-(?:new|edit|delete)"/);
  await click('tab-moodboard');
  assert.match(el('main').innerHTML,/class="moodboard-frame"/);
  assert.doesNotMatch(el('main').innerHTML,/moodboard-edit|moodboard-remove/);
  const sharedPreview=el('main').querySelector('#moodboard-preview');
  assert.deepEqual(polls().map(([,ms])=>ms),[20000],'scoped access stays on the shorter interval');
  const sharedPreviewWrites=sharedPreview.htmlWrites;
  sharedSnapshot={...sharedSnapshot,permissions:{guests:'view',moodboard:'delete'}};
  poll();await settle();
  assert.match(el('main').innerHTML,/moodboard-edit[\s\S]*moodboard-remove/);
  assert.equal(el('main').querySelector('#moodboard-preview'),sharedPreview);
  assert.equal(sharedPreview.htmlWrites,sharedPreviewWrites,'grant updates leave an authorized preview untouched');
  await click('moodboard-edit');
  assert.equal(el('editor').open,true);
  assert.match(el('fields').innerHTML,/pinterest\.com\/test\/board/);
  sharedSnapshot={...sharedSnapshot,wedding:{id:secondWedding.id,name:secondWedding.name},permissions:{guests:'view',moodboard:'none'}};
  poll();await settle();
  assert.equal(el('editor').open,false);
  assert.equal(el('fields').innerHTML,'');
  assert.equal(el('main').querySelector('#moodboard-preview'),null);
  assert.doesNotMatch(el('main').innerHTML,/moodboard-frame|tab-moodboard|pinterest\.com/);
  assert.match(el('main').innerHTML,/tab-guests" aria-pressed="true"/);
  sharedSnapshot={
    wedding:{id:secondWedding.id,name:secondWedding.name,currency:'USD',cap_cents:200000,time_zone:'UTC'},
    permissions:{budget:'view'},members:[],categories:[{id:'shared-category',name:'Shared category'}],
    expenses:[{id:'shared-expense',category_id:'shared-category',title:'Shared expense',notes:'Visible expense notes',
      target_cents:1200,agreed_cents:null,forecast_cents:null,version:1}],
    payments:[],installments:[],amendments:[]
  };
  poll();await settle();
  await click('tab-budget');
  assert.match(el('main').innerHTML,/Shared expense/);
  assert.doesNotMatch(el('main').innerHTML,/planning-glance|Open Our Guests|Open Our Checklist|data-action="(?:expense-new|expense-edit|expense-delete|quote-new|payment-new|settings)"/);
  await click('expense-open','shared-expense');
  assert.match(el('main').innerHTML,/Visible expense notes/);
  assert.doesNotMatch(el('main').innerHTML,/quote-grid|Review Our Menu|data-action="(?:book|expense-edit|expense-delete)"/);
  const budgetExports=new Map();
  globalThis.document.createElement=()=>({click(){budgetExports.set(this.download,this.href);}});
  await click('export');
  const expenseCSV=await (await previous.get('fetch').value(budgetExports.get('wedding-expenses.csv'))).text();
  assert.match(expenseCSV,/Shared expense/);
  assert.doesNotMatch(expenseCSV,/"vendor"|preferred_quote_id|booked_quote_id/);
  budgetExports.forEach(url=>URL.revokeObjectURL(url));
  sharedSnapshot.permissions.planning='view';
  sharedSnapshot.tasks=[{id:'shared-task',title:'Visible next task',planning_window:'12_plus',due_date:'2099-01-02',completed:false}];
  poll();await settle();
  assert.match(el('main').innerHTML,/Open Our Checklist/);
  assert.doesNotMatch(el('main').innerHTML,/Open Our Guests/);
  sharedSnapshot.permissions.budget='edit';
  poll();await settle();
  assert.match(el('main').innerHTML,/<button type="button" class="" data-action="expense-new"[^>]*>\+ Add expense<\/button>/);
  await click('expense-new');
  assert.equal(el('editor').open,true);
  assert.equal(el('dialog-title').textContent,'Add expense or purchase');
  el('editor').close();
  assert.match(el('main').innerHTML,/data-action="expense-edit"/);
  assert.doesNotMatch(el('main').innerHTML,/data-action="expense-delete"/);
  await click('expense-edit','shared-expense');
  assert.doesNotMatch(el('fields').innerHTML,/f-vendor_id/);
  await submit({title:'Updated expense',category_id:'shared-category',target:'12.00',notes:''});
  assert.deepEqual(planningRequests.at(-1),{w:secondWedding.id,kind:'expenses',record_id:'shared-expense',expected:1,
    changes:{title:'Updated expense',category_id:'shared-category',target_cents:1200,notes:''}});
  sharedSnapshot.permissions.budget='delete';
  poll();await settle();
  assert.match(el('main').innerHTML,/data-action="expense-delete"/);
  await t.test('scoped Vendor cards and comparisons respect source grants',async()=>{
    const budgetSnapshot=sharedSnapshot;
    const venue={id:'venue',name:'Shared venue',contact_name:'Venue contact',notes:'Visible vendor notes',version:1};
    const quote={id:'shared-quote',vendor_id:venue.id,package_name:'Venue package',pricing_basis:'fixed',
      unit_cents:25000,details:'Visible package terms',version:1};
    sharedSnapshot={
      wedding:{id:secondWedding.id,name:secondWedding.name,currency:'USD',time_zone:'UTC'},
      permissions:{vendors:'view'},members:[],vendors:[venue],quotes:[quote],vendor_photos:[],
      comparison_ready:true,comparison_lists:[{id:'shared-comparison',name:'Venue shortlist',version:1}],
      comparison_criteria:[{id:'shared-criterion',list_id:'shared-comparison',label:'Accessibility',must_have:true,position:10}],
      comparison_options:[{id:'shared-column',list_id:'shared-comparison',vendor_id:venue.id,quote_id:quote.id,selected:true}],
      comparison_answers:[{id:'shared-answer',list_id:'shared-comparison',criterion_id:'shared-criterion',
        option_id:'shared-column',offer:'included',fit:'auto',notes:'Ramps included'}]
    };
    const refreshShared=async()=>{poll();await settle();};
    await refreshShared();
    await click('tab-vendors');
    assert.match(el('main').innerHTML,/Shared venue[\s\S]*Venue contact[\s\S]*Visible vendor notes/);
    assert.match(el('main').innerHTML,/Venue package/);
    assert.doesNotMatch(el('main').innerHTML,/No upcoming tours|Scheduled tours|menu dishes|No booked expenses|data-action="(?:vendor-new|vendor-edit|vendor-delete|photo-new|event-vendor|menu-vendor-open|quote-new)"/);
    await click('vendor-edit',venue.id);
    assert.equal(el('editor').open,false,'a View grant cannot open an editor even through a dispatched action');
    await click('compare-home');
    assert.match(el('main').innerHTML,/Venue shortlist/);
    assert.doesNotMatch(el('main').innerHTML,/data-action="compare-create"/);
    const writesBeforeOpening=planningRequests.length;
    await click('compare-vendor',venue.id);
    await click('compare-list','shared-comparison');
    assert.equal(planningRequests.length,writesBeforeOpening,'opening via a vendor shortcut cannot add a column for View');
    assert.match(el('main').innerHTML,/Accessibility[\s\S]*Ramps included/);
    assert.doesNotMatch(el('main').innerHTML,/data-action="(?:quote-edit|compare-expense|compare-add|compare-answer|compare-criterion|compare-remove|compare-delete)"/);
    await click('compare-close');

    sharedSnapshot.permissions={vendors:'edit',schedule:'view',menu:'view',budget:'view'};
    sharedSnapshot.events=[{id:'venue-tour',vendor_id:venue.id,title:'Visible venue tour',kind:'Tour',
      event_date:'2099-01-02',location:'Venue entrance'}];
    sharedSnapshot.menu_courses=[{id:'course',name:'Mains',choices_offered:false,sort_order:1}];
    sharedSnapshot.menu_options=[{id:'dish',course_id:'course',vendor_id:venue.id,name:'Visible dish'}];
    sharedSnapshot.wedding.cap_cents=200000;
    sharedSnapshot.categories=[{id:'venue-category',name:'Venues'}];
    sharedSnapshot.expenses=[
      {id:'venue-expense',category_id:'venue-category',vendor_id:venue.id,title:'Visible booked expense',
        target_cents:20000,agreed_cents:21000,version:1},
      {id:'quote-expense',category_id:'venue-category',vendor_id:venue.id,title:'Quote expense',
        target_cents:23000,agreed_cents:null,preferred_quote_id:quote.id,version:1}
    ];
    sharedSnapshot.quotes=[{...quote,expense_id:'quote-expense'}];
    await refreshShared();
    assert.match(el('main').innerHTML,/Visible venue tour/);
    assert.match(el('main').innerHTML,/1 menu dishes/);
    assert.match(el('main').innerHTML,/data-action="menu-vendor-open"/);
    assert.match(el('main').innerHTML,/Visible booked expense/);
    assert.match(el('main').innerHTML,/data-action="vendor-edit"/);
    assert.doesNotMatch(el('main').innerHTML,/data-action="(?:event-vendor|vendor-delete|photo-delete)"/);
    await click('tab-budget');
    await click('expense-open','quote-expense');
    assert.doesNotMatch(el('main').innerHTML,/data-action="book-quote"/);
    sharedSnapshot.permissions={...sharedSnapshot.permissions,vendors:'view',budget:'edit'};
    await refreshShared();
    assert.doesNotMatch(el('main').innerHTML,/data-action="book-quote"/);
    sharedSnapshot.permissions={...sharedSnapshot.permissions,vendors:'edit',schedule:'edit'};
    await refreshShared();
    assert.match(el('main').innerHTML,/data-action="book-quote"/);
    await click('tab-vendors');
    assert.match(el('main').innerHTML,/data-action="event-vendor"/);
    sharedSnapshot.permissions={...sharedSnapshot.permissions,vendors:'delete'};
    await refreshShared();
    assert.match(el('main').innerHTML,/data-action="vendor-delete"/);
    await click('compare-home');
    await click('compare-list','shared-comparison');
    assert.match(el('main').innerHTML,/data-action="compare-delete"/);
    sharedSnapshot={...budgetSnapshot,permissions:{budget:'view'}};
    await refreshShared();
    assert.doesNotMatch(el('main').innerHTML,/tab-vendors|Venue shortlist|Ramps included/,
      'revocation clears the comparison view and navigation');
  });
  await t.test('grant refresh clears private dialogs and revoked saves while preserving other grants',async()=>{
    const budgetSnapshot=sharedSnapshot;
    sharedSnapshot={
      wedding:{id:secondWedding.id,name:secondWedding.name,time_zone:'UTC',pinterest_board_url:'https://www.pinterest.com/test/board/'},
      permissions:{guests:'edit',menu:'view',seating:'none',moodboard:'view'},members:[],
      invitations:[{id:'test-household',household_name:'Test household',contact_email:'',phone:''}],
      guests:[{id:'test-guest',invitation_id:'test-household',name:'Private editor guest',rsvp:'yes',version:1}],
      menu_courses:[{id:'test-course',name:'Mains',sort_order:0,choices_offered:true}],menu_options:[]
    };
    const refreshShared=async()=>{poll();await settle();};
    await refreshShared();
    await click('tab-guests');
    const guestFields={invitation_id:'test-household',name:'Private editor guest',rsvp:'yes',tag:'',
      dietary_notes:'Private dietary request',caterer_confirmation:''};
    await click('guest-edit','test-guest');
    assert.doesNotMatch(el('fields').innerHTML,/f-meal_table/);
    await submit(guestFields);
    assert.equal(guestRequests.at(-1).record_id,'test-guest');
    assert.ok(!Object.hasOwn(guestRequests.at(-1).changes,'meal_table'));
    await click('guest-new','test-household');
    assert.doesNotMatch(el('fields').innerHTML,/f-meal_table/);
    await submit({...guestFields,name:'New guest'});
    assert.equal(guestRequests.at(-1).expected,null);
    assert.ok(!Object.hasOwn(guestRequests.at(-1).changes,'meal_table'));

    await click('guest-edit','test-guest');
    assert.match(el('fields').innerHTML,/Private editor guest/);
    el('cancel').onclick();
    assert.equal(el('editor').open,false);
    const guests=sharedSnapshot.guests;
    const invitations=sharedSnapshot.invitations;
    sharedSnapshot.permissions.guests='none';
    delete sharedSnapshot.guests;
    delete sharedSnapshot.invitations;
    await refreshShared();
    assert.equal(el('fields').innerHTML,'');
    assert.equal(el('dialog-title').textContent,'');
    assert.equal(el('form-error').textContent,'');
    assert.equal(el('edit-form').onsubmit,null);
    assert.doesNotMatch(el('main').innerHTML,/Private editor guest/);

    Object.assign(sharedSnapshot.permissions,{guests:'view',menu:'edit',seating:'edit'});
    Object.assign(sharedSnapshot,{guests,invitations,seating_units:[],seating_placements:[],seating_revisions:{}});
    await refreshShared();
    await click('tab-guests');
    assert.match(el('main').innerHTML,/data-action="guest-seating"[\s\S]*data-action="menu-meal"/);
    assert.doesNotMatch(el('main').innerHTML,/data-action="(?:guest-edit|guest-rsvp)"/);

    sharedSnapshot.permissions.guests='delete';
    sharedSnapshot.permissions.archive='delete';
    sharedSnapshot.archive_entries=[{token:'delayed-preview',kind:'guests',label:'Preview guest',can_purge:true}];
    await refreshShared();
    await click('tab-archive');
    let releasePreview;
    archivePreviewDelay=new Promise(resolve=>{releasePreview=resolve;});
    const opening=click('archive-purge','delayed-preview');
    await settle();
    sharedSnapshot.permissions.guests='view';
    sharedSnapshot.archive_entries[0].can_purge=false;
    await refreshShared();
    releasePreview();
    await opening;
    archivePreviewDelay=null;
    assert.equal(el('editor').open,false);
    assert.doesNotMatch(el('fields').innerHTML,/Private preview label/);

    sharedSnapshot.permissions.guests='edit';
    await refreshShared();
    await click('tab-guests');
    await click('guest-edit','test-guest');
    guestSaveOffline=true;
    await submit(guestFields,/response was lost/);
    const pendingKey=[...storage.keys()].find(key=>key.includes(':pending:'));
    const queued=JSON.parse(storage.get(pendingKey));
    assert.equal(queued.weddingId,secondWedding.id);
    assert.deepEqual(queued.requiredGrants,{guests:'edit'});
    assert.match(storage.get(pendingKey),/Private dietary request/);
    await refreshShared();
    assert.match(el('main').innerHTML,/Retry pending save/,'new pending operation is visible even with an identical snapshot');
    sharedSnapshot.permissions.moodboard='none';
    await refreshShared();
    assert.deepEqual(JSON.parse(storage.get(pendingKey)),queued);
    assert.match(el('main').innerHTML,/Retry pending save/);
    sharedSnapshot.permissions.guests='view';
    await refreshShared();
    assert.equal(storage.has(pendingKey),false);
    assert.doesNotMatch(el('main').innerHTML,/Retry pending save/);
    assert.equal(el('fields').innerHTML,'');
    guestSaveOffline=false;
    await click('wedding-access');
    await click('open-wedding','10000000-0000-0000-0000-000000000001');
    assert.notEqual(document.title,'Second wedding · Our Big Day');
    assert.doesNotMatch(el('main').innerHTML,/Private dietary request/);
    sharedSnapshot=budgetSnapshot;
    await click('wedding-access');
    await click('open-wedding',secondWedding.id);
  });
  secondWedding.can_manage_features=true;
  await click('wedding-access');
  await click('feature-management',secondWedding.id);
  assert.match(el('main').innerHTML,/Manage feature access[\s\S]*Third member/);
  assert.doesNotMatch(el('main').innerHTML,/value="manage"/);
  assert.doesNotMatch(el('main').innerHTML,/Save Our Aesthetic access|Remove from wedding/);
  const grantSelect=el('f-grant-level-moodboard');
  grantSelect.value='edit';
  await grantSelect.onchange();
  assert.deepEqual(grantRequests,[{w:secondWedding.id,recipient:'third-member',feature:'moodboard',level:'edit'}]);
  rejectGrant=true;
  grantSelect.value='delete';
  await grantSelect.onchange();
  assert.equal(grantSelect.value,'edit');
  assert.match(el('notice').textContent,/Feature grant unavailable/);
  managesAsOwner=true;
  await click('feature-management',secondWedding.id);
  await el('member-access-toggle').onclick();
  assert.match(el('main').innerHTML,/Third member \(removed\)[\s\S]*Restore wedding access/);
  assert.doesNotMatch(el('main').innerHTML,/f-grant-level-moodboard/);
  await click('feature-management',secondWedding.id);
  await el('member-access-toggle').onclick();
  assert.equal(el('f-grant-level-moodboard').value,'edit');
  assert.deepEqual(membershipRequests,[false,true].map(active=>({w:secondWedding.id,recipient:'third-member',active})));
  await click('logout');
  assert.equal(document.title,'Our Big Day');
  assert.doesNotMatch(el('main').innerHTML,/Second wedding|Second-only guest/);
  window.location.search='?invitation=160da7f3-cdc5-4869-9401-4bf647eb85a7';
  await import('../docs/app.js?invited');
  await settle();
  const [signInPrompt, registrationForm]=el('main').innerHTML.split('<form id="register-invited"');
  assert.match(signInPrompt,/have accepted this invitation, sign in with the invited email address/);
  assert.match(signInPrompt,/data-action="back-to-login"[^>]*>Sign in<\/button>/);
  assert.match(registrationForm,/Create your account/);
  await click('back-to-login');
  assert.match(el('main').innerHTML,/id="login".*Create invited account/);
  await click('register-invited');
  assert.match(el('main').innerHTML,/id="register-invited"/);
});
