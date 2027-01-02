// Used by the mock preview and app wiring tests. Each installation starts a fresh wedding.
export function installMock(menuEstimate, {demoAccess,starterCriteria,legacyColors=false,customize,weddingId}={}) {
  const w = weddingId ?? '10000000-0000-0000-0000-000000000001', a = '00000000-0000-0000-0000-000000000001', b = '00000000-0000-0000-0000-000000000002';
  const fixture = {
    wedding:{id:w,name:'Beya’s big day',currency:'USD',cap_cents:1000000,wedding_date:'2027-06-19',planning_headcount:90,time_zone:'America/New_York',version:1,aisle_step:null,aisle_paused:false,menu_service_style:'plated',menu_service_revision:0,primary_color:'#472f5b',accent_color:'#314641'},
    members:[{wedding_id:w,user_id:a,display_name:'Maya'},{wedding_id:w,user_id:b,display_name:'Ben'}],
    categories:[{id:'food',wedding_id:w,name:'Food',version:1},{id:'attire',wedding_id:w,name:'Attire',version:1}],
    vendors:[{id:'vendor',wedding_id:w,name:'Garden Table Catering',contact_name:'Alex',email:'alex@example.invalid',phone:'555-0100',website:'https://example.invalid',notes:'Seasonal menu.\nIncludes service.\n\nAsk about <rain> & wind.',version:1}],
    expenses:[{id:'catering',wedding_id:w,category_id:'food',vendor_id:'vendor',title:'Catering',target_cents:400000,agreed_cents:360000,preferred_quote_id:'q2',booked_quote_id:'q2',notes:'Dinner for our favorite people.',version:1}],
    quotes:[{id:'q1',wedding_id:w,expense_id:'catering',vendor_id:'vendor',package_name:'Classic dinner',unit_cents:380000,headcount:1,pricing_basis:'fixed',details:'Three courses\n\nService & setup',rating:4,notes:'Unused reference offer\nAsk about <dessert>.',version:1},{id:'q2',wedding_id:w,expense_id:'catering',vendor_id:'vendor',package_name:'Garden dinner',unit_cents:360000,headcount:1,pricing_basis:'fixed',details:'Seasonal menu with service',rating:5,notes:'Our pick',version:1}],
    installments:[{id:'deposit',wedding_id:w,expense_id:'catering',label:'Deposit',amount_cents:90000,due_date:'2026-11-15',version:1},{id:'balance',wedding_id:w,expense_id:'catering',label:'Final balance',amount_cents:270000,due_date:'2027-05-01',version:1}],
    payments:[{id:'p1',wedding_id:w,expense_id:'catering',installment_id:'deposit',kind:'payment',amount_cents:90000,paid_on:'2026-11-13',payer_id:a,entered_by:b,notes:'Booking deposit',created_at:'2026-11-13T12:00:00Z'}],amendments:[],
  };
  fixture.planner_ready=true;fixture.feedback_ready=true;fixture.itinerary_ready=true;
  fixture.guest_import_ready=true;
  fixture.comparison_ready=true;
  fixture.vendor_packages_ready=true;
  if (starterCriteria) {
    fixture.vendor_criteria_ready=true;
    fixture.criterion_catalog=[...starterCriteria('Venues'),...starterCriteria('Caterers'),{label:'Linens',section:'Reception'}]
      .map((entry,index)=>({...entry,id:'standard-'+index}));
  }
  for (const table of ['comparison_lists','comparison_options','comparison_criteria','comparison_answers']) fixture[table]=[];
  const guestImports=new Set();
  fixture.menu_ready=true;fixture.menu_courses=[
    {id:'main',wedding_id:w,name:'Mains',sort_order:1,choices_offered:true,version:1},
    {id:'drinks',wedding_id:w,name:'Drinks',sort_order:2,choices_offered:false,version:1}];
  fixture.menu_options=[
    {id:'tart',course_id:'main',name:'Garden vegetable tart',pricing_basis:'per_choice',unit_cents:2500,selected:true,vendor_id:'vendor',rating:5},
    {id:'fish',course_id:'main',name:'Lemon roast fish',pricing_basis:'per_choice',unit_cents:3000,selected:true,vendor_id:'vendor',rating:4},
    {id:'drinks-package',course_id:'drinks',name:'Garden drinks package',pricing_basis:'per_person',unit_cents:1000,selected:false,vendor_id:'vendor'}
  ].map(o=>({wedding_id:w,quantity:1,unit:'serving',notes:'Seasonal ingredients, served with love.',photo_path:null,deleted:false,version:1,...o}));
  fixture.guest_meals=[{id:'alex-meal',wedding_id:w,guest_id:'alex',course_id:'main',option_id:'tart',version:1}];
  fixture.itinerary_items=[
    {id:'ben-prep',title:'Ben gets ready',track:'Ben',start_time:'09:00:00',location:'Garden room'},
    {id:'maya-prep',title:'Maya gets ready',track:'Maya',start_time:'09:00:00',location:'Bridal suite'},
    {id:'ceremony',title:'Our ceremony',track:'Together',start_time:'11:00:00',end_time:'11:30:00',location:'The garden'},
  ].map(i=>({wedding_id:w,day_offset:0,end_time:null,notes:'',vendor_id:null,deleted:false,version:1,...i}));
  fixture.wedding.pinterest_board_url='';
  fixture.vendors[0].rating=4;fixture.vendors[0].vendor_kind='vendor';
  fixture.payments[0].version=1;
  fixture.events=[{id:'tour',wedding_id:w,title:'Garden venue tour',kind:'Tour',event_date:'2026-12-01',start_time:'10:00:00',location:'The garden',vendor_id:'vendor',notes:'Ask about rain plans',completed:false,version:1}];
  fixture.vendor_photos=[];fixture.record_history=[];
  const files=new Map();
  fixture.invitations=[
    {id:'rivera',wedding_id:w,household_name:'The Rivera family',contact_email:'alex@example.invalid',phone:'555-0130',mailing_address:'123 Example Lane\nSample City',save_the_date_sent_on:'2026-11-01',invitation_sent_on:null,notes:'Family friends. We can’t wait to celebrate together.',archived:false,version:1},
    {id:'morgan',wedding_id:w,household_name:'Morgan & Jules',contact_email:'morgan@example.invalid',phone:'',mailing_address:'',save_the_date_sent_on:'2026-11-01',invitation_sent_on:'2026-11-10',notes:'',archived:false,version:1},
  ];
  fixture.guests=[
    {id:'alex',invitation_id:'rivera',name:'Alex Rivera',rsvp:'yes',tag:'Friends',gift_received:false,dietary_flags:['vegan','nut_allergy'],dietary_notes:'Please check ingredients with the chef.',caterer_confirmation:'Chef will prepare a separate plate.'},
    {id:'sam',invitation_id:'rivera',name:'Sam Rivera',rsvp:'yes',tag:'Friends',gift_received:true,dietary_flags:[]},
    {id:'companion',invitation_id:'rivera',name:null,is_companion:true,rsvp:'pending',tag:'Friends',dietary_flags:[]},
    {id:'morgan-guest',invitation_id:'morgan',name:'Morgan Chen',rsvp:'yes',tag:'Family',dietary_flags:['vegetarian']},
    {id:'jules',invitation_id:'morgan',name:'Jules Chen',rsvp:'no',tag:'Family',dietary_flags:[]},
  ].map(g=>({wedding_id:w,is_companion:false,gift_received:false,dietary_notes:'',caterer_confirmation:'',archived:false,version:1,...g}));
  fixture.seating_ready=true;
  fixture.seating_units=[
    {id:'head',event:'reception',label:'Head table',shape:'rectangle',capacity:6,position:1},
    {id:'garden',event:'reception',label:'Garden table',shape:'round',capacity:8,position:2},
    {id:'family',event:'ceremony',label:'Family row',shape:'row',capacity:10,position:1,reserved:true}
  ];
  fixture.seating_placements=[{event:'reception',unit_id:'head',guest_id:'morgan-guest',seat:1}];
  fixture.seating_revisions={};
  fixture.reception_layout={revision:0,room:{width:1448,height:788},minimum_table_capacity:0,
    positions:{head:{x:28,y:28},garden:{x:312,y:28}}};
  const seatingReceipts=new Set();
  const layoutReceipts=new Set();
  fixture.tasks=[
    {id:'vision',starter_key:'vision',title:'Talk about the celebration you both want',planning_window:'12_plus',completed:true},
    {id:'budget-task',starter_key:'budget',title:'Agree on a wedding budget',planning_window:'12_plus',completed:true},
    {id:'photos',starter_key:'photographer',title:'Book your photographer',planning_window:'9_12',completed:false},
    {id:'flowers',starter_key:'florals',title:'Plan flowers and your green & purple palette',planning_window:'4_6',completed:false,assignee_id:a},
    {id:'invites',starter_key:'invitations',title:'Order your invitations',planning_window:'4_6',completed:false,assignee_id:b},
    {id:'music-task',title:'Put together our first-dance shortlist',planning_window:'2_4',due_date:'2027-03-01',completed:false},
  ].map(t=>({wedding_id:w,assignee_id:null,due_date:null,notes:'',archived:false,version:1,...t}));
  if (legacyColors) { delete fixture.wedding.primary_color; delete fixture.wedding.accent_color; }
  customize?.(fixture);
  const realFetch=globalThis.fetch;
  const pendingLinks=new Map();
  const delegated={};
  const partnerOverrides={};
  let partnerActive=true;
  globalThis.fetch=async (url,options={})=>{
    if(!String(url).startsWith('https://fixture.supabase.co/'))return realFetch(url,options);
    const bearer=options.headers?.Authorization?.slice(7);
    const selectedGrants=demoAccess?.permissions(bearer);
    const grants=selectedGrants && Object.fromEntries(Object.entries({...selectedGrants,...partnerOverrides})
      .filter(([,level])=>level!=='none'));
    const denied=()=>Response.json({message:'Feature access required'},{status:403});
    if(demoAccess && !String(url).includes('/auth/') && !grants && bearer!=='fixture')return denied();
    if(String(url).includes('/storage/v1/object/')){
      if(grants){
        if(!partnerActive)return denied();
        const feature=String(url).includes('/inventory-photos/')?'inventory':String(url).includes('/menu-photos/')?'menu':'vendors';
        if(!grants[feature] || (options.method==='POST' && grants[feature]==='view'))return denied();
      }
      const path=decodeURIComponent(String(url).split('/object/')[1].replace(/^authenticated\//,''));
      if(options.method==='POST'){files.set(path,options.body);return Response.json({Key:path});}
      return files.has(path)?new Response(files.get(path)):Response.json({message:'Missing fixture picture'},{status:404});
    }
    let body=options.body ? JSON.parse(options.body):null;
    if(String(url).includes('/auth/')){
      const token=demoAccess && body?.email==='partner@example.invalid'
        ? demoAccess.memberToken(body.demoGrants) : body?.refresh_token || bearer || 'fixture';
      const user=demoAccess?.permissions(token) ? {id:b,email:'partner@example.invalid'} : {id:a,email:'preview@example.invalid'};
      if(new URL(url).pathname==='/auth/v1/user')return Response.json(user);
      if(new URL(url).pathname==='/auth/v1/recover')return Response.json({});
      return Response.json({user,access_token:token,refresh_token:token,expires_in:3600});
    }
    let path=String(url).split('/rest/v1/')[1];
    if(path==='rpc/planner_access')return Response.json({
      operator:!grants,weddings:grants && !partnerActive ? [] : [{id:w,name:fixture.wedding.name,...(demoAccess?{
        is_owner:!grants,can_manage_features:!grants || Object.values(grants).includes('manage')
      }:{})}],
      ...(demoAccess?{feature_permissions_ready:true}:{}),
      ...(demoAccess?{available_feature_permissions:demoAccess.available}:{}),
      incoming:[],outgoing:grants?[]:[...pendingLinks.values()],accepted_wedding:null
    });
    if (grants && !partnerActive) {
      return path==='rpc/shared_planner_snapshot' ? Response.json(null) : denied();
    }
    if (demoAccess && !grants && ['rpc/feature_management','rpc/update_feature_grant','rpc/set_wedding_member_active'].includes(path)) {
      if (body.w!==w || (path!=='rpc/feature_management' && body.recipient!==b)) return denied();
      const roster=()=>Response.json({owner:true,members:[{
        user_id:b,display_name:fixture.members.find(m=>m.user_id===b).display_name,email:'partner@example.invalid',is_active:partnerActive,
        grants:partnerActive ? Object.fromEntries(Object.keys(demoAccess.available)
          .map(feature=>[feature,partnerOverrides[feature] || (feature==='vendors'?'view':'none')])) : {}
      }]});
      if (path==='rpc/feature_management') return roster();
      if (path==='rpc/set_wedding_member_active' && typeof body.active==='boolean') {
        partnerActive=body.active;
        return roster();
      }
      if (path==='rpc/update_feature_grant' && partnerActive && Object.hasOwn(demoAccess.available,body.feature) &&
        (body.level==='none' || demoAccess.available[body.feature].includes(body.level))) {
        partnerOverrides[body.feature]=body.level;
        return Response.json(null);
      }
      return denied();
    }
    if(grants && path!=='rpc/shared_planner_snapshot'){
      if(path==='rpc/feature_management' || path==='rpc/update_feature_grant'){
        return demoAccess.manage(path,body,grants,delegated);
      }
      if(!demoAccess.allowed(path,body,fixture,grants))return denied();
      if(path==='rpc/save_shared_board'){
        fixture.wedding.pinterest_board_url=body.board_url;
        fixture.wedding.version++;
        return Response.json(null);
      }
      if(path==='rpc/save_shared_menu_link'){
        fixture.wedding.menu_expense_id=body.next_expense;
        return Response.json(null);
      }
      if(path==='rpc/shared_payment_history')return Response.json(fixture.record_history.filter(h=>h.record_id===body.payment));
      if(path==='rpc/seed_shared_checklist'){
        path='tasks';
        body=body.records;
      }
      if(path==='rpc/save_planning_record' || path==='rpc/save_guest_record'){
        if(path==='rpc/save_guest_record' && !['guests','invitations'].includes(body.kind))return denied();
        path=body.kind;
        if(body.expected===null){
          body={...body.changes,id:body.record_id,wedding_id:w};
        } else {
          path+='?id=eq.'+encodeURIComponent(body.record_id)+'&version=eq.'+body.expected;
          options={...options,method:'PATCH'};
          body=body.changes;
        }
      }
      path=path.replace(/^rpc\/(create|record)_shared_/,'rpc/$1_');
    }
    const inventoryResponse=demoAccess?.inventoryRequest?.(fixture,path,body,grants);
    if(inventoryResponse) return inventoryResponse;
    if(path==='rpc/issue_planner_invite'){
      const email=body.recipient.trim().toLowerCase();
      const existing=[...pendingLinks.values()].find(i=>i.email===email && i.target===body.w);
      if(existing)return Response.json(existing.id);
      const id=crypto.randomUUID();
      pendingLinks.set(id,{id,email,target:body.w,wedding:body.w?fixture.wedding.name:null,expires_at:new Date(Date.now()+7*86400000).toISOString()});
      return Response.json(id);
    }
    if(path==='rpc/revoke_planner_invite'){pendingLinks.delete(body.invitation);return Response.json(null);}
    if(path==='rpc/save_menu_service_style'){
      const {previous_style,next_style,expected_revision}=body;
      if(previous_style!==fixture.wedding.menu_service_style||expected_revision!==fixture.wedding.menu_service_revision){
        return Response.json({message:'Menu service style changed. Refresh and review.'},{status:400});
      }
      fixture.wedding.menu_service_style=next_style;
      fixture.wedding.menu_service_revision++;
      return Response.json(null);
    }
    if(path.startsWith('weddings?')&&(!options.method||options.method==='GET'))return Response.json([fixture.wedding]);
    if(path==='rpc/budget_snapshot' || demoAccess && path==='rpc/shared_planner_snapshot'){
      fixture.seating_placements=fixture.seating_placements.filter(p=>{
        const g=fixture.guests.find(g=>g.id===p.guest_id), h=fixture.invitations.find(h=>h.id===g?.invitation_id);
        return g && h && !g.deleted && !h.deleted && !g.archived && !h.archived && g.rsvp!=='no';
      });
      const snapshot=structuredClone(fixture);
      for (const id of Object.keys(snapshot.reception_layout.positions)) {
        if (!snapshot.seating_units.some(unit=>unit.id===id)) delete snapshot.reception_layout.positions[id];
      }
      for(const key of ['categories','vendors','expenses','quotes','installments','payments','invitations','guests','tasks','events','vendor_photos','itinerary_items','menu_courses','menu_options','guest_meals'])snapshot[key]=snapshot[key].filter(r=>!r.deleted);
      for(const g of snapshot.guests){
        const p=snapshot.seating_placements.find(p=>p.event==='reception' && p.guest_id===g.id);
        g.meal_table=snapshot.seating_units.find(u=>u.id===p?.unit_id)?.label || '';
      }
      snapshot.menu_options=snapshot.menu_options.filter(o=>snapshot.menu_courses.some(c=>c.id===o.course_id));
      snapshot.comparison_lists=snapshot.comparison_lists.filter(list=>!list.deleted);
      for (const table of ['comparison_criteria','comparison_options','comparison_answers']) {
        snapshot[table]=snapshot[table].filter(row=>snapshot.comparison_lists.some(list=>list.id===row.list_id));
      }
      snapshot.menu_estimate=menuEstimate(snapshot);
      snapshot.expenses=snapshot.expenses.map(e=>e.id===snapshot.wedding.menu_expense_id?{...e,menu_linked:true,menu_estimate_cents:snapshot.menu_estimate.cents}:e);
      snapshot.installments=snapshot.installments.filter(i=>snapshot.expenses.some(e=>e.id===i.expense_id&&e.agreed_cents!==null));
      demoAccess?.inventorySnapshot?.(snapshot,grants);
      return Response.json(grants ? demoAccess.scopedSnapshot(snapshot,grants) : snapshot);
    }
    if(path.startsWith('record_history?'))return Response.json(fixture.record_history.filter(h=>h.record_id===new URLSearchParams(path.split('?')[1]).get('record_id')?.slice(3)));
    if(path==='rpc/change_reception_layout' || path==='rpc/resize_reception_room'){
      const {expected,request_id,unit_id,x,y}=body;
      const layout=fixture.reception_layout;
      if(layoutReceipts.has(request_id))return Response.json(null);
      const reject=message=>Response.json({message},{status:400});
      if(expected!==layout.revision)return reject('The floor plan changed. Refresh and try again.');
      if(body.w!==w)return reject('Feature access required');
      if(path==='rpc/resize_reception_room'){
        const active=fixture.seating_units.filter(unit=>unit.event==='reception').map(unit=>layout.positions[unit.id]).filter(Boolean);
        const {width,height}=layout.room;
        switch(body.size_change){
          case 'wider': layout.room.width=Math.min(width+568,1000284); break;
          case 'deeper': layout.room.height=Math.min(height+736,1000368); break;
          case 'narrower': layout.room.width=Math.max(width-568,312,...active.map(point=>point.x+256)); break;
          case 'shallower': layout.room.height=Math.max(height-736,396,...active.map(point=>point.y+340)); break;
          default: return reject('Choose how to resize the floor plan');
        }
        if (layout.room.width===width && layout.room.height===height) return reject('The floor plan has reached its limit for this change');
      }else{
        if(!fixture.seating_units.some(unit=>unit.id===unit_id && unit.event==='reception')){
          return reject('This reception table is unavailable. Refresh and try again.');
        }
        if(![x,y].every(value=>Number.isInteger(value) && value>=0 && value<=1000000)){
          return reject('Choose a position within the reception room');
        }
        layout.positions[unit_id]={x,y};
        layout.room.width=Math.max(layout.room.width,x+256);
        layout.room.height=Math.max(layout.room.height,y+340);
      }
      layout.revision++;
      layoutReceipts.add(request_id);
      return Response.json(null);
    }
    if(path==='rpc/change_seating'){
      const {plan:event,expected,command:c,request_id}=body;
      const reject=message=>Response.json({message},{status:400});
      if(seatingReceipts.has(request_id))return Response.json(null);
      if(expected!==(fixture.seating_revisions[event]||0))return reject('Refresh and reopen the plan.');
      const units=fixture.seating_units.filter(u=>u.event===event).sort((a,b)=>a.position-b.position);
      if (['add','edit'].includes(c.action) && (!Number.isInteger(c.capacity) || c.capacity<(event==='reception'?0:1))) {
        return reject('Choose a valid seat count.');
      }
      const unit=units.find(u=>u.id===c.unit_id);
      const placements=fixture.seating_placements;
      const atUnit=placements.filter(p=>p.unit_id===c.unit_id);
      if(c.action==='add'){
        let suffix=units.length+1;
        for(let i=0;i<c.quantity;i++){
          let label;
          do {label=(event==='ceremony'?'Row ':'Table ')+suffix++;} while(fixture.seating_units.some(u=>u.event===event && u.label===label));
          fixture.seating_units.push({id:crypto.randomUUID(),event,label,capacity:c.capacity,position:units.length+i+1,shape:c.shape,reserved:c.reserved});
        }
      }else if(c.action==='edit'||c.action==='delete'){
        if(!unit)return reject('Table or row unavailable.');
        const others=units.filter(u=>u!==unit);
        if(c.action==='edit'){
          if(atUnit.length>c.capacity || atUnit.some(p=>p.seat>c.capacity))return reject('Move guests before reducing capacity.');
          Object.assign(unit,{label:c.label,shape:c.shape,capacity:c.capacity,reserved:c.reserved});
          others.splice(c.position-1,0,unit);
        }else{
          fixture.seating_units=fixture.seating_units.filter(u=>u!==unit);
          fixture.seating_placements=placements.filter(p=>p.unit_id!==unit.id);
        }
        others.forEach((u,i)=>u.position=i+1);
      }else if(c.action==='number'){
        const p=atUnit.find(p=>p.guest_id===c.guest_id);
        if(!p || (c.seat && atUnit.some(other=>other!==p && other.seat===c.seat)))return reject('Choose an available seat.');
        p.seat=c.seat;
      }else if(c.action==='assign'){
        const members=fixture.guests.filter(g=>g.invitation_id===c.household_id && !g.archived && !g.deleted && g.rsvp!=='no' && (!c.split||g.id===c.guest_id));
        const ids=new Set(members.map(g=>g.id));
        if(unit && atUnit.filter(p=>!ids.has(p.guest_id)).length+ids.size>unit.capacity)return reject('This group needs more open seats.');
        if(c.seat && atUnit.some(p=>p.seat===c.seat && p.guest_id!==c.number_guest_id))return reject('Choose an available seat.');
        fixture.seating_placements=placements.filter(p=>p.event!==event || !ids.has(p.guest_id) || p.unit_id===unit?.id);
        if(unit)for(const id of ids)if(!atUnit.some(p=>p.guest_id===id))fixture.seating_placements.push({event,unit_id:unit.id,guest_id:id,seat:null});
        if(c.seat)fixture.seating_placements.find(p=>p.event===event && p.guest_id===c.number_guest_id).seat=c.seat;
      }
      fixture.seating_revisions[event]=expected+1;
      seatingReceipts.add(request_id);
      return Response.json(null);
    }
    if(path==='rpc/delete_record'){
      const record=fixture[body.t].find(r=>r.id===body.r);
      if(!record||record.version!==body.v)return Response.json({message:'Someone changed this record. Refresh and review.'},{status:409});
      const remove=(table,row)=>{
        if(row.deleted)return;row.deleted=true;
        if(table==='categories')fixture.expenses.filter(e=>e.category_id===row.id).forEach(e=>remove('expenses',e));
        if(table==='vendors'){
          fixture.expenses.filter(e=>e.vendor_id===row.id).forEach(e=>remove('expenses',e));
          for(const t of ['quotes','vendor_photos'])fixture[t].filter(r=>r.vendor_id===row.id).forEach(r=>remove(t,r));
          fixture.events.filter(e=>e.vendor_id===row.id).forEach(e=>e.vendor_id=null);
          for(const activity of fixture.itinerary_items){
            if(activity.vendor_id===row.id)activity.vendor_id=null;
            if(activity.extra_vendor_ids)activity.extra_vendor_ids=activity.extra_vendor_ids.filter(id=>id!==row.id);
          }
          fixture.menu_options.filter(e=>e.vendor_id===row.id).forEach(e=>e.vendor_id=null);
        }
        if(table==='expenses')for(const t of ['quotes','payments','installments'])fixture[t].filter(r=>r.expense_id===row.id).forEach(r=>remove(t,r));
        if(table==='invitations')fixture.guests.filter(g=>g.invitation_id===row.id).forEach(g=>remove('guests',g));
        if(table==='installments')fixture.payments.filter(p=>p.installment_id===row.id).forEach(p=>p.installment_id=null);
        if(table==='quotes')fixture.expenses.filter(e=>e.preferred_quote_id===row.id).forEach(e=>e.preferred_quote_id=null);
        if(table==='expenses'&&fixture.wedding.menu_expense_id===row.id)fixture.wedding.menu_expense_id=null;
        if(table==='menu_courses')fixture.menu_options.filter(o=>o.course_id===row.id).forEach(o=>remove('menu_options',o));
      };
      remove(body.t,record);return Response.json(null);
    }
    if(path==='rpc/import_guest_csv'){
      if(guestImports.has(body.request_id))return Response.json(null);
      const existing=new Set(fixture.invitations.filter(h=>!h.deleted).map(h=>h.household_name.trim().toLowerCase()));
      for(const h of body.households){
        if(existing.has(h.household.toLowerCase()))return Response.json({message:'Line '+h.line+' · household already exists.'},{status:400});
        existing.add(h.household.toLowerCase());
      }
      for(const h of body.households){
        const id=crypto.randomUUID();
        fixture.invitations.push({id,wedding_id:w,household_name:h.household,contact_email:h.email,phone:h.phone,mailing_address:h.address,notes:'',archived:false,version:1});
        for(const g of h.people)fixture.guests.push({id:crypto.randomUUID(),wedding_id:w,invitation_id:id,name:g.name||null,is_companion:g.companion,rsvp:g.rsvp,tag:'',gift_received:false,dietary_flags:[],dietary_notes:g.dietary_notes,caterer_confirmation:'',archived:false,version:1});
      }
      guestImports.add(body.request_id);return Response.json(null);
    }
    if(path==='rpc/save_vendor_package'){
      const existing=fixture.quotes.find(q=>q.id===body.package);
      if(existing){
        if(existing.version!==body.expected) return Response.json({message:'The package changed. Refresh and review.'},{status:409});
        Object.assign(existing,body.changes,{version:existing.version+1});
      } else {
        fixture.quotes.push({id:body.package,wedding_id:w,expense_id:null,version:1,...body.changes});
      }
      return Response.json(null);
    }
    if(path==='rpc/apply_vendor_criteria' && fixture.vendor_criteria_ready){
      const {list_id,package_ids,criterion_ids,custom_label,custom_section}=body.request;
      const selected=new Set(criterion_ids);
      const key=label=>label.trim().toLowerCase();
      if(custom_label){
        let criterion=fixture.criterion_catalog.find(item=>key(item.label)===key(custom_label));
        if(!criterion){
          criterion={id:crypto.randomUUID(),label:custom_label,section:custom_section};
          fixture.criterion_catalog.push(criterion);
        }
        selected.add(criterion.id);
      }
      for(const criterion of fixture.criterion_catalog.filter(item=>selected.has(item.id))){
        if(list_id){
          const rows=fixture.comparison_criteria.filter(row=>row.list_id===list_id && !row.removed);
          if(rows.some(row=>row.catalog_id===criterion.id))continue;
          const match=rows.find(row=>!row.catalog_id && key(row.label)===key(criterion.label));
          if(match)match.catalog_id=criterion.id;
          else fixture.comparison_criteria.push({id:crypto.randomUUID(),catalog_id:criterion.id,list_id,
            label:criterion.label,section:criterion.section,position:(rows.length+1)*10,version:1,must_have:false});
        }
        for(const quote of fixture.quotes.filter(item=>package_ids?.includes(item.id))){
          quote.package_items ||= [];
          if(quote.package_items.some(item=>item.criterion_id===criterion.id))continue;
          const match=quote.package_items.find(item=>!item.criterion_id && key(item.label)===key(criterion.label));
          if(match)match.criterion_id=criterion.id;
          else quote.package_items.push({criterion_id:criterion.id,label:criterion.label,offer:'unknown',notes:''});
          quote.version++;
        }
      }
      return Response.json(null);
    }
    if(path==='rpc/create_comparison'){
      if(!fixture.comparison_lists.some(l=>l.id===body.list)){
        fixture.comparison_lists.push({id:body.list,wedding_id:w,name:body.title,version:1});
        body.starters.forEach((c,index)=>fixture.comparison_criteria.push({...c,id:crypto.randomUUID(),wedding_id:w,list_id:body.list,
          catalog_id:fixture.criterion_catalog?.find(item=>item.label===c.label)?.id ?? null,
          position:(index+1)*10,must_have:false,version:1}));
        if(body.vendor)fixture.comparison_options.push({id:crypto.randomUUID(),wedding_id:w,list_id:body.list,
          vendor_id:body.vendor,quote_id:body.quote,selected:true,version:1});
      }
      return Response.json(body.list);
    }
    if(path==='rpc/create_household'){
      if(!fixture.invitations.some(i=>i.id===body.i.id))fixture.invitations.push({...body.i,archived:false,version:1});
      for(const g of body.g)if(!fixture.guests.some(p=>p.id===g.id))fixture.guests.push({rsvp:'pending',tag:'',gift_received:false,dietary_flags:[],dietary_notes:'',caterer_confirmation:'',archived:false,version:1,...g,wedding_id:w,invitation_id:body.i.id});
      return Response.json(body.i.id);
    }
    if(path==='rpc/create_expense'){
      if(!fixture.expenses.some(e=>e.id===body.e.id))fixture.expenses.push({...body.e,preferred_quote_id:null,booked_quote_id:null,version:1});
      if(body.p&&!fixture.payments.some(p=>p.id===body.p.id))fixture.payments.push({...body.p,entered_by:a,created_at:new Date().toISOString()});
      return Response.json(body.e.id);
    }
    if(path==='rpc/record_payment'){
      if(!fixture.payments.some(p=>p.id===body.p.id))fixture.payments.push({...body.p,entered_by:a,created_at:new Date().toISOString()});
      return Response.json(body.p.id);
    }
    const [table,query='']=path.split('?');
    if(options.method==='PATCH'){
      const params=new URLSearchParams(query),record=(table==='weddings'?[fixture.wedding]:fixture[table]).find(r=>r.id===params.get('id').slice(3)&&r.version===Number(params.get('version').slice(3)));
      if(!record)return Response.json([]);
      if(table==='payments')fixture.record_history.push({id:crypto.randomUUID(),record_id:record.id,table_name:'payments',previous:structuredClone(record),current_record:{...record,...body},entered_by:a,created_at:new Date().toISOString()});
      if(table==='expenses'&&record.agreed_cents!==null&&Object.hasOwn(body,'agreed_cents')&&body.agreed_cents!==record.agreed_cents)fixture.amendments.push({expense_id:record.id,previous_cents:record.agreed_cents,agreed_cents:body.agreed_cents,reason:body.amendment_reason,created_at:new Date().toISOString(),entered_by:a});
      Object.assign(record,body,{version:record.version+1});return Response.json([record]);
    }
    if(options.method==='POST'&&Array.isArray(fixture[table])){
      const created=[];
      for(const record of Array.isArray(body)?body:[body]){
        if(record.starter_key&&fixture[table].some(r=>r.starter_key===record.starter_key))continue;
        const row={archived:false,completed:false,notes:'',version:1,...record};fixture[table].push(row);created.push(row);
      }
      return Response.json(created);
    }
    return Response.json({message:'Fixture route missing'},{status:400});
  };
  installMockSocket();
}

export function installMockSocket() {
  globalThis.WebSocket=class {
    static OPEN=1;
    readyState=1;
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(raw){
      const {event,ref,payload}=JSON.parse(raw);
      const reply=message=>queueMicrotask(()=>this.onmessage?.({data:JSON.stringify(message)}));
      const response=event==='phx_join'?{postgres_changes:payload.config.postgres_changes}:{};
      reply({event:'phx_reply',ref,payload:{status:'ok',response}});
      if(event==='phx_join')reply({event:'system',payload:{status:'ok',extension:'postgres_changes'}});
    }
    close(){this.readyState=3;this.onclose?.();}
  };
}
