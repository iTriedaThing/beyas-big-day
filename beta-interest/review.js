const $=id=>document.getElementById(id);
const names={pending:'Needs review',approved:'Approved',waitlisted:'Waitlisted',declined:'Declined',invited:'Invited'};
const labels={pending:'Reopen',approved:'Approve',waitlisted:'Waitlist',declined:'Decline',invited:'Mark invited'};
const date=s=>new Date(s.replace(' ','T')+'Z').toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const badge=r=>el('span',names[r.review_status],'badge '+r.review_status);
let records=[],selected,change;
function el(tag,text,css){
  const node=document.createElement(tag);
  node.textContent=text;
  if(css)node.className=css;
  return node;
}
function draw(){
  const term=$('search').value.trim().toLowerCase();
  const list=records.filter(r=>r.email.includes(term)&&(!$('filter').value||r.review_status===$('filter').value));
  const current=list.find(r=>r.id===selected)||list[0];
  selected=current?.id;
  $('total').textContent=list.length+' of '+records.length+' applications';
  $('rows').replaceChildren();
  for(const row of list){
    const button=el('button',row.email);
    button.setAttribute('aria-pressed',String(row===current));
    const meta=el('span','','top');
    meta.append(badge(row),el('small',date(row.requested_at)));
    button.append(meta);
    button.onclick=()=>{
      selected=row.id;
      $('notice').textContent='';
      draw();
      $('detail').focus();
    };
    $('rows').append(button);
  }
  const panel=$('detail');
  panel.replaceChildren();
  if(!records.length){
    panel.append(el('h2','No applications yet'),el('p','New applications will appear here after requests open.','help'));
    return;
  }
  if(!current){
    panel.append(el('h2','No matches'),el('p','Try another email or review status.','help'));
    return;
  }
  const top=el('div','','top');
  top.append(badge(current),el('small','Received '+date(current.requested_at)));
  panel.append(top,el('h2',current.email));
  for(const [prompt,value] of [['What little ritual makes an ordinary day feel like yours?',current.ritual],
    ['Your friends walk into your wedding and say, “That’s so you two!” What did they spot?',current.detail]]){
    panel.append(el('h3',prompt),el('p',value||'Skipped',value?'answer':''));
  }
  const outcome=sent=>sent?'accepted by Resend':current.attempts?'check delivery':'pending';
  panel.append(el('p','Receipt '+outcome(current.acknowledged)+' · Reviewer notice '+outcome(current.notified),'mail'));
  if(current.review_status==='approved'){
    panel.append(el('p','For a real applicant, check for an existing invite first. In the planner choose Weddings & invitations → Invite someone → New beta wedding. Mark invited only after confirming the invitation.','help'));
  }
  if(current.review_status==='invited'){
    panel.append(el('p','Manually marked invited. Check acceptance in the planner.','help'));
  }
  if(current.reviewed_at)panel.append(el('small','Last updated '+date(current.reviewed_at)));
  const actions=el('div','','actions');
  for(const to of current.actions){
    const control=el('button',labels[to],['approved','invited'].includes(to)?'primary':'');
    control.onclick=()=>{
      change={id:current.id,revision:current.revision,from:current.review_status,to};
      $('confirm-title').textContent=labels[to]+' this application?';
      $('consequence').textContent=current.email+' will move to “'+names[to]+'”. This only updates the review list. No invitation, account or email will be created.';
      $('save').textContent=labels[to];
      $('confirm').showModal();
    };
    actions.append(control);
  }
  panel.append(actions);
}
// Only fetch our own API. An expired Access session must never forward a decision.
const readOptions={redirect:'error',mode:'same-origin',cache:'no-store',headers:{'X-Review-Request':'1'}};
let version=0;
function clearPrivateView(){
  version++;
  records=[];
  selected=change=undefined;
  $('confirm').close();
  $('consequence').textContent='';
  $('search').value='';
  $('rows').replaceChildren();
  $('detail').replaceChildren();
  $('total').textContent='Refresh to view applications';
  $('notice').textContent='';
}
window.addEventListener('pagehide',clearPrivateView);
window.addEventListener('pageshow',event=>{if(event.persisted)load();});

async function load(message=''){
  const token=++version;
  try{
    const res=await fetch('/reviews',readOptions);
    if(!res.ok)throw Error();
    const rows=await res.json();
    if(token!==version)return;
    records=rows;
    draw();
    $('notice').textContent=message;
  }catch{
    if(token!==version)return;
    clearPrivateView();
    $('notice').textContent='Couldn’t load applications. Reload the page to check your sign-in and try again.';
  }
}
$('filter').onchange=$('search').oninput=()=>{draw();$('notice').textContent=''};
$('refresh').onclick=()=>load('List refreshed.');
$('cancel').onclick=()=>$('confirm').close();
$('save').onclick=async()=>{
  const decision=change;
  $('save').disabled=true;
  try{
    const res=await fetch('/reviews',{...readOptions,method:'POST',headers:{...readOptions.headers,'Content-Type':'application/json'},body:JSON.stringify(decision)});
    if(res.status===409)await load('This application changed. Review it again before deciding.');
    else if(res.ok)await load('Saved as '+names[decision.to]+'.');
    else throw Error();
  }catch{await load('Couldn’t confirm the change. Check the current status.');}
  finally{
    $('save').disabled=false;
    $('confirm').close();
    $('detail').focus();
  }
};
load();
