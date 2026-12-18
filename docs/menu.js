import {cents,MAX_CENTS,money,csv} from './budget.js';
import {escapeHTML as esc,button as btn,select,input} from './ui.js';

export const PRICE_BASES=[['fixed','Fixed dish / package total'],['per_person','Per planning guest (shared / buffet)'],['per_choice','Per confirmed guest choosing this dish'],['per_quantity','Unit price × planned quantity']];
export const MENU_SERVICE_STYLES = [['plated','Plated dinner'],['buffet','Buffet']];

export function menuService(data) {
  const savedStyle = data.wedding?.menu_service_style;
  const buffet = savedStyle === 'buffet';
  return {
    ready: MENU_SERVICE_STYLES.some(([id]) => id === savedStyle),
    style: buffet ? 'buffet' : 'plated',
    group: buffet ? 'section' : 'course',
    groupLabel: buffet ? 'Section' : 'Course',
    newGroupOffersChoices: !buffet
  };
}

export function menuDiners(data) {
  const households = new Set((data.invitations || []).filter(i => !i.deleted && !i.archived).map(i => i.id));
  return (data.guests || []).filter(g => !g.deleted && !g.archived && g.rsvp === 'yes' && households.has(g.invitation_id));
}
export function menuCourses(data) {
  return (data.menu_courses || []).filter(c => !c.deleted)
    .sort((a,b) => a.sort_order-b.sort_order || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
export const menuChoiceCourses = data => menuCourses(data).filter(course => course.choices_offered);

export function activeDishes(data, courses = menuCourses(data)) {
  const courseIds = new Set(courses.map(c => c.id));
  return (data.menu_options || []).filter(dish => !dish.deleted && courseIds.has(dish.course_id));
}

function resolveMeal(record, dish) {
  const option = dish?.selected && dish.course_id === record?.course_id ? dish : undefined;
  return {record, option, status: option ? 'chosen' : record?.option_id ? 'review' : 'pending'};
}
export function guestMeal(data, guestId, courseId) {
  const record = (data.guest_meals || []).find(m => !m.deleted && m.guest_id === guestId && m.course_id === courseId);
  return resolveMeal(record, activeDishes(data).find(dish => dish.id === record?.option_id));
}

// One snapshot serves the dish cards, estimate and manifest during a render.
function planMenu(data) {
  const courses = menuCourses(data), dishes = activeDishes(data, courses), diners = menuDiners(data);
  const dinerIds = new Set(diners.map(guest => guest.id));
  const dishById = new Map(dishes.map(dish => [dish.id, dish]));
  const mealsByCourse = new Map(courses.map(course => [course.id, new Map()]));
  const counts = new Map();
  for (const record of data.guest_meals || []) {
    if (record.deleted || !dinerIds.has(record.guest_id)) continue;
    const meal = resolveMeal(record, dishById.get(record.option_id));
    mealsByCourse.get(record.course_id)?.set(record.guest_id, meal);
    if (meal.option) counts.set(meal.option.id, (counts.get(meal.option.id) || 0) + 1);
  }
  // Shared dishes are served to every confirmed diner without individual meal records.
  const sharedCourses = new Set(courses.filter(course => !course.choices_offered).map(course => course.id));
  for (const dish of dishes) {
    if (dish.selected && sharedCourses.has(dish.course_id)) counts.set(dish.id, diners.length);
  }
  return {courses, dishes, diners, mealsByCourse, counts};
}
export function dishCount(data, id) {
  return planMenu(data).counts.get(id) || 0;
}
export function dishCost(data, dish, counts) {
  if (dish.unit_cents === null) return null;
  let quantity;
  switch (dish.pricing_basis) {
    case 'fixed': quantity = 1; break;
    case 'per_quantity': quantity = dish.quantity; break;
    case 'per_person': quantity = data.wedding.planning_headcount; break;
    case 'per_choice': quantity = counts ? counts.get(dish.id) || 0 : dishCount(data, dish.id); break;
  }
  return quantity == null ? null : dish.unit_cents * quantity;
}
export function menuEstimate(data, plan = planMenu(data)) {
  const dishes = plan.dishes.filter(dish => dish.selected);
  const choiceCourses = new Set(dishes.filter(dish => dish.pricing_basis === 'per_choice').map(dish => dish.course_id));
  const pending = [...choiceCourses].some(id => plan.diners.some(g => !plan.mealsByCourse.get(id).get(g.id)?.option));
  const costs = dishes.map(dish => dishCost(data, dish, plan.counts));
  const known = costs.reduce((sum, cost) => sum + (cost ?? 0), 0);
  const overflow = known > MAX_CENTS;
  return {cents: !dishes.length || pending || costs.includes(null) || overflow ? null : known,
    known_cents: known, selected: dishes.length, overflow};
}
export function menuOptionRecord(fields) {
  const name=String(fields.name||'').trim(),unit=String(fields.unit||'').trim(),notes=String(fields.notes||'');
  if(!name||name.length>160)throw new Error('Enter a dish name of 1–160 characters.');
  if(!unit||unit.length>60||notes.length>4000)throw new Error('Enter a unit of 1–60 characters and notes up to 4,000 characters.');
  if(!PRICE_BASES.some(([key])=>key===fields.pricing_basis))throw new Error('Choose a pricing basis.');
  const quantity=Number(fields.quantity),rating=fields.rating?Number(fields.rating):null;
  if(!/^\d+$/.test(String(fields.quantity))||!Number.isInteger(quantity)||quantity>100000)throw new Error('Quantity must be a whole number from 0 to 100,000.');
  if(rating!==null&&(!Number.isInteger(rating)||rating<1||rating>5))throw new Error('Choose a rating from 1 to 5.');
  const unit_cents=cents(fields.price,true);
  if(fields.pricing_basis==='per_quantity'&&unit_cents*quantity>MAX_CENTS)throw new Error('Dish estimate exceeds 10,000,000.00.');
  return {course_id:fields.course_id,name,selected:fields.selected==='on',rating,vendor_id:fields.vendor_id||null,pricing_basis:fields.pricing_basis,quantity,unit,unit_cents,notes};
}
export function mealManifest(data, plan = planMenu(data)) {
  const households = new Map((data.invitations || []).map(i => [i.id, i.household_name]));
  const vendors = new Map((data.vendors || []).map(v => [v.id, v.name]));
  const service = plan.courses.map(course => {
    const shared = plan.dishes.filter(dish => dish.selected && dish.course_id === course.id);
    const names = shared.map(dish => vendors.get(dish.vendor_id)).filter(Boolean);
    return {course, shared, sharedVendors: [...new Set(names)].join('; ')};
  });
  const ordered = orderedDiners(data, plan.diners);
  return ordered.flatMap(guest => service.map(({course, shared, sharedVendors}) => {
    const meal = plan.mealsByCourse.get(course.id).get(guest.id);
    return {guest, course, option: meal?.option, status: course.choices_offered ? (meal?.status || 'pending') : 'shared',
      shared, household: households.get(guest.invitation_id) || '',
      vendor: course.choices_offered ? (vendors.get(meal?.option?.vendor_id) || '') : sharedVendors};
  }));
}

const canSeeMenuTables = data => !data.shared || data.seating_ready;
const dinerName = guest => guest.name || 'Unnamed companion';
const hasDietaryRequest = guest => !!(guest.dietary_flags?.length || guest.dietary_notes?.trim());

function orderedDiners(data, diners) {
  return [...diners].sort((a,b) => (canSeeMenuTables(data) ? (a.meal_table || '').localeCompare(b.meal_table || '') : 0)
    || (a.name || '').localeCompare(b.name || '') || a.id.localeCompare(b.id));
}

function buffetReport(data, plan) {
  const households = new Map((data.invitations || []).map(household => [household.id,household.household_name]));
  const vendors = new Map((data.vendors || []).map(vendor => [vendor.id,vendor.name]));
  const sections = plan.courses.filter(course => !course.choices_offered).map(course => ({
    ...course,
    offerings: plan.dishes.filter(dish => dish.selected && dish.course_id === course.id)
      .map(dish => ({name:dish.name, vendor:vendors.get(dish.vendor_id) || ''}))
  }));
  const choiceCourses = plan.courses.filter(course => course.choices_offered);
  const diners = orderedDiners(data,plan.diners).map(guest => ({
    guest,
    household:households.get(guest.invitation_id) || '',
    table:canSeeMenuTables(data) ? guest.meal_table || 'Unassigned' : '',
    choices:choiceCourses.map(course => {
      const meal = plan.mealsByCourse.get(course.id).get(guest.id);
      return [course.name,meal?.option?.name || (meal?.status === 'review' ? 'Choice needs review' : 'Choice pending')];
    })
  }));
  return {sections, diners, hasChoices:choiceCourses.length > 0};
}

export function menuCSV(data) {
  if (menuService(data).style === 'buffet') {
    const {sections,diners} = buffetReport(data,planMenu(data));
    return csv([['record_type','section','dish','vendor','table','household','guest_id','guest','dietary_flags','guest_request','caterer_confirmation','individual_choices'],
      ...sections.flatMap(section => section.offerings.map(dish => ['offering',section.name,dish.name,dish.vendor,'','','','','','','',''])),
      ...diners.map(({guest,table,household,choices}) => ['diner','','','',table,household,guest.id,dinerName(guest),
        (guest.dietary_flags || []).join('; '),guest.dietary_notes,guest.caterer_confirmation,choices.map(choice => choice.join(': ')).join('; ')])]);
  }
  return csv([['table','household','guest_id','guest','course','dish','status','vendor','dietary_flags','guest_request','caterer_confirmation'],
    ...mealManifest(data).map(r=>[data.shared&&!data.seating_ready?'':r.guest.meal_table||'Unassigned',r.household,r.guest.id,r.guest.name||'Unnamed companion',r.course.name,r.status==='shared'?r.shared.map(o=>o.name).join('; '):r.option?.name||'',r.status,r.vendor,(r.guest.dietary_flags||[]).join('; '),r.guest.dietary_notes,r.guest.caterer_confirmation])]);
}

function renderMenuService(service, readOnly) {
  if (!service.ready) return '';
  const label = MENU_SERVICE_STYLES.find(([id]) => id === service.style)[1];
  return `<section class="panel menu-service"><h3 id="menu-service-label">Service style</h3>${readOnly ? `<p>${label}</p>` : `
    <div class="filter-tabs" role="group" aria-labelledby="menu-service-label" aria-describedby="menu-service-help">${MENU_SERVICE_STYLES.map(([id,name]) =>
      `<button type="button" class="secondary" data-action="menu-service-style" data-id="${id}" aria-pressed="${id === service.style}">${name}</button>`).join('')}</div>
    <p id="menu-service-help" class="muted">${service.newGroupOffersChoices ? 'New courses ask each guest for one choice.' : 'New sections are shared unless you turn on individual choices.'}</p>`}</section>`;
}

function renderBuffetReport(data,plan,{canChooseMeals,canEditGuests}) {
  const {sections,diners,hasChoices} = buffetReport(data,plan);
  const showTables = canSeeMenuTables(data);
  const showActions = canEditGuests || (canChooseMeals && hasChoices);
  return `<section class="panel menu-manifest buffet-report">
    <div class="section-head"><h3>Buffet caterer report</h3><div class="actions">${btn('menu-export','Download caterer CSV')}${btn('menu-print','Print caterer report')}</div></div>
    <h4>Shared offerings</h4>${sections.length ? `<ul class="buffet-offerings">${sections.map(section => `<li><strong>${esc(section.name)}</strong>
      ${section.offerings.length ? `<ul>${section.offerings.map(dish => `<li>${esc(dish.name)}${dish.vendor ? ` · ${esc(dish.vendor)}` : ''}</li>`).join('')}</ul>` : '<p>No dishes selected yet.</p>'}</li>`).join('')}</ul>` : '<p>Add a shared section to list its dishes here.</p>'}
    <h4>Confirmed diners</h4><p>Confirm dietary accommodations with your caterer.</p>
    ${diners.length ? `<div class="table-scroll"><table class="meal-table"><thead><tr>
      <th>${showTables ? 'Table / guest' : 'Guest'}</th><th>Dietary request</th><th>Caterer confirmation</th>${hasChoices ? '<th>Individual choices</th>' : ''}${showActions ? '<th class="meal-actions">Actions</th>' : ''}
      </tr></thead><tbody>${diners.map(({guest,table,household,choices}) => `<tr>
        <td>${showTables ? `${esc(table)}<br>` : ''}<strong>${esc(dinerName(guest))}</strong><br>${esc(household)}</td>
        <td>${hasDietaryRequest(guest) ? [guest.dietary_flags?.join(', '),guest.dietary_notes].filter(Boolean).map(esc).join('<br>') : 'None recorded'}</td>
        <td>${esc(guest.caterer_confirmation || 'Not yet confirmed')}</td>${hasChoices ? `<td>${choices.map(([name,dish]) => `<p><strong>${esc(name)}</strong><br>${esc(dish)}</p>`).join('')}</td>` : ''}
        ${showActions ? `<td class="meal-actions">${canChooseMeals && hasChoices ? btn('menu-meal','Choose meals',guest.id) : ''}${canEditGuests ? btn('guest-edit','Guest details',guest.id) : ''}</td>` : ''}
      </tr>`).join('')}</tbody></table></div>` : '<p>Attending guests will appear here after you record their RSVPs.</p>'}
    </section>`;
}
export function renderMenuDishes(data, filters, {readOnly=false, canDelete=!readOnly, canSeeGuests=true} = {}, plan = planMenu(data)) {
  const {courses, dishes: all, counts} = plan;
  const service = menuService(data);
  const buffet = service.style === 'buffet';
  const fmt = cents => money(cents,data.wedding.currency);
  const dishes=all.filter(o=>(!filters.vendor||o.vendor_id===filters.vendor)&&(!filters.search||[o.name,o.notes,data.vendors.find(v=>v.id===o.vendor_id)?.name||''].join(' ').toLocaleLowerCase().includes(filters.search.toLocaleLowerCase())));
  const groups=filters.group==='vendor'?[...new Set(dishes.map(o=>o.vendor_id||''))].map(id=>({id,name:data.vendors.find(v=>v.id===id)?.name||'Vendor to be decided'})):courses;
  return `${groups.map(group=>{const items=dishes.filter(o=>(filters.group==='vendor'?(o.vendor_id||''):o.course_id)===group.id);return `<section class="menu-course panel"><div class="section-head"><div><h3>${esc(group.name)}</h3>${filters.group==='course'?`<p class="muted">${group.choices_offered?'Each attending guest chooses one selected dish, or stays pending.':buffet ? 'Shared buffet dishes.' : 'Shared service · no individual meal choices.'}</p>`:''}</div>${filters.group==='course'?`<div class="actions">${readOnly?'':btn('menu-course-edit',`Edit ${service.group}`,group.id)}${canDelete?btn('menu-course-delete',`Delete ${service.group}`,group.id):''}</div>`:''}</div><div class="menu-grid">${items.map(o=>`<article class="dish-card ${o.selected?'dish-selected':''}">${o.photo_path?`<img data-menu-photo="${esc(o.id)}" alt="${esc(o.name)}" loading="lazy"><small data-menu-photo-error="${esc(o.id)}"></small>`:'<div class="dish-placeholder" aria-hidden="true">✦</div>'}<div class="dish-copy"><span class="badge">${o.selected?'On our menu':'Considering'}</span><h4>${esc(o.name)}</h4><p>${esc(data.vendors.find(v=>v.id===o.vendor_id)?.name||'Vendor to be decided')} · ${esc(courses.find(c=>c.id===o.course_id)?.name)}</p><p>${fmt(o.unit_cents)} · ${esc(PRICE_BASES.find(([id])=>id===o.pricing_basis)?.[1])}</p>${o.pricing_basis==='per_quantity'?`<p>${o.quantity} ${esc(o.unit)} planned</p>`:''}<p>${canSeeGuests&&(!buffet||courses.find(c=>c.id===o.course_id)?.choices_offered)?`${counts.get(o.id) || 0} confirmed choices · `:''}${o.rating?'★'.repeat(o.rating):'Not rated'}</p><p class="preline">${esc(o.notes)}</p><div class="actions">${readOnly?'':btn('menu-toggle',o.selected?'Remove from menu':'Select dish',o.id)+btn('menu-dish-edit','Edit',o.id)+btn('menu-photo','Photo',o.id)}${canDelete?btn('menu-dish-delete','Delete',o.id):''}</div></div></article>`).join('')||'<p>No dishes here yet. Add a dish or adjust your filters.</p>'}</div></section>`;}).join('')||`<section class="panel empty-state"><h3>${buffet ? 'Add your first buffet section' : 'Start with a course you love.'}</h3><p>Add starters, mains, desserts, drinks, or a ${service.group} of your own.</p></section>`}`;
}

export function renderMenu(data,filters={group:'course',vendor:'',search:''},
  {readOnly=false,canDelete=!readOnly,canSeeGuests=true,canEditGuests=true,canSeeBudget=true,
    canLinkBudget=!readOnly,canChooseMeals=!readOnly&&canSeeGuests}={}) {
  if(!data.menu_ready)return '<section class="panel empty-state"><h2>Our menu</h2><p>Menu planning is being prepared. Your existing planner is ready to use.</p></section>';
  const service = menuService(data);
  const buffet = service.style === 'buffet';
  const groupName = service.groupLabel;
  const plan = planMenu(data);
  const {courses, dishes: all, diners, counts} = plan;
  const fmt=n=>money(n,data.wedding.currency),selected=all.filter(o=>o.selected),estimate=menuEstimate(data,plan);
  const linked=data.expenses.find(e=>e.id===data.wedding.menu_expense_id);
  const manifest = canSeeGuests && !buffet ? mealManifest(data,plan) : [];
  const missing=manifest.filter(r=>r.course.choices_offered&&!r.option);
  const showEstimate=canSeeGuests||!selected.some(dish=>dish.pricing_basis==='per_choice');
  const pricingHelp = buffet
    ? 'Fixed packages count once. Each per-person dish uses the planning headcount. Per-choice estimates require a choice from every attending guest in that section. Add any taxes or fees as menu lines.'
    : 'Fixed packages count once. Shared/buffet per-person dishes use the planning headcount; each selected dish is additive. Alternative plated dishes should use per-choice pricing or explicit planned quantities. Per-choice estimates stay incomplete until every attending guest has a valid choice for that course. Taxes, service, and other charges must be included as dishes/packages if needed.';
  return `<section class="page-heading"><div><span class="eyebrow">SOMETHING DELICIOUS, TOGETHER</span><h2>A menu to remember</h2><p>Compare dishes, choose our favorites, and give every guest a place at the table.</p></div><div class="actions">${readOnly?'':btn('menu-course-new',`+ Add ${service.group}`)+btn('menu-dish-new','+ Add dish','','')}</div></section>
    ${renderMenuService(service,readOnly)}
    <section class="cards menu-metrics"><article class="card"><span>Selected dishes</span><strong>${selected.length}</strong><small>Multiple favorites per ${service.group} welcome</small></article>${canSeeGuests?`<article class="card"><span>Confirmed diners</span><strong>${diners.length}</strong><small>Planning headcount: ${data.wedding.planning_headcount??'not set'} ${data.shared?'':btn('settings','Edit','','text-button')}</small></article><article class="card">${buffet ? `<span>Guests with dietary requests</span><strong>${diners.filter(hasDietaryRequest).length}</strong><small>Among confirmed diners</small>` : `<span>Choices still to settle</span><strong>${missing.length}</strong><small>Guest/course pairs, including dishes needing review</small>`}</article>`:''}${showEstimate?`<article class="card"><span>Menu estimate</span><strong>${estimate.cents===null?'Incomplete':fmt(estimate.cents)}</strong><small>${fmt(estimate.known_cents)} known${estimate.overflow?' · exceeds supported limit':''}</small></article>`:''}</section>
    ${canSeeBudget?`<section class="panel menu-budget"><h3>One menu, one catering expense</h3><p>${linked?`${esc(linked.title)} · ${linked.agreed_cents!==null?`Agreed ${fmt(linked.agreed_cents)}${showEstimate?' · revised menu estimate '+fmt(estimate.cents):''}. Record a contract amendment in Budget to change the agreement.`:`Uses the menu estimate in Forecast.`}`:'No catering expense is linked.'}</p><p class="muted">${pricingHelp}</p>${canLinkBudget?btn('menu-link','Choose catering expense'):''}${linked?btn('menu-expense','Open linked expense',linked.id):''}</section>`:''}
    <section class="panel menu-filters"><div>${select('menu-group','Group dishes by',[['course',groupName],['vendor','Vendor']],filters.group)}</div><div>${select('menu-vendor','Vendor',[['','All vendors'],...data.vendors.map(v=>[v.id,v.name])],filters.vendor)}</div><div>${input('menu-search','Find a dish',filters.search,'search')}</div></section>
    <div id="menu-dish-results">${renderMenuDishes(data,filters,{readOnly,canDelete,canSeeGuests},plan)}</div>
    ${canSeeGuests ? buffet ? renderBuffetReport(data,plan,{canChooseMeals,canEditGuests}) : `<section class="panel menu-manifest"><div class="section-head"><div><span class="eyebrow">READY FOR THE CATERER</span><h3>Guest meals & dietary requests</h3></div><div class="actions">${btn('menu-export','Download caterer CSV')}${btn('menu-print','Print meal list')}</div></div><p>Dietary requests are separate from meal preferences and the caterer’s confirmation. A dish choice is never a promise that an allergy can be accommodated.</p><div class="menu-counts">${selected.map(o=>`<span class="dietary-count"><strong>${counts.get(o.id) || 0}</strong>${esc(o.name)}</span>`).join('')}</div><div class="table-scroll"><table class="meal-table"><thead><tr><th>${data.shared&&!data.seating_ready?'Guest':'Table / guest'}</th><th>Course & choice</th><th>Dietary request</th><th>Caterer confirmation</th><th class="meal-actions">Actions</th></tr></thead><tbody>${manifest.map(r=>`<tr><td>${data.shared&&!data.seating_ready?'':esc(r.guest.meal_table||'Table unassigned')+'<br>'}<strong>${esc(r.guest.name||'Unnamed companion')}</strong><br>${esc(r.household)}</td><td>${esc(r.course.name)}<br>${esc((r.status==='shared'?r.shared.map(o=>o.name).join('; ')||'Shared menu to be decided':r.option?.name)|| (r.status==='review'?'Choice needs review':'Choice pending'))}<br>${esc(r.vendor)}</td><td>${esc((r.guest.dietary_flags||[]).join(', '))}<p>${esc(r.guest.dietary_notes)}</p></td><td>${esc(r.guest.caterer_confirmation||'Not yet confirmed')}</td><td class="meal-actions">${canChooseMeals&&r.course.choices_offered?btn('menu-meal','Choose meal',r.guest.id):''}${canEditGuests?btn('guest-edit','Guest details',r.guest.id):''}</td></tr>`).join('')||'<tr><td colspan="5">Add attending guests and courses offering choices to build the meal list.</td></tr>'}</tbody></table></div>${missing.length?`<details><summary>${missing.length} choices missing or needing review</summary><ul>${missing.map(r=>`<li>${esc(r.guest.name||'Unnamed companion')} · ${esc(r.course.name)} · ${r.status==='review'?'previous dish unavailable':'choice pending'}</li>`).join('')}</ul></details>`:''}</section>`:''}`;
}
