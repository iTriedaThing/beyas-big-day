import {plannerFeatures} from './permissions.js';
import {select,escapeHTML} from './ui.js';

const choices=[['none','No access'],['view','View'],['edit','Edit'],['delete','Delete'],['manage','Manage']];
const savedKey='local-planner-grants';
const defaults={vendors:'view'};

export function installShortcuts(signIn) {
  const main=document.querySelector('#main');
  function mount(){
    const login=main.querySelector('#login');
    if(!login || main.querySelector('#demo-login')) return;
    const grants=JSON.parse(sessionStorage.getItem(savedKey) || 'null') ?? defaults;
    const panel=document.createElement('section');
    panel.id='demo-login';
    panel.className='panel';
    panel.innerHTML=`<p class="eyebrow">Local development</p>
      <h1>${escapeHTML(document.querySelector('#demo-name').textContent)}</h1>
      <p>Try the planner with fictional records. Sign out to change roles.</p>
      <button type="button" id="demo-owner">Open as owner</button>
      <details><summary>Restricted member permissions</summary>
        <p>Each level includes the ones below it. Manage also lets you test delegation.</p>
        <form id="demo-grants">
          <div class="demo-grid">${plannerFeatures.map(([id,label])=>
            '<div>'+select(id,escapeHTML(label),choices,grants[id] ?? 'none')+'</div>').join('')}</div>
          <div class="actions"><button>Open as restricted member</button>
          <button type="button" class="secondary" id="demo-clear">Clear all</button></div>
        </form>
      </details>
      <p role="alert"></p>`;
    const manual=document.createElement('details');
    manual.innerHTML='<summary>Test the regular sign-in form</summary>';
    const original=login.closest('.login');
    original.replaceWith(panel);
    manual.append(original);
    panel.append(manual);
    const form=panel.querySelector('form');
    async function open(member){
      const selected=member ? Object.fromEntries([...new FormData(form)].filter(([,level])=>level!=='none')) : null;
      if(member) sessionStorage.setItem(savedKey,JSON.stringify(selected));
      const buttons=panel.querySelectorAll('button');
      buttons.forEach(button=>button.disabled=true);
      try { await signIn(selected); }
      catch(error){ panel.querySelector('[role=alert]').textContent=error.message; }
      finally { buttons.forEach(button=>button.disabled=false); }
    }
    panel.querySelector('#demo-owner').onclick=()=>open(false);
    panel.querySelector('#demo-clear').onclick=()=>{
      for(const field of form.querySelectorAll('select')) field.value='none';
    };
    form.onsubmit=event=>{event.preventDefault();void open(true);};
  }
  new MutationObserver(mount).observe(main,{childList:true});
  mount();
}
