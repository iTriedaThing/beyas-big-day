import {input,select,escapeHTML as esc} from './ui.js';
import {inventoryPlan,validateInventory} from './inventory.js';
import {inventoryForm} from './inventory-forms.js';
import {renderInventory,itemList} from './inventory-view.js';
import {inventorySheet,inventoryCsv,inventoryScopes} from './inventory-output.js';
import {createPhotoCache} from './photo-cache.js';
import {validatePhoto} from './features.js';

export function inventoryOnlyChange(previousText,snapshot) {
  const {inventory:before,...previous}=JSON.parse(previousText);
  const {inventory:after,...next}=snapshot;
  return Array.isArray(before) && Array.isArray(after) && JSON.stringify(previous)===JSON.stringify(next);
}

export function setupInventory({getData,openForm,operation,reload,photo,archive,openExpense,notify}) {
  const fresh=view=>({view,filter:'',search:'',scope:''});
  let state=fresh('overview'),epoch=0;
  const cache=createPhotoCache(path=>photo(path));
  const row=id=>getData().inventory.find(r=>r.id===id);
  const plan=()=>inventoryPlan(getData());
  function reset() {
    epoch++;
    state=fresh('overview');
    cache.retain(new Set());
    document.querySelector('#inventory-print')?.replaceChildren();
  }
  function retain(data) {
    cache.retain(new Set((data.inventory||[]).map(r=>r.photo_path).filter(Boolean)));
  }
  async function pictures(root) {
    const images=[...root.querySelectorAll('img[data-inventory-photo]:not([src])')];
    await Promise.all(images.map(async image=>{
      try {
        const url=await cache.get(image.dataset.inventoryPhoto);
        if (url && image.isConnected) {
          image.src=url;
          await image.decode();
        }
      } catch {
        if(image.isConnected) image.alt='Picture unavailable';
      }
    }));
  }
  function render() {
    const data=getData();
    if(!Array.isArray(data.inventory)) return '';
    const current=inventoryPlan(data);
    if(state.filter && ['items','shopping'].includes(state.view) &&
      !itemList(data,current,state).choices.some(([id])=>id===state.filter)) state.filter='';
    if(state.scope && !inventoryScopes(current).some(([id])=>id===state.scope)) state.scope='';
    return renderInventory(data,current,state);
  }
  function view(key,filter='') {
    state={...fresh(key),filter};
    const root=document.querySelector('.inventory');
    if(!root) return;
    root.outerHTML=render();
    const next=document.querySelector('.inventory');
    void pictures(next);
    const control=next.querySelector('.inv-sub [aria-pressed=true]')||next.querySelector('.inv-tabs [aria-pressed=true]');
    control.focus({preventScroll:true});
    control.scrollIntoView({block:'nearest'});
  }
  function save(record,changes) {
    const data=getData(), id=record.id||crypto.randomUUID();
    const current=data.inventory.find(r=>r.id===id);
    if(record.id && current?.version!==record.version) throw new Error('This record changed. Reopen it to review the latest version.');
    const candidate={...current,...changes,kind:record.kind,id};
    validateInventory({...data,inventory:[...data.inventory.filter(r=>r.id!==id),candidate]});
    return operation('rpc/save_inventory',{w:data.wedding.id,record_id:id,kind:record.kind,expected:record.version??null,changes});
  }
  function edit(record) {
    const form=inventoryForm(getData(),plan(),record);
    const title={packing:'packed quantity',acquisition:'acquisition',item:'item',category:'category',arrangement:'arrangement',container:'container'};
    openForm((record.id?'Edit ':'Add ')+title[record.kind],form.fields,async f=>{
      const changes=form.changes(f);
      await save(record,changes);
      if(!record.id && ['item','arrangement'].includes(record.kind)) state=fresh(record.kind+'s');
    });
    form.bind(document.querySelector('#fields'));
  }
  function progress(id,key) {
    const r=row(id),assembly=key==='completed';
    const target=assembly?plan().arrangements.find(a=>a.id===id):r;
    const records=assembly?[]:getData().inventory.filter(a=>a.item_id===r.item_id);
    const title=records.length>1?`${r.name} · Record ${records.indexOf(r)+1}`:r.name;
    const hint=assembly?`${target.required} required · enough free materials for ${target.buildable} more. Unpack first to release packed assemblies.`:
      `${r.received||0} of ${r.quantity} received. Enter the total across all deliveries, including this one.`;
    const fill=assembly?'':`<button type="button" class="secondary" id="inv-fill">Receive all (${r.quantity})</button>`;
    openForm(title,`<p>${hint}</p>`+input(key,assembly?'Total completed':'Total received',r[key]||0,'number',
      `required min="0" step="${assembly?1:0.001}" max="${assembly?1000000000:r.quantity}"`)+fill,f=>save(r,{[key]:Number(f[key])}));
    if(!assembly) document.querySelector('#inv-fill').addEventListener('click',()=>{
      document.querySelector('#f-received').value=r.quantity;
    });
  }
  function attach(id) {
    const r=row(id),w=getData().wedding.id,revision=epoch;
    let uploaded;
    openForm('Reference photo · '+r.name,input('file','JPEG, PNG or WebP · up to 5 MB','','file','accept="image/jpeg,image/png,image/webp"')
      +(r.photo_path?'<label class="check-label"><input type="checkbox" name="remove"> Remove current photo</label>':''),async f=>{
      if(f.remove) return save(r,{photo_path:null});
      if(!uploaded) {
        const file=f.file,ext=validatePhoto(file);
        const path=`${w}/${r.id}/${crypto.randomUUID()}.${ext}`;
        await photo(path,file);
        if(revision!==epoch) return;
        uploaded=path;
        document.querySelector('#f-file').disabled=true;
      }
      return save(r,{photo_path:uploaded});
    });
  }
  function showPicture(id) {
    const r=row(id);
    openForm(r.name,`<img class="inv-reference" data-inventory-photo="${esc(r.photo_path)}" alt="${esc(r.name)}">`,()=>{});
    document.querySelector('#save').hidden=true;
    void pictures(document.querySelector('#fields'));
  }
  async function print(type) {
    const root=document.querySelector('#inventory-print'),data=getData(),p=plan(),revision=epoch;
    root.innerHTML=inventorySheet(data,p,type,state.scope,itemList(data,p,state).items);
    await pictures(root);
    if(revision!==epoch || data!==getData()) {
      root.replaceChildren();
      return notify('The plan changed. Review the sheet and print again.');
    }
    document.body.classList.add('printing-inventory');
    try { window.print(); }
    finally { document.body.classList.remove('printing-inventory'); root.replaceChildren(); }
  }
  function download(type) {
    const p=plan();
    const csv=inventoryCsv(p,type,itemList(getData(),p,state).items);
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    a.download='wedding-'+type+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  const actions={
    'inv-view':view,'inv-new':kind=>edit({kind}),'inv-edit':id=>edit(row(id)),
    'inv-delete':archive,'inv-photo':attach,'inv-picture':showPicture,
    'inv-print':print,'inv-export':download,'inv-expense':openExpense,
    'inv-focus':id=>{
      view(row(id).kind==='item'?'items':'arrangements');
      const card=document.getElementById('inv-'+id);
      card.tabIndex=-1;
      card.focus({preventScroll:true});
      card.scrollIntoView({block:'start'});
    },
    'inv-acquire':id=>{
      const r=plan().items.find(i=>i.id===id);
      edit({kind:'acquisition',item_id:id,method:r.method||'buy',quantity:r.suggested||1,supplier:r.supplier});
    },
    'inv-receive':id=>progress(id,'received'),
    'inv-progress':id=>progress(id,'completed'),
    'inv-pack':id=>{
      const p=plan();
      edit({kind:'packing',target_id:id,quantity:[...p.items,...p.arrangements].find(r=>r.id===id).packNow});
    },
    'inv-unpack':async id=>{const r=row(id);await save(r,{released:!r.released});await reload();},
    'inv-done':async id=>{const r=row(id);await save(r,{done:!r.done});await reload();},
    'inv-status':id=>{
      const r=row(id);
      openForm(r.name,select('status','Progress',[['packing','Packing'],['ready','Ready'],['loaded','Loaded'],['delivered','Delivered']],r.status),
        f=>save(r,{status:f.status}));
    }
  };
  function filter(control) {
    const key={'f-inv-filter':'filter','f-inventory-search':'search','f-inv-scope':'scope'}[control.id];
    if(!key) return;
    state[key]=control.value;
    // Leave the actual inputs mounted so typing and mobile keyboards stay uninterrupted.
    const template=document.createElement('template');
    template.innerHTML=renderInventory(getData(),plan(),state);
    const selector=key==='scope'?'.inventory .inventory-sheet':'#inv-results';
    const results=template.content.querySelector(selector);
    document.querySelector(selector).replaceWith(results);
    void pictures(results);
    if(key!=='scope') {
      document.querySelector('#inv-count').textContent=template.content.querySelector('#inv-count').textContent;
      document.querySelector('#inv-clear').hidden=template.content.querySelector('#inv-clear').hidden;
    }
  }
  return {actions,render,filter,pictures,reset,retain};
}
