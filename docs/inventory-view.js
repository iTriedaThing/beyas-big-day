import {escapeHTML as esc, button as btn, input, select} from './ui.js';
import {money} from './budget.js';
import {websiteLink} from './features.js';
import {canViewFeature, canEditFeature, canDeleteFeature} from './permissions.js';
import {inventoryScopes, inventorySheet} from './inventory-output.js';

const methods={buy:'Purchase',owned:'Already owned',rent:'Rental',borrow:'Loan',make:'Handmade',provided:'Provided'};
const tabs={overview:'Overview',items:'Items',arrangements:'Arrangements',shopping:'Shopping',packing:'Packing & setup'};
const line=(...values)=>values.filter(Boolean).map(esc).join(' · ');
const actions=(...values)=>`<div class="actions">${values.join('')}</div>`;
const empty=text=>`<p class="empty">${text}</p>`;
const place=row=>line(row.event,row.location,row.move_to && `Then move to ${row.move_to}`,row.move_when,row.move_person);
const thumbnail=row=>row.photo_path?`<button class="inv-thumb" type="button" data-action="inv-picture" data-id="${esc(row.id)}">
  <img data-inventory-photo="${esc(row.photo_path)}" alt="View ${esc(row.name)}"></button>`:'';
const byId=(rows,id)=>rows?.find(row=>row.id===id);
const targetRows=p=>[...p.arrangements,...p.items];
const due=plan=>[...targetRows(plan),...plan.acquisitions].filter(r=>r.breakdown || r.return_on || r.return_instructions || ['rent','borrow'].includes(r.method) && r.kind==='acquisition')
  .sort((a,b)=>(a.return_on||'z').localeCompare(b.return_on||'z'));

function itemFacets(data,plan,item) {
  const parents=new Set();
  const collect=r=>{
    for (const s of r.sources) if (!parents.has(s.id)) {
      parents.add(s.id);
      collect(byId(plan.arrangements,s.id));
    }
  };
  collect(item);
  const linked=plan.arrangements.filter(r=>parents.has(r.id));
  const records=[item,...linked];
  const methodsUsed=[item,...item.acquisitions];
  return {
    Category:[byId(plan.categories,item.category_id)?.name || 'Uncategorized'],
    Supplier:methodsUsed.map(r=>r.supplier),
    Vendor:[byId(data.vendors,item.vendor_id)?.name],
    Arrangement:linked.map(r=>r.name),
    Location:records.flatMap(r=>[r.location,r.move_to,...r.placements.map(p=>p.label)]),
    Method:methodsUsed.map(r=>methods[r.method]),
    Person:[...records,...item.acquisitions].map(r=>r.person),
    Status:[item.needed && 'Still needed',item.awaiting && 'Awaiting delivery',item.wishlist && 'Wishlist',
      item.available && 'On hand',!item.needed && !item.wishlist && 'Covered',
      item.inTransit && 'Awaiting pickup or receipt',
      item.acquisitions.some(r=>r.damaged) && 'Damaged',item.acquisitions.some(r=>r.returned) && 'Returned']
  };
}

function itemList(data,plan,state) {
  const choices=new Map();
  const items=plan.items.filter(item=>{
    const groups=itemFacets(data,plan,item);
    const terms=[item.name,item.tags,item.description,item.color,item.size,item.storage,item.notes];
    const keys=[];
    for(const [group,labels] of Object.entries(groups)) {
      for(const label of labels.filter(Boolean)) {
        const key=group+' · '+label;
        choices.set(key,key);
        keys.push(key);
        terms.push(label);
      }
    }
    if(state.view==='shopping' && !item.needed && !item.awaiting &&
        !item.inTransit && !state.filter) return false;
    return (!state.filter || keys.includes(state.filter)) &&
      terms.join(' ').toLowerCase().includes(state.search.trim().toLowerCase());
  });
  return {items,choices:[['',state.view==='shopping'?'To acquire or receive':'All items'],...[...choices.entries()].sort()]};
}

function renderInventory(data,plan,state) {
  const edit=canEditFeature(data,'inventory'),remove=canDeleteFeature(data,'inventory'),budget=canViewFeature(data,'budget');
  const cash=n=>esc(money(n,data.wedding.currency));
  const action=(type,label,id,cls)=>edit?btn('inv-'+type,label,id,cls):'';
  const controls=(r,photo=false)=>action('edit','Edit',r.id)+(photo?action('photo',r.photo_path?'Change photo':'Add photo',r.id):'')+
    (remove?btn('inv-delete','Archive',r.id,'text-button'):'');
  const focus=r=>btn('inv-focus',esc(r.name),r.id,'text-button');
  const print=(type,label)=>btn('inv-print',label,type);
  const exports=(type,label)=>actions(print(type,'Print '+label),btn('inv-export','Download CSV',type));
  const heading=(title,buttons='')=>`<div class="section-head"><h3>${title}</h3>${buttons}</div>`;
  const targets=targetRows(plan);
  const returns=due(plan);
  const returnName=r=>r.item_id?byId(plan.items,r.item_id).name:r.name;
  const statuses={packing:'Packing',ready:'Ready',loaded:'Loaded',delivered:'Delivered'};
  const available=plan.items.filter(r=>r.needed);
  const pending=plan.items.filter(r=>r.awaiting);
  const prep=plan.arrangements.filter(r=>r.remaining);
  const unpacked=targets.filter(r=>r.unpacked);
  const coming=returns.filter(r=>r.return_on && !r.done);
  const receiptWarnings=budget ? plan.overallocated.map(e=>{
    const lines=plan.items.filter(r=>r.acquisitions.some(a=>a.expense_id===e.id));
    return `<div class="warning">Recorded costs exceed the current agreement for ${esc(e.title)}. Review the acquisition amounts for ${lines.map(focus).join(', ')}.</div>`;
  }).join('') : '';

  function overview() {
    if(!targets.length) return `<div class="inv-welcome"><h3>Start with one thing you’ll need</h3>
      <p>Add a name and a quantity to start a shopping list. Group items into arrangements whenever you’re ready.</p></div>`;
    const summary=(key,title,rows,describe)=>`<button type="button" data-action="inv-view" data-id="${key}">
      <span class="inv-count">${rows.length}</span><strong>${title}</strong>
      <span>${rows.length?line(...rows.slice(0,2).map(describe)):'All caught up'}</span></button>`;
    return `<div class="inv-overview">
      ${summary('shopping','Items still needed',available,r=>`${r.name} × ${r.needed}`)}
      ${summary('shopping','Awaiting delivery',pending,r=>`${r.name} × ${r.awaiting}`)}
      ${summary('arrangements','Recipes to finish',prep,r=>`${r.name} × ${r.remaining}`)}
      ${summary('packing','Items to pack',unpacked,r=>r.name)}
      ${summary('returns','Upcoming returns',coming,r=>`${returnName(r)} · ${r.return_on}`)}
    </div>
    <div class="inv-columns"><div>${heading('Next on the shopping list',btn('inv-view','Shopping list','shopping'))}
      ${available.map(r=>`<div class="inv-line">${focus(r)}<span>${esc(r.needed)} ${esc(r.unit)} · ${esc(methods[r.method])}</span>
        ${action('acquire','Record progress',r.id)}</div>`).join('') || empty('Everything needed is covered.')}
      ${budget?`<p class="inv-cost"><strong>${cash(plan.remaining)}</strong> left to source · ${cash(plan.actual)} recorded · ${cash(plan.estimated)} in item estimates</p>
        <small>Based on entered prices. Budget stays unchanged.</small>`:''}</div>
      <div>${heading('Assembly table',btn('inv-view','All arrangements','arrangements'))}
      ${plan.arrangements.map(r=>`<div class="inv-line">${focus(r)}<span>${r.completed} of ${r.required} made</span>
        <progress max="${r.required||1}" value="${r.completed}" aria-label="${esc(r.name)} assembled"></progress></div>`).join('')||empty('Create a recipe to plan matching decorations.')}
      ${actions(btn('inv-view','Setup sheets','setup'),btn('inv-view','Packing list','packing'))}</div></div>`;
  }
  function history(r) {
    const expense=budget && byId(data.expenses,r.expense_id);
    return `<div class="inv-entry"><strong>${line(methods[r.method],r.supplier,r.person)}</strong>
      <p>${r.received||0} of ${r.quantity} received ${line(r.damaged&&` · ${r.damaged} damaged`,r.returned&&` · ${r.returned} returned`)}</p>
      <p>${line(r.ordered_on&&'Ordered '+r.ordered_on,r.due_on&&'Due '+r.due_on,r.return_on&&'Return by '+r.return_on,r.return_instructions,r.notes)}</p>
      ${budget && r.cost_cents!=null?cash(r.cost_cents):''}
      ${expense?btn('inv-expense',esc(expense.title),expense.id,'text-button'):''}
      ${actions(r.quantity>(r.received||0)?action('receive','Receive units',r.id):'',controls(r))}</div>`;
  }
  function itemCard(r,shopping) {
    const category=byId(plan.categories,r.category_id)?.name;
    const vendor=byId(data.vendors,r.vendor_id)?.name;
    const quantities=[['Required',r.required],['Owned',r.owned],['Purchased',r.ordered],['Delivered purchases',r.received],
      ['Awaiting delivery',r.awaiting],['On hand',r.available],['Still needed',r.needed]];
    return `<article class="inv-card" id="inv-${esc(r.id)}">
      <div class="inv-title">${thumbnail(r)}<div><small>${line(category,methods[r.method],r.wishlist&&'Wishlist')}</small>
      <h3>${esc(r.name)}</h3>${line(r.supplier,vendor,r.person)} ${r.url?websiteLink(r.url,'Product link'):''}</div></div>
      <dl class="inv-quantities">${quantities.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <p>${line(r.unit&&'Unit · '+r.unit,r.confirmed&&`${r.confirmed} rental or loan confirmed`,`${r.covered} covered`,r.pack&&`${r.totalPackages} packs of ${r.pack} in total`,r.pack&&`${r.packages} packs to get`,r.excess&&`${r.excess} extra after sourcing`,r.allocated&&`${r.allocated} in assemblies`)}</p>
      ${budget?`<p>${r.unit_cents!=null?`${cash(r.unit_cents)} per unit · ${cash(r.estimate)} remaining`:'No unit estimate'} · ${cash(r.actual)} recorded</p>`:''}
      ${r.method==='provided' && r.needed?'<p>Confirm the quantity with your venue or vendor.</p>':''}
      ${shopping && r.notes?`<p>${esc(r.notes)}</p>`:''}
      ${actions(action('acquire',r.method==='buy'?'Record purchase':'Record progress',r.id,''),controls(r,true))}
      <details><summary>Why this quantity? · ${r.acquisitions.length} acquisition records</summary>
        <p>${r.wishlist?'Wishlist quantities excluded':`${r.quantity||0} standalone · ${r.spare||0} spare`}</p>
        ${r.sources.map(s=>`<div>${s.quantity} for ${focus(s)}</div>`).join('')}
        <p>${line(r.description,r.color,r.size,r.tags,r.storage&&'Stored at '+r.storage)}</p>
        <p>${place(r)}</p><p>${line(r.assembly,r.setup,r.handling,r.move_instructions,r.breakdown,r.notes)}</p>
        ${r.acquisitions.filter(a=>!shopping || a.quantity===(a.received||0)).map(history).join('')||(!r.acquisitions.length?empty('No orders or stock recorded yet.'):'')}</details>
      ${shopping?r.acquisitions.filter(a=>a.quantity>(a.received||0)).map(history).join(''):''}</article>`;
  }
  function list() {
    const shopping=state.view==='shopping';
    const {items,choices}=itemList(data,plan,state);
    return `<div class="inv-filters"><div>${input('inventory-search','Search items',state.search,'search','placeholder="Name, color, supplier…"')}</div>
      <div>${select('inv-filter','Filter by',choices,state.filter)}</div>${shopping?exports('shopping','list'):''}</div>
      ${shopping?`<p class="muted">Shows what to get or receive. Choose a filter to include covered items too.</p>
        ${budget?actions(btn('tab-budget','Open Budget'),canEditFeature(data,'budget')?btn('expense-new','Add expense'):''):''}`:
        `<details><summary>Categories · ${plan.categories.length}</summary>${action('new','+ Category','category')}
        ${plan.categories.map(r=>`<div class="inv-line"><span>${r.position||0} · ${esc(r.name)}</span>${actions(controls(r))}</div>`).join('')}</details>`}
      <div class="inv-grid">${items.map(r=>itemCard(r,shopping)).join('')||empty('No matching items. Try another filter or add an item.')}</div>`;
  }
  function arrangements() {
    return `<div class="inv-grid">${plan.arrangements.map(r=>`<article class="inv-card" id="inv-${esc(r.id)}">
      <div class="inv-title">${thumbnail(r)}<div><small>${line(r.person,r.minutes&&`${r.minutes} min each`)}</small><h3>${esc(r.name)}</h3></div></div>
      <p>${esc(r.description)} ${place(r)}</p>
      <p><strong>${r.completed} of ${r.required} assembled</strong> · ${r.remaining} left · ${r.buildable} ready to make</p>
      ${['selected','all'].includes(r.mode)?`<p>${r.mode==='all'?'All included reception tables':'Selected tables'} · ${line(...r.placements.map(p=>p.label))}</p>`:`<p>${r.quantity||0} standalone</p>`}
      ${r.sources.map(s=>`<div>${s.quantity} for ${focus(s)}</div>`).join('')}
      <h4>For each one</h4>${r.components.map(c=>{const t=byId(targets,c.id);return `<div class="inv-line">${focus(t)}
        <span>${c.quantity} ${esc(t.unit==='each'?'':t.unit)} ${c.consumed?'· used up':''}</span></div>`;}).join('')||empty('No components selected.')}
      ${r.missing.length?`<p class="warning">Short to finish · ${line(...r.missing.map(m=>m.name+' × '+m.quantity))}</p>`:''}
      <p>${line(r.assembly,r.setup,r.handling,r.move_instructions,r.notes)}</p>
      ${actions(action('progress','Progress',r.id,''),controls(r,true))}</article>`).join('')||empty('Add an arrangement and choose how many of each item go into one.')}</div>`;
  }
  function logistics() {
    const sub=['packing','setup','returns'];
    const nav=`<div class="actions inv-sub">${sub.map((k,i)=>`<button type="button" class="secondary" aria-pressed="${state.view===k}" data-action="inv-view" data-id="${k}">${['Packing','Setup sheets','Breakdown & returns'][i]}</button>`).join('')}</div>`;
    if(state.view==='setup') return nav+`<div class="inv-filters"><div>${select('inv-scope','Prepare instructions for',inventoryScopes(plan),state.scope)}</div>${print('setup','Print or save PDF')}</div>
      <p class="muted">Preview for helpers · excludes costs and private notes.</p>${inventorySheet(data,plan,'setup',state.scope)}`;
    if(state.view==='returns') return nav+print('breakdown','Print return checklist')+
      (returns.map(r=>`<div class="inv-line"><div><strong>${line(returnName(r),r.breakdown||methods[r.method],r.return_on)}</strong>
        <p>${line(r.supplier,r.return_instructions,r.person,r.move_to||r.location)}</p></div>
        ${actions(edit?action('done',r.done?'✓ Complete · undo':'Mark complete',r.id):r.done?'Complete':'Open',action('edit','Edit',r.id))}</div>`).join('')||empty('Choose a breakdown action on an item or arrangement, or record a rental or loan.'));
    const packed=id=>plan.packing.filter(p=>(p.container_id||'')===id).map(p=>`<div class="inv-line">
      <span>${p.quantity} × ${esc(byId(targets,p.target_id).name)}</span>${actions(action('unpack','Unpack',p.id),controls(p))}</div>`).join('');
    return nav+exports('packing','packing list')+`<div class="inv-columns"><div>${heading('Still to pack',targets.length?action('new','Pack items','packing'):'')}
      ${unpacked.map(r=>`<div class="inv-line">${focus(r)}<span>${r.unpacked} left · ${r.free} available</span>
        ${r.free?action('pack','Pack',r.id):''}</div>`).join('')||empty('Nothing left to pack.')}
      <p class="muted">Completed arrangements travel as one piece. Pack standalone items and backups separately.</p></div>
      <div>${heading('Containers',action('new','+ Container','container'))}${plan.containers.map(c=>`<article class="inv-entry">
        <h4>${line(c.name,statuses[c.status])}</h4><p>${line(c.location,c.person,c.handling)}</p>
        ${actions(action('status','Update status',c.id),controls(c))}${packed(c.id)||empty('Empty container')}</article>`).join('')}
      <h4>Packed loose</h4>${packed('')||empty('You can pack without a container.')}
      ${plan.released.length?`<details><summary>Unpacked previously · ${plan.released.length}</summary>
        ${plan.released.map(p=>`<div class="inv-line">${p.quantity} × ${esc(byId(targets,p.target_id).name)}
        ${actions(action('unpack','Pack again',p.id),controls(p))}</div>`).join('')}</details>`:''}</div></div>`;
  }
  const current=['setup','returns'].includes(state.view)?'packing':state.view;
  const add=current==='arrangements'?action('new','+ Arrangement','arrangement',''):action('new','+ Add item','item','');
  return `<section class="panel inventory" aria-label="Our Inventory">
    <div class="section-head"><div><span class="eyebrow">From first ideas to the last box</span><h2>Our Inventory</h2></div>${add}</div>
    <nav aria-label="Inventory views" class="inv-tabs">${Object.entries(tabs).map(([id,label])=>
      `<button type="button" data-action="inv-view" data-id="${id}" aria-pressed="${current===id}">${label}</button>`).join('')}</nav>
    ${['overview','items','shopping'].includes(current)?receiptWarnings:''}
    ${current==='overview'?overview():current==='packing'?logistics():current==='arrangements'?arrangements():list()}</section>`;
}

export {renderInventory,itemList};
