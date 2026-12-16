import {escapeHTML as esc,button as btn,input,select} from './ui.js';
import {renderArchive} from './archive.js';
import {guestSummary,taskSummary,taskDueDate,TASK_WINDOWS,DIETARY_FLAGS} from './planner.js';
import {hasGuestSelections,matchesGuestSelections,renderGuestFilters,renderClearGuestFilters} from './guest-filters.js';
import {menuChoiceCourses,menuService} from './menu.js';

export const displayDate = date => date ? new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(`${date}T00:00:00Z`)) : 'Date to come';
const guestName = guest => guest.name || 'Unnamed companion';
const progress = (value,total,label) => `<progress value="${value}" max="${Math.max(1,total)}" aria-label="${esc(label)}"></progress>`;
function ring(parts,total,label) {
  let offset=0;
  return `<svg viewBox="0 0 42 42" class="summary-ring" role="img" aria-label="${esc(label)}"><circle cx="21" cy="21" r="15.915494" fill="none" stroke="var(--lavender)" stroke-width="4"/>${parts.map(([value,color])=>{
    const percent=total?value/total*100:0;
    const circle=`<circle cx="21" cy="21" r="15.915494" fill="none" stroke="${color}" stroke-width="4" stroke-dasharray="${percent} ${100-percent}" stroke-dashoffset="${-offset}" transform="rotate(-90 21 21)"/>`;
    offset+=percent;return circle;
  }).join('')}</svg>`;
}
export function renderSpendingBreakdown(totals,fmt) {
  if (totals.paid <= 0 || totals.categories.some(c => c.paid < 0)) return '<p class="muted">A percentage chart needs positive net spending with no category credits. Exact amounts are in the category table below.</p>';
  const colors = ['green','plum','sage','purple','ink'];
  const categories = totals.categories.filter(c => c.paid > 0);
  let offset = 0;
  const circles = categories.map((c,i) => {
    const share = c.paid / totals.paid * 100;
    // Leave a visible seam even for identical colors. Keep small slices and a lone full ring intact.
    const inset = categories.length > 1 ? Math.min(.4,share/8) : 0;
    const length = share - 2*inset;
    const start = offset + inset;
    offset += share;
    return `<circle cx="21" cy="21" r="16" pathLength="100" fill="none" stroke="var(--${colors[i % colors.length]})" stroke-width="8" stroke-dasharray="${length} 100" transform="rotate(${start*3.6-90} 21 21)"/>`;
  }).join('');
  const items = categories.map(c => `<li>${esc(c.name)}: ${fmt(c.paid)} (${(100 * c.paid / totals.paid).toFixed(1)}%)</li>`).join('');
  return `<div class="breakdown"><svg class="donut" viewBox="0 0 42 42" role="img" aria-label="Category shares of payments net of refunds; amounts and percentages listed alongside">${circles}</svg><div><small>Clockwise from the top</small><ol>${items}</ol></div></div>`;
}

export function plannerOverview(data,today,{showGuests=true,showChecklist=true}={}) {
  if (!showGuests && !showChecklist) return '';
  const guests=guestSummary(data.invitations,data.guests), tasks=taskSummary(data.tasks,data.wedding.wedding_date,today);
  return `<section class="planning-glance" aria-label="Your wedding at a glance">
    ${showGuests?`<article class="glance-card"><span class="eyebrow">OUR FAVORITE PEOPLE</span><div class="glance-value">${data.planner_ready?guests.yes:'—'} <span>attending</span></div><p>${guests.pending} awaiting a reply · ${guests.invited} invited seats</p>${btn('tab-guests','Open guest list →','','text-button')}</article>`:''}
    ${showChecklist?`<article class="glance-card"><span class="eyebrow">ONE THING AT A TIME</span><div class="glance-value">${tasks.done}<span> / ${tasks.total} tasks complete</span></div>${progress(tasks.done,tasks.total,'Checklist completion')}<p>${tasks.upcoming[0]?`Next: ${esc(tasks.upcoming[0].title)}`:'Your plans, a little more together.'}</p>${btn('tab-planning','Open checklist →','','text-button')}</article>`:''}
  </section>`;
}
const waiting = () => `<section class="panel empty-state"><span class="empty-mark">✦</span><h2>A little more planning, coming together.</h2><p>These shared planning features are being prepared. Your budget is ready to use.</p>${btn('tab-budget','Back to budget')}</section>`;
const receptionTables = data => data.seating_ready ? data.seating_units.filter(u=>u.event==='reception') : [];
export function renderGuestHouseholds(data,filters,{readOnly=false,canDelete=!readOnly,canEditSeating=true,canEditMenu=true}={}) {
  const showMeals = data.menu_ready && canEditMenu && (menuService(data).style !== 'buffet' || menuChoiceCourses(data).length > 0);
  const search=filters.search.trim().toLocaleLowerCase();
  const table=receptionTables(data).find(u=>u.id===filters.table);
  const selections=hasGuestSelections(filters);
  const cards=data.invitations.map(invitation=>{
    const all=data.guests.filter(g=>g.invitation_id===invitation.id);
    const matchesHousehold=[invitation.household_name,invitation.contact_email,invitation.phone].some(value=>value.toLocaleLowerCase().includes(search));
    if(filters.view==='active'&&invitation.archived)return '';
    let guests=all.filter(g=>filters.view==='all'||(filters.view==='archived'?(invitation.archived||g.archived):!g.archived));
    guests=guests.filter(g=>matchesGuestSelections(g,filters)
      &&(!table||g.meal_table===table.label)
      &&(!search||matchesHousehold||guestName(g).toLocaleLowerCase().includes(search)));
    if(!guests.length&&(filters.view==='archived'||selections||table||search&&!matchesHousehold))return '';
    return `<article class="household-card ${invitation.archived?'is-archived':''}"><div class="household-head"><div><span class="eyebrow">ONE INVITATION · ${all.filter(g=>!g.archived).length} SEATS</span><h3>${esc(invitation.household_name)}</h3><p class="muted">${esc([invitation.contact_email,invitation.phone].filter(Boolean).join(' · ')||'Contact details still to come')}</p></div>${readOnly?'':`<div class="actions">${!invitation.archived?btn('guest-new','+ Guest',invitation.id):''}${btn('household-edit','Edit household',invitation.id)}${data.archive_ready?'':btn('household-archive',invitation.archived?'Restore':'Archive',invitation.id)}${canDelete&&data.feedback_ready?btn('household-delete','Delete',invitation.id):''}</div>`}</div>
      <div class="mailing-strip"><span class="${invitation.save_the_date_sent_on?'sent':''}">${invitation.save_the_date_sent_on?'✓':'○'} Save-the-date ${invitation.save_the_date_sent_on?esc(displayDate(invitation.save_the_date_sent_on)):'not sent'}</span><span class="${invitation.invitation_sent_on?'sent':''}">${invitation.invitation_sent_on?'✓':'○'} Invitation ${invitation.invitation_sent_on?esc(displayDate(invitation.invitation_sent_on)):'not sent'}</span></div>
      ${invitation.mailing_address?`<details class="contact-details"><summary>Mailing address & notes</summary><p class="preline">${esc(invitation.mailing_address)}</p><p class="preline">${esc(invitation.notes)}</p></details>`:invitation.notes?`<p class="preline muted">${esc(invitation.notes)}</p>`:''}
      <div class="guest-list">${guests.map(g=>guestRow(g,invitation.archived,data,readOnly,canDelete,canEditSeating,showMeals)).join('')||'<p class="muted">No active guests in this household.</p>'}</div></article>`;
  }).filter(Boolean);
  return cards.join('')||`<section class="panel empty-state"><span class="empty-mark">♡</span><h3>${data.invitations.length?'No matches just yet.':'Start with someone you love.'}</h3><p>${data.invitations.length?'Try a different search or filter.':readOnly?'There are no households on the guest list yet.':'Add a household and give each person their own seat and reply.'}</p>${readOnly?'':btn('household-new','Add your first household','','')}</section>`;
}

export function renderGuests(data,filters,options={}) {
  if(!data.planner_ready)return waiting();
  const {readOnly=false}=options;
  const s=guestSummary(data.invitations,data.guests);
  const tables=receptionTables(data);
  return `<section class="page-heading"><div><span class="eyebrow">A CELEBRATION FULL OF YOUR PEOPLE</span><h2>The guest list</h2><p>One household, one invitation. A reply for every person.</p></div><div class="actions">${!readOnly&&data.guest_import_ready?btn('guests-import','Import guest CSV'):''}${btn('guests-export','Export guest CSV')}${readOnly?'':btn('household-new','+ Add household','','')}</div></section>
    <div class="cards guest-metrics"><article class="card"><span>Invited seats</span><strong class="amount">${s.invited}</strong><small>${s.households} household${s.households===1?'':'s'}</small></article><article class="card"><span>Joyfully attending</span><strong class="amount good">${s.yes}</strong><small>${s.invited?Math.round(s.yes/s.invited*100):0}% of invited guests</small></article><article class="card"><span>Awaiting a reply</span><strong class="amount purple">${s.pending}</strong><small>A little follow-up goes a long way</small></article><article class="card"><span>Unable to attend</span><strong class="amount">${s.no}</strong><small>Counted individually, too</small></article></div>
    <div class="twocol"><section class="panel rsvp-panel"><div>${ring([[s.yes,'var(--green)'],[s.pending,'var(--lilac)'],[s.no,'var(--chart-neutral)']],s.invited,`${s.yes} attending, ${s.pending} pending, ${s.no} declined`)}<div class="ring-center"><strong>${s.yes}</strong><span>YES</span></div></div><div><span class="eyebrow">THE REPLIES ARE COMING IN</span><h3>Who’s joining you?</h3><ul class="chart-key"><li><span class="key-dot green"></span>${s.yes} attending</li><li><span class="key-dot lilac"></span>${s.pending} pending</li><li><span class="key-dot silver"></span>${s.no} declined</li></ul><p class="muted">Planning headcount: ${data.wedding.planning_headcount??'not set'} ${readOnly||data.shared?'':btn('settings','Set count','','text-button')}</p></div></section>
    <section class="panel mailing-panel"><span class="eyebrow">FROM YOUR HOME TO THEIRS</span><h3>Happy mail</h3><div><p><strong>${s.saveDatesSent} / ${s.households}</strong> save-the-dates sent <small>${s.households-s.saveDatesSent} still to send</small></p>${progress(s.saveDatesSent,s.households,'Save-the-dates sent')}</div><div><p><strong>${s.invitationsSent} / ${s.households}</strong> invitations sent <small>${s.households-s.invitationsSent} still to send</small></p>${progress(s.invitationsSent,s.households,'Invitations sent')}</div></section></div>
    <section class="panel" aria-label="Filter guests">
      <div class="guest-filters">
        <div>${input('guest-search','Find your people',filters.search,'search','placeholder="Search guest or household…"')}</div>
        ${renderGuestFilters('guests',filters)}
        ${tables.length?'<div>'+select('guest-table','Reception table',[['','All tables'],...tables.map(u=>[u.id,u.label])],filters.table)+'</div>':''}
        ${data.archive_ready?'':'<div>'+select('guest-view','Show',[['active','Active'],['archived','Archived'],['all','All records']],filters.view)+'</div>'}
      </div>
      ${renderClearGuestFilters('guests',filters)}
    </section>
    <div class="households" id="guest-results">${renderGuestHouseholds(data,filters,options)}</div>
    <section class="panel"><span class="eyebrow">A PLACE FOR EVERYONE AT THE TABLE</span><h3>Dietary requests</h3><p>${s.dietaryGuests} attending guests have a recorded request. A person with two restrictions still counts as one diner.</p><div class="dietary-counts">${s.dietary.map(d=>`<span class="dietary-count"><strong>${d.count}</strong>${d.label}</span>`).join('')}</div><p class="muted">Keep guest requests and your caterer’s confirmation separate in each guest’s details.</p></section>`;
}
function guestRow(g,householdArchived,data,readOnly,canDelete,canEditSeating,showMeals) {
  const name=esc(guestName(g));
  const active = !g.archived && !householdArchived;
  const seating = data.seating_ready && canEditSeating && active && g.rsvp!=='no'
    ? btn('guest-seating',esc(g.meal_table || 'Assign reception table'),g.id) : '';
  const meals = showMeals && active && g.rsvp==='yes'
    ? btn('menu-meal','Choose meals',g.id) : '';
  // Menu and Seating own these shortcuts. Guest Edit only controls guest writes.
  const actions = seating+meals+(readOnly?'':btn('guest-edit','Edit',g.id)
    +(data.archive_ready?'':btn('guest-archive',g.archived?'Restore':'Archive',g.id))
    +(canDelete&&data.feedback_ready?btn('guest-delete','Delete',g.id):''));
  return `<div class="guest-row ${g.archived?'is-archived':''}">
    <div class="guest-person"><span class="person-avatar" aria-hidden="true">${esc((g.name||'+').slice(0,1).toUpperCase())}</span><strong title="${name}">${name}</strong></div>
    ${actions?`<div class="actions guest-actions">${actions}</div>`:''}
    <div class="guest-tags">${data.feedback_ready?`<span class="badge">From ${esc(data.members.find(m=>m.user_id===g.invited_by)?.display_name||'Together / unspecified')}</span>`:''}${g.tag?`<span class="badge">${esc(g.tag)}</span>`:''}${g.is_companion?'<span class="muted">Companion</span>':''}${g.gift_received?'<span class="gift-badge">Gift received</span>':''}${data.shared&&g.meal_table&&!seating?`<span class="badge">${esc(g.meal_table)}</span>`:''}${g.archived?'<span class="badge">Archived</span>':''}</div>
    ${readOnly?`<p>RSVP · ${{yes:'Attending',pending:'Pending',no:'Declined'}[g.rsvp]}</p>`:`<div class="rsvp-controls" role="group" aria-label="${name} RSVP">${[['yes','Attending'],['pending','Pending'],['no','Declined']].map(([value,label])=>`<button type="button" class="rsvp-option ${g.rsvp===value?'selected '+value:''}" data-action="guest-rsvp" data-id="${g.id}" data-value="${value}" aria-pressed="${g.rsvp===value}" ${g.archived||householdArchived?'disabled':''}>${label}</button>`).join('')}</div>`}
    ${(g.dietary_flags||[]).length||g.dietary_notes||g.caterer_confirmation?`<div class="guest-dietary"><span>${(g.dietary_flags||[]).map(id=>esc(DIETARY_FLAGS.find(d=>d[0]===id)?.[1]||id)).join(' · ')}</span>${g.dietary_notes?`<p>${esc(g.dietary_notes)}</p>`:''}${g.caterer_confirmation?`<p class="good">Caterer: ${esc(g.caterer_confirmation)}</p>`:''}</div>`:''}</div>`;
}
export function renderPlanning(data,filter,today,{readOnly=false,canDelete=!readOnly}={}) {
  if(!data.planner_ready)return waiting();
  const summary=taskSummary(data.tasks,data.wedding.wedding_date,today);
  const tasks=data.tasks.filter(t=>filter==='archived'?t.archived:!t.archived&&(filter==='all'||(filter==='done'?t.completed:!t.completed)));
  return `<section class="page-heading"><div><span class="eyebrow">BIG DREAMS, LITTLE NEXT STEPS</span><h2>Your road to “I do”</h2><p>A shared checklist. A little less to hold in your heads.</p></div><div class="actions">${readOnly?'':btn('dj-songs','DJ songs')+btn('tasks-seed','Add starter checklist')+btn('task-new','+ Add task','','')}</div></section>
    <section class="checklist-hero"><div class="checklist-progress">${ring([[summary.done,'var(--green)']],summary.total,`${summary.done} of ${summary.total} tasks completed`)}<div class="ring-center"><strong>${summary.percent}%</strong><span>COMPLETE</span></div></div><div><span class="eyebrow">LOOK HOW FAR YOU’VE COME</span><h3>${summary.done} little victories.<br>${summary.total-summary.done} next steps.</h3><p>${data.wedding.wedding_date?`Planning for ${displayDate(data.wedding.wedding_date)}. Relative deadlines move when your date changes; fixed dates stay put.`:'No date yet? You can still plan. Set a wedding date to activate relative deadlines.'}</p>${data.shared?'':btn('settings',data.wedding.wedding_date?'Edit wedding date':'Set wedding date','','text-button')}</div><div class="checklist-next"><span class="eyebrow">NEXT ON YOUR LIST</span>${summary.upcoming.slice(0,3).map(t=>`<p><strong>${esc(t.title)}</strong><small class="${t.effective_due<today?'warning':''}">${displayDate(t.effective_due)}${t.effective_due<today?' · overdue':''}</small></p>`).join('')||'<p>Good things start with a small first step.</p>'}</div></section>
    <div class="section-head task-toolbar"><div class="filter-tabs" role="group" aria-label="Filter tasks">${[['all','All tasks'],['open','To do'],['done','Completed'],['archived','Archived']].filter(([id])=>id!=='archived'||!data.archive_ready||Array.isArray(data.archive_entries)).map(([id,label])=>`<button type="button" class="secondary" data-action="task-filter" data-id="${id}" aria-pressed="${filter===id}">${label}</button>`).join('')}</div><small>${summary.overdue?`${summary.overdue} overdue · `:''}${summary.total} active tasks</small></div>
    <div class="task-windows">${filter==='archived' && data.archive_ready ? renderArchive(data,'tasks') : TASK_WINDOWS.map(w=>{
      const items=tasks.filter(t=>t.planning_window===w.id);if(!items.length)return '';
      const count=summary.windows.find(g=>g.id===w.id);
      return `<details class="task-window" open><summary><span>${w.label}</span><span class="window-count">${count.done}/${count.total}</span></summary><div>${items.map(t=>taskRow(t,data,today,readOnly,canDelete)).join('')}</div></details>`;
    }).join('')||`<section class="panel empty-state"><span class="empty-mark">✦</span><h3>${data.tasks.length?'All clear in this view.':'Make room for the happy parts.'}</h3><p>${data.tasks.length?'Switch filters to see the rest of your plan.':'Add our editable starter checklist, or begin with a task of your own.'}</p>${readOnly?'':btn('tasks-seed','Start our wedding checklist','','')}</section>`}</div>`;
}
function taskRow(task,data,today,readOnly,canDelete) {
  const due=taskDueDate(task,data.wedding.wedding_date),assignee=data.members.find(m=>m.user_id===task.assignee_id)?.display_name;
  return `<article class="task-row ${task.completed?'is-complete':''}">${readOnly?`<span aria-label="${task.completed?'Completed':'Open'}">${task.completed?'✓':'○'}</span>`:`<button type="button" class="task-check" data-action="task-toggle" data-id="${task.id}" aria-label="${esc(`${task.completed?'Reopen':'Complete'} ${task.title}`)}" aria-pressed="${task.completed}" ${task.archived?'disabled':''}>${task.completed?'✓':'<span aria-hidden="true">○</span>'}</button>`}<div class="task-copy"><strong>${esc(task.title)}</strong><p>${due?`<span class="${!task.completed&&due<today?'warning':''}">${displayDate(due)}${task.due_date?' · fixed date':''}</span>`:'Date follows your wedding day'}${assignee?` · ${esc(assignee)}`:''}</p>${task.notes?`<small class="preline">${esc(task.notes)}</small>`:''}</div><div class="actions">${readOnly?'':btn('task-edit','Edit',task.id)}${canDelete&&!data.shared?btn('task-archive',task.archived?'Restore':'Archive',task.id):''}${canDelete&&data.feedback_ready?btn('task-delete','Delete',task.id):''}</div></article>`;
}
