import {setupInventory,inventoryOnlyChange} from './inventory-controller.js';
import {setPlannerColors, colorFields, bindColors, colorChanges} from './colors.js';
import {renderArchive,renderPurgeImpact} from './archive.js';
import {
  plannerFeatures, canViewFeature, canEditFeature, canDeleteFeature, canRunPlannerAction,
  canAssignGuests, canChooseGuestMeals, canViewGuestMeals, canLinkCateringExpense, canViewCateringExpense,
  canViewVendorExpense, canAddQuote, canSelectQuote, canScheduleVendorVisit, canViewVendorDishes, canPurgeArchiveEntry,
  scopedSaveRequirements, canRetryScopedSave, pendingWeddingId
} from './permissions.js';
import {prepareGuestImport,maxFileBytes} from './guest-import.js';
import {aisleReady,aisleStartsOpen,renderAisle} from './aisle.js';
import {guestLabel, receptionAssignment, renderSeating, renderUnassignedGuests, seatingPlan, unassignedGuests} from './seating.js';
import {seatingForm} from './seating-editor.js';
import {canResizeReceptionFloor, floorPositionLimits, mountReceptionFloor, receptionFloor, validFloorPosition} from './reception-floor.js';
import { config } from './config.js';
import {invitationId,loadPlannerAccess,invitationLinkStatus,chooseWedding,renderAccess,renderFeatureManagement,invitationRequest,invitationNotice} from './enrollment.js';
import { Api, realtimeTables, subscribe, takeAuthRedirect } from './api.js';
import {createPlannerSync} from './sync.js';
import { cents, money, quoteTotal, quotePriceBasis, summarize, installmentBalance, csv, localDate } from './budget.js';
import {escapeHTML as esc,button as btn,input,textarea as area,select} from './ui.js';
import {setupComparison} from './comparison-editor.js';
import {openPackageForm, packagePrice, renderPackageTerms} from './vendor-packages.js';
import {criterionCatalogForm} from './criterion-catalog.js';
import {rememberComparisonViewport} from './comparison-view.js';
import {setupEditor} from './editor.js';
import {setupPageKeyboard} from './keyboard.js';
import {createPhotoCache} from './photo-cache.js';
import {djSongsTitle,djSongsTask,TASK_WINDOWS,DIETARY_FLAGS,GUEST_TAGS,STARTER_TASKS,householdGuests,guestSummary} from './planner.js';
import {renderGuests,renderGuestHouseholds,renderPlanning,renderSpendingBreakdown,plannerOverview,displayDate} from './planner-views.js';
import {guestFilterDefaults,hasClearableGuestFilters,selectionSummary} from './guest-filters.js';
import {websiteLink,timeZones,countdown,attributionOptions,renderSchedule,upcomingVendorTours,renderMoodboard,pinterestBoard,validatePhoto} from './features.js';
import {activityFields,activityRecord,bindActivityFields} from './itinerary-form.js';
import {renderItinerary,itineraryTracks,itineraryPartners} from './itinerary.js';
import {renderMenu,renderMenuDishes,menuService,menuCourses,menuChoiceCourses,activeDishes,menuDiners,guestMeal,menuOptionRecord,menuEstimate,menuCSV,PRICE_BASES,MENU_SERVICE_STYLES} from './menu.js';

const $ = s => document.querySelector(s);
const initialAuthRedirect = takeAuthRedirect(window.location, window.history);
let inviteLink=invitationId(window.location.href), access=null, hubOptions=null;
const amount = (name, label, value = null, required = false) => input(name, label, value === null ? '' : (value / 100).toFixed(2), 'text', `inputmode="decimal" ${required ? 'required' : ''} maxlength="14"`);
const dialog = $('#editor');
const editor = setupEditor(dialog, $('#editor-body'));
setupPageKeyboard();
let api, data, totals, weddingId, tab = 'budget', selectedExpense = '', selectedCategory = '', stopLive, sync, syncStatus = 'Connecting…', noticeTimer;
let sessionEpoch = 0, handlingAuthRedirect = false;
let guestFilters, seatingFilters, menuFilters;
let taskFilter = 'all', comparison = 'paid', scheduleFilter = 'upcoming', itineraryTrack='';
let seatingEvent='reception', seatingUnit='', seatingSearch='';
let receptionSelection=null, receptionDrag=null, receptionSaving=false, receptionMessage='';
let receptionView='grid', floorCamera=null, floorControls=null;
let snapshotText, renderedContext, deferredRender=false;
let aisleOpen=null;
const budgetActions = () => btn('expense-new','+ Add expense','','') + btn('payment-new','Record payment');
const inventory=setupInventory({
  getData:()=>data,openForm,operation,notify,reload:reloadAfterSave,
  photo:(path,file)=>api.photo(path,{file,bucket:'inventory-photos'}),
  archive:id=>deleteForm('inventory_records',id),
  openExpense:id=>{selectedExpense=id;tab='budget';render();$('#expense-detail')?.scrollIntoView({block:'start'});}
});
const plannerSections = {
  inventory:{render:inventory.render},
  budget: {render:renderBudget, primary:budgetActions},
  vendors: {render:renderVendors, primary:budgetActions},
  guests: {
    render:() => renderGuests(data,guestFilters),
    primary:() => btn('household-new','+ Add household','','')
  },
  planning: {
    render:() => renderPlanning(data,taskFilter,today()),
    primary:() => btn('task-new','+ Add task','','')
  },
  schedule: {
    render:() => renderSchedule(data,today(),scheduleFilter),
    primary:() => btn('event-new','+ Add event','','')
  },
  moodboard: {
    render:() => renderMoodboard(data),
    primary:() => btn('moodboard-edit','Link Pinterest board')
  },
  itinerary: {
    render:() => renderItinerary(data,itineraryTrack),
    primary:() => data.itinerary_ready ? btn('itinerary-new','+ Add activity','','') : ''
  },
  menu: {
    render:() => renderMenu(data,menuFilters),
    primary:() => data.menu_ready ? btn('menu-dish-new','+ Add dish','','') : ''
  },
  archive: {render:() => renderArchive(data)},
  seating: {render:renderSeatingChart}
};
const vendorComparison = setupComparison({
  getData:() => data, openForm, insert:(table,fields)=>savePlanningRecord(table,null,fields),
  update:savePlanningRecord, operation, reload:reloadAfterSave,
  deleteCriterion:id => deleteForm('comparison_criteria',id),
  deleteChecklist:id => deleteForm('comparison_lists',id),
  show:() => { tab='vendors'; render(); },
  openExpense:id => { selectedExpense=id; tab='budget'; render(); $('#expense-detail')?.scrollIntoView({block:'start'}); }
});
const menuPhotos = createPhotoCache(path => api.photo(path,{bucket:'menu-photos'}));
const vendorPhotoCache = createPhotoCache(path => api.photo(path));
const moodboardMarkup = new WeakMap();
const fmt = value => money(value, data.wedding.currency);
const vendorName = id => data.vendors.find(v => v.id === id)?.name || 'No vendor linked';
const memberName = id => data.members.find(m => m.user_id === id)?.display_name || id;
const expenseName = id => data.expenses.find(e => e.id === id)?.title || '';
const opts = (items, field = 'name') => items.map(i => [i.id, i[field]]);
const today = () => localDate(data.wedding.time_zone);
function notify(message, persistent = false) {
  clearTimeout(noticeTimer); $('#notice').textContent = message;
  if (!persistent) noticeTimer = setTimeout(() => { $('#notice').textContent = ''; }, 6500);
}
function errorMessage(error) {
  return `${error.message}${api?.pending ? ' The outcome is unconfirmed. Retry the original save; its IDs are preserved in this tab.' : ''}`;
}
let grantsRevision = 0, editorRevision = 0;
function clearEditor() {
  editorRevision++;
  if (dialog.open) dialog.close();
  $('#edit-form').onsubmit=null;
  $('#fields').replaceChildren(); $('#dialog-title').textContent=''; $('#form-error').textContent='';
}
function reconcileScopedSave(wedding,snapshot) {
  const pending = api.pending;
  if (!pending) return false;
  const destination = pendingWeddingId(pending);
  if (destination && destination!==wedding) return false;
  if (canRetryScopedSave(pending,snapshot)) return false;
  api.discardPending();
  return true;
}
const discardedSaveNotice = 'Access changed. The pending save was removed from this tab.';
function resetPrivateUI() {
  inventory.reset();
  snapshotText=renderedContext=undefined;
  deferredRender=false;
  setPlannerColors(null);
  vendorComparison.reset();
  access=null; hubOptions=null; document.title='Our Big Day';
  tab='budget'; selectedExpense=''; selectedCategory=''; itineraryTrack='';
  guestFilters={search:'',table:'',view:'active',...guestFilterDefaults()};
  seatingFilters=guestFilterDefaults();
  menuFilters={group:'course',vendor:'',search:''};
  seatingEvent='reception'; seatingUnit=''; seatingSearch='';
  receptionSelection=null; receptionDrag=null; receptionSaving=false; receptionMessage='';
  receptionView='grid'; floorCamera=null; floorControls=null;
  aisleOpen=null;
  $('#back-to-top').hidden=true;
  document.body.classList.toggle('printing-itinerary',false);
  document.body.classList.toggle('printing-menu',false);
  menuPhotos.retain(new Set());
  vendorPhotoCache.retain(new Set());
  sessionEpoch++; stopLive?.(); stopLive = null; data = null; totals = null; weddingId = null;
  sync?.stop(); sync=null; syncStatus='Connecting…';
  clearEditor();
  $('#account').replaceChildren(); $('#main').replaceChildren(); $('#notice').textContent = '';
}
function renderLogin(message = '') {
  $('#account').replaceChildren();
  $('#main').innerHTML = `<section class="panel login"><h1>Your day, together.</h1><p>${inviteLink?'Sign in with the email address on your invitation, or create your account below.':'Sign in to your private wedding planner.'}</p><form id="login">${input('email','Email','','email','required autocomplete="username"')}${input('password','Password','','password','required autocomplete="current-password"')}<p id="login-error" role="alert">${esc(message)}</p><button type="submit">Sign in</button></form><p>${btn('reset-request','Forgot password?')}</p>${inviteLink?btn('register-invited','Create invited account'):'<p class="muted">New to Our Big Day? Open the invitation link shared with you.</p>'}</section>`;
  $('#login').onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget, fields = new FormData(form);
    form.querySelector('button').disabled = true;
    try { await api.signIn(fields.get('email').trim(), fields.get('password')); form.reset(); await start(); }
    catch (error) { $('#login-error').textContent = error.message; }
    finally { if (form.isConnected) form.querySelector('button').disabled = false; }
  };
}
function renderRegistration() {
  if (!inviteLink) return renderLogin();
  $('#main').innerHTML=`<section class="panel login">
    <h1>Your Big Day invitation</h1>
    <p>If you already have an account or have accepted this invitation, sign in with the invited email address.</p>
    <div class="actions">${btn('back-to-login','Sign in')}</div>
    <form id="register-invited" aria-labelledby="register-heading">
      <h2 id="register-heading">Create your account</h2>
      ${input('email','Invited email address','','email','required autocomplete="email" aria-describedby="register-error"')}
      ${input('password','Choose a password','','password','required minlength="8" autocomplete="new-password"')}
      <p id="register-error" role="alert"></p>
      <button type="submit">Create account</button>
    </form>
  </section>`;
  $('#register-invited').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget, button=form.querySelector('button');
    if (button.disabled) return;
    const {email,password}=form.elements, alert=form.querySelector('#register-error');
    const signIn=form.parentElement.querySelector('[data-action="back-to-login"]');
    alert.textContent='';
    button.disabled=signIn.disabled=true;
    email.readOnly=password.readOnly=true;
    try {
      await api.registerInvited(email.value,password.value,inviteLink,window.location.origin+window.location.pathname);
      if (form.isConnected) {
        renderLogin('If you receive a confirmation email, open the link to continue. If you already have an account, sign in or reset your password.');
        const message=$('#login-error');
        message.tabIndex=-1;
        message.focus();
      }
    } catch(error) { if (form.isConnected) alert.textContent=error.message; }
    finally {
      button.disabled=signIn.disabled=false;
      email.readOnly=password.readOnly=false;
    }
  };
}
function renderResetRequest() {
  $('#main').innerHTML = `<section class="panel login"><p class="eyebrow">GET BACK TO YOUR PLAN</p><h1>Reset your password.</h1><p>We’ll email you a link to choose a new password.</p><form id="reset-request">${input('email','Account email','','email','required autocomplete="username"')}<p id="reset-message" role="status"></p><button type="submit">Send reset email</button></form><p>${btn('back-to-login','Back to sign in')}</p></section>`;
  $('#reset-request').onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget;
    const email = new FormData(form).get('email').trim();
    form.querySelector('button').disabled = true;
    try {
      await api.requestPasswordReset(email, window.location.origin + window.location.pathname);
      if (!form.isConnected) return;
      $('#reset-message').textContent = 'If an account exists for that email, a reset link has been sent. Open the newest email and choose your new password on this page.';
    } catch (error) { if (form.isConnected) $('#reset-message').textContent = error.message; }
    finally { if (form.isConnected) form.querySelector('button').disabled = false; }
  };
}
function renderPasswordChange() {
  $('#main').innerHTML = `<section class="panel login"><p class="eyebrow">YOUR RESET LINK IS VERIFIED</p><h1>Choose a new password.</h1><p>Enter your new password twice. This changes the password for the account in your reset email.</p><form id="password-change">${input('new_password','New password','','password','required minlength="8" autocomplete="new-password"')}${input('confirm_password','Confirm new password','','password','required minlength="8" autocomplete="new-password"')}<p class="muted">Use at least 8 characters. Supabase may require additional strength.</p><p id="password-error" role="alert"></p><button type="submit">Save new password</button></form><p>${btn('cancel-recovery','Cancel and sign out')}</p></section>`;
  $('#password-change').onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget, fields = new FormData(form);
    if (fields.get('new_password') !== fields.get('confirm_password')) {
      $('#password-error').textContent = 'The passwords do not match.'; return;
    }
    form.querySelector('button').disabled = true;
    const cancel = $('[data-action="cancel-recovery"]'); cancel.disabled = true;
    try {
      await api.updatePassword(fields.get('new_password'));
      if (!form.isConnected) return;
      form.reset();
      // The owner verifies the new credential with an ordinary password sign-in.
      try { await api.signOut(); } catch { /* signOut always clears the local session */ }
      resetPrivateUI(); renderLogin('Password updated. Sign in with your new password.');
    } catch (error) {
      if (!form.isConnected) return;
      form.reset();
      if (!api.session) { resetPrivateUI(); renderLogin('The reset session expired. Request a new password reset email.'); }
      else $('#password-error').textContent = error.message;
    } finally { if (form.isConnected) { form.querySelector('button').disabled = false; cancel.disabled = false; } }
  };
}
async function finishAuthRedirect(parameters) {
  if (!parameters) { await start(); return; }
  handlingAuthRedirect = true; resetPrivateUI();
  $('#main').innerHTML = '<p>Verifying your email link…</p>';
  try { await api.acceptAuthRedirect(parameters); await start(); }
  catch (error) { api.setSession(null); resetPrivateUI(); renderLogin(error.message); }
  finally { handlingAuthRedirect = false; }
}
async function start(options={}) {
  resetPrivateUI();
  if (!api.session) return inviteLink ? renderRegistration() : renderLogin();
  if (api.session.recovery) { renderPasswordChange(); return; }
  const epoch = sessionEpoch;
  let rejectedInvitation = false;
  $('#main').innerHTML = '<p>Loading your planner…</p>';
  try {
    const next=await loadPlannerAccess(api,inviteLink);
    if (epoch !== sessionEpoch) return;
    access=next;
    const linkStatus=invitationLinkStatus(access,inviteLink);
    if (linkStatus==='unavailable') {
      rejectedInvitation=true;
      clearInviteLink();
      options={...options,hub:true,selected:null,requireInviteChoice:true};
      // Keep focus and reconnect refreshes out while we check any pending save.
      hubOptions=options;
    }
    let chosen=chooseWedding(access,{...options,linkId:inviteLink});
    const pending = api.pending;
    const destination = pending && pendingWeddingId(pending);
    if (destination && access.feature_permissions_ready && chosen!==destination) {
      const member = access.weddings.find(w=>w.id===destination);
      if (!member) reconcileScopedSave(destination,null);
      else if (!member.is_owner) {
        const snapshot = await api.request('rpc/shared_planner_snapshot',{method:'POST',body:{w:destination}});
        if (epoch!==sessionEpoch) return;
        reconcileScopedSave(destination,snapshot);
      }
      if (api.pending) chosen=null;
    }
    if (!chosen) {
      renderAccount();
      if (api.pending) {
        $('#main').innerHTML=`<section class="panel"><h1>Finish your pending save</h1><p>Confirm the original save before choosing a wedding.</p>${btn('access-retry','Retry original save')}</section>`;
      } else {
        showAccess(options);
        if (options.mailNotice) notify(options.mailNotice, Boolean(options.issued));
      }
      if (rejectedInvitation) showRejectedInvitation();
      return;
    }
    if (linkStatus!=='unconfirmed') clearInviteLink();
    weddingId=chosen;
    sync = createPlannerSync(loadSnapshot, () => document.hidden);
    await reload();
    if (epoch === sessionEpoch && data) connectLive();
  } catch (error) {
    if (epoch !== sessionEpoch) return;
    sync?.stop(); sync=null;
    if (!api.session) renderLogin(error.message);
    else {
      $('#main').innerHTML = `<section class="panel"><h1>Couldn’t load your planner</h1><p>${esc(error.message)}</p>${btn('start', 'Try again')}</section>`;
      renderAccount();
      if (rejectedInvitation) showRejectedInvitation();
    }
  }
}
function renderAccount() {
  $('#account').innerHTML = api.session ? `${esc(api.session.user.email)} ${data&&(access?.enabled||access?.weddings.length>1)?btn('wedding-access','Weddings & invitations'):''} ${btn('logout','Sign out')}` : '';
}
function clearInviteLink() {
  inviteLink=null;
  const url=new URL(window.location.href);
  if (!url.searchParams.has('invitation')) return;
  url.searchParams.delete('invitation');
  window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
}
function showRejectedInvitation() {
  $('#main').insertAdjacentHTML('afterbegin',`<p class="panel" id="rejected-invitation" role="alert" tabindex="-1">
    This invitation link is unavailable for this account. If you signed in with a different email address,
    sign out, reopen the original invitation email, and sign in with the invited email address.
    If the link has expired or been revoked, ask the sender for a new one.
  </p>`);
  $('#rejected-invitation').focus();
}
function showAccess(options={}) {
  hubOptions=options;
  $('#main').innerHTML=renderAccess(access,{...options,linkId:inviteLink,origin:window.location.href,emailEnabled:config.invitationEmail});
  const accept=$('#accept-planner-invite'), issue=$('#issue-planner-invite');
  if (accept) accept.onsubmit=e=>submitAccess(e,'accept_planner_invite',f=>({invitation:accept.dataset.id,member_name:f.member_name,wedding_name:f.wedding_name||null,zone:f.zone||null}));
  if (issue) {
    const target = $('#f-target'), grants = $('#invite-feature-grants');
    if (grants) target.onchange = () => { grants.hidden = target.value === 'new'; };
    issue.onsubmit = e => {
      const {command,args} = invitationRequest(Object.fromEntries(new FormData(issue)),
        access.feature_permissions_ready,access.available_feature_permissions);
      return submitAccess(e,command,()=>args);
    };
  }
  const share=$('#f-share-link');
  if (share) { share.focus(); share.select(); }
}
async function showFeatureManagement(id, selectedMember) {
  const wedding = access.weddings.find(w=>w.id===id && w.can_manage_features);
  if (!wedding) return;
  const epoch = sessionEpoch;
  const management = await api.request('rpc/feature_management',{method:'POST',body:{w:id}});
  if (epoch!==sessionEpoch) return;
  if (!management) {
    await start({hub:true,target:id});
    notify('Your permission to manage access changed.',true);
    return;
  }
  renderMemberAccess(wedding,management,selectedMember);
}
function renderMemberAccess(wedding,management,selectedMember,focusId) {
  const epoch = sessionEpoch;
  $('#main').innerHTML = renderFeatureManagement(wedding,management,access.available_feature_permissions,selectedMember);
  if (!management.members.length) return;
  const controls = $('#member-access-controls'), picker = $('#f-feature-member');
  picker.onchange = () => renderMemberAccess(wedding,management,picker.value,picker.id);
  if (focusId) $('#'+focusId)?.focus();
  const member = management.members.find(m=>m.user_id===picker.value);
  if (!member) return;
  const current = () => epoch===sessionEpoch && controls.isConnected;
  async function saveAccess(command,changes,source,message,onSaved,onError) {
    if (!current() || controls.disabled) return;
    controls.disabled = true;
    notify('Saving access…',true);
    let result;
    try {
      result = await api.request('rpc/'+command,{method:'POST',body:{w:wedding.id,recipient:member.user_id,...changes}});
    } catch (error) {
      if (current()) {
        controls.disabled = false;
        onError?.();
        source.focus();
        notify(error.message,true);
      }
      return;
    }
    if (current()) {
      controls.disabled = false;
      onSaved(result);
      notify(message);
    }
  }
  if (member.is_active!==false) for (const feature of Object.keys(member.grants)) {
    const select = $('#f-grant-level-'+feature);
    select.onchange = () => {
      const level = select.value;
      if (level===member.grants[feature]) return;
      return saveAccess('update_feature_grant',{feature,level},select,'Feature access saved.',()=>{
        member.grants[feature] = level;
        select.focus();
      },()=>{ select.value = member.grants[feature]; });
    };
  }
  if (management.owner && typeof member.is_active==='boolean') {
    const toggle = $('#member-access-toggle');
    toggle.onclick = async () => {
      const active = !member.is_active;
      if (!active && !window.confirm(`Remove ${member.display_name} from ${wedding.name}? You can restore their access here.`)) return;
      await saveAccess('set_wedding_member_active',{active},toggle,
        active?'Wedding access restored.':'Member removed from wedding.',updated=>{
          renderMemberAccess(wedding,updated,member.user_id,toggle.id);
        });
    };
  }
}
async function emailInvitation(id, target, resend) {
  const epoch=sessionEpoch;
  notify('Sending invitation…',true);
  const status=await api.sendInvitation(id,resend).catch(()=>'unknown');
  if (epoch!==sessionEpoch) return;
  const success=status==='sent' || status==='existing' || status==='sent_unrecorded';
  await start({hub:true,target,issued:success ? null : id,mailNotice:invitationNotice(status)});
}
async function submitAccess(event,command,body) {
  event.preventDefault();
  const form=event.currentTarget, submit=form.querySelector('button'), epoch=sessionEpoch;
  const args=body(Object.fromEntries(new FormData(form)));
  submit.disabled=true;
  try {
    const id=await api.request('rpc/'+command,{method:'POST',body:args});
    if (epoch!==sessionEpoch || !form.isConnected) return;
    if (command==='accept_planner_invite') await start({wedding:id});
    else if (config.invitationEmail) await emailInvitation(id,args.w||'new',false);
    else await start({hub:true,issued:id,target:args.w||'new'});
  } catch(error) {
    if (epoch===sessionEpoch && form.isConnected) {
      let alert=form.querySelector('[role="alert"]');
      if (!alert) { alert=document.createElement('p');alert.setAttribute('role','alert');form.insertBefore(alert,submit); }
      alert.textContent=error.message;
    }
  } finally { submit.disabled=false; }
}
function connectLive() {
  let catchUp = Boolean(stopLive);
  stopLive?.();
  if (!data || !weddingId || !api.session || isSharedWedding()) return;
  sync.setHealthy(false);
  syncStatus = 'Connecting…';
  if ($('#sync')) $('#sync').textContent = syncStatus;
  stopLive = subscribe(api, weddingId, sync.changed, healthy => {
    sync.setHealthy(healthy);
    syncStatus = healthy ? 'Live updates connected' : 'Reconnecting; refreshing every 20 seconds';
    if ($('#sync')) $('#sync').textContent = syncStatus;
    if (healthy && catchUp) sync.changed();
    catchUp = !healthy;
  }, realtimeTables(data));
}
function reload() {
  return sync?.refresh();
}
function reloadAfterSave() {
  return sync?.afterSave();
}
async function loadSnapshot() {
  if (!weddingId || !api.session) return;
  const epoch = sessionEpoch;
  try {
    const shared = isSharedWedding();
    const snapshot = await (shared
      ? api.request('rpc/shared_planner_snapshot',{method:'POST',body:{w:weddingId}})
      : api.snapshot(weddingId));
    if (epoch !== sessionEpoch) return;
    if (!snapshot?.wedding) {
      reconcileScopedSave(weddingId,null);
      resetPrivateUI();
      $('#main').innerHTML = `<h1>Wedding access removed</h1>${btn('wedding-access','Weddings & invitations')}`;
      renderAccount();
      return;
    }
    if (shared && reconcileScopedSave(weddingId,snapshot)) notify(discardedSaveNotice,true);
    // Compare the complete server response before adding defaults or derived
    // meal estimates. A different order is safe to treat as a change.
    const incoming = JSON.stringify(snapshot);
    if (incoming===snapshotText && renderedContext===renderContext()) {
      displayCurrentPhotos();
      if (data.archive_files_pending) void cleanupArchiveFiles();
      return true;
    }
    // A remote inventory save should not detach an unrelated open view.
    if (tab!=='inventory' && data?.inventory && snapshot.inventory && snapshotText &&
        renderedContext===renderContext() && inventoryOnlyChange(snapshotText,snapshot)) {
      data.inventory=snapshot.inventory;
      inventory.retain(data);
      snapshotText=incoming;
      return true;
    }
    snapshotText=undefined;
    inventory.retain(snapshot);
    if (shared) {
      const grantChanged = data?.shared && Object.keys({...data.permissions,...snapshot.permissions})
        .some(feature=>data.permissions[feature] !== snapshot.permissions[feature]);
      if (data?.shared && data.permissions.vendors !== snapshot.permissions.vendors) vendorComparison.reset();
      const restoreComparison = vendorComparison.open && rememberComparisonViewport();
      if (grantChanged) {
        // Closed dialogs can still contain private values and a captured save callback.
        grantsRevision++;
        inventory.reset();
        clearEditor();
        clearReceptionSelection();
        receptionSaving=false;
      }
      data = {
        guests:[],invitations:[],tasks:[],events:[],itinerary_items:[],vendors:[],expenses:[],
        categories:[],quotes:[],payments:[],installments:[],amendments:[],vendor_photos:[],
        comparison_lists:[],comparison_criteria:[],comparison_options:[],comparison_answers:[],...snapshot,shared:true,
        seating_ready:Array.isArray(snapshot.seating_units),menu_ready:Array.isArray(snapshot.menu_courses),
        planner_ready:true,feedback_ready:true,archive_ready:true,guest_import_ready:true,itinerary_ready:true
      };
      if (!canViewFeature(data,'guests') || !canViewFeature(data,'seating')) {
        seatingSearch='';
        seatingFilters=guestFilterDefaults();
      }
      if (canViewFeature(data,'budget')) {
        const linked = data.expenses.find(expense=>expense.menu_linked);
        if (linked) linked.menu_estimate_cents = visibleMenuEstimate();
        if (!data.categories.some(category=>category.id===selectedCategory)) selectedCategory='';
        if (!data.expenses.some(expense=>expense.id===selectedExpense)) selectedExpense='';
        totals = summarize(data);
      } else totals = null;
      if (menuFilters.vendor && !data.vendors.some(vendor=>vendor.id===menuFilters.vendor)) menuFilters.vendor='';
      menuPhotos.retain(new Set((data.menu_options||[]).map(dish=>dish.photo_path)));
      vendorPhotoCache.retain(new Set(data.vendor_photos.map(photo=>photo.storage_path)));
      renderSnapshot(grantChanged);
      snapshotText=incoming;
      if (restoreComparison) restoreComparison();
      if (data.archive_files_pending) void cleanupArchiveFiles();
      return true;
    }
    const subscriptionsChanged = stopLive && realtimeTables(data).join() !== realtimeTables(snapshot).join();
    data = {...snapshot,invitations:snapshot.invitations||[],guests:snapshot.guests||[],tasks:snapshot.tasks||[],events:snapshot.events||[],vendor_photos:snapshot.vendor_photos||[],itinerary_items:snapshot.itinerary_items||[],menu_courses:snapshot.menu_courses||[],menu_options:snapshot.menu_options||[],guest_meals:snapshot.guest_meals||[]};
    menuPhotos.retain(new Set(data.menu_options.map(dish => dish.photo_path)));
    vendorPhotoCache.retain(new Set(data.vendor_photos.map(photo => photo.storage_path)));
    if(selectedCategory&&!data.categories.some(c=>c.id===selectedCategory))selectedCategory='';
    if(itineraryTrack&&!itineraryTracks(data).includes(itineraryTrack))itineraryTrack='';
    const restoreComparison = vendorComparison.open && rememberComparisonViewport();
    totals = summarize(data);
    renderSnapshot();
    snapshotText=incoming;
    if (data.archive_files_pending) void cleanupArchiveFiles();
    if (restoreComparison) restoreComparison();
    if (subscriptionsChanged) connectLive();
    return true;
  } catch (error) {
    if (epoch !== sessionEpoch) return;
    if (!api.session) { resetPrivateUI(); renderLogin('Session expired. Sign in again.'); }
    else if (!data) throw error;
    else notify(`Refresh failed. Displayed figures may be out of date. ${error.message}`, true);
  }
}
function isAisleOpen() {
  return aisleReady(data.wedding) && (aisleOpen ?? aisleStartsOpen(data.wedding));
}
function isSharedWedding() {
  return access?.feature_permissions_ready && access.weddings.find(wedding=>wedding.id===weddingId)?.is_owner === false;
}
const canEditBudget = () => canEditFeature(data,'budget');
const canDeleteBudget = () => canDeleteFeature(data,'budget');
const canSeeVendors = () => canViewFeature(data,'vendors');
const canEditVendors = () => canEditFeature(data,'vendors');
const canDeleteVendors = () => canDeleteFeature(data,'vendors');
function visibleMenuEstimate() {
  if (data.shared && !canViewFeature(data,'guests')
      && data.menu_options.some(dish=>dish.selected && dish.pricing_basis==='per_choice')) return null;
  return menuEstimate(data).cents;
}
const guestViewOptions = () => ({readOnly:!canEditFeature(data,'guests'),canDelete:canDeleteFeature(data,'guests'),
  canEditSeating:canAssignGuests(data),canEditMenu:canChooseGuestMeals(data)});

function renderPlanner(chrome,content) {
  const main = $('#main');
  if (tab!=='moodboard') {
    main.innerHTML=chrome+content;
    return;
  }
  if (!main.querySelector('#moodboard-preview')) {
    main.innerHTML=`<div id="moodboard-chrome"></div><section class="panel">
      <div id="moodboard-details"></div><div id="moodboard-preview"></div></section>`;
  }
  // Detaching an iframe resets its document and scroll position, even when reusing the node.
  for (const [part,markup] of Object.entries({chrome,...content})) {
    const region = $(`#moodboard-${part}`);
    if (moodboardMarkup.get(region)===markup) continue;
    region.innerHTML=markup;
    moodboardMarkup.set(region,markup);
  }
}

function renderSharedWedding() {
  const sections = plannerFeatures.filter(([feature])=>canViewFeature(data,feature) && (feature!=='inventory'||Array.isArray(data.inventory)));
  if (!sections.some(([feature])=>feature===tab)) tab = sections[0]?.[0];
  if (taskFilter==='archived' && !canViewFeature(data,'archive')) taskFilter='all';
  document.body.classList.toggle('printing-itinerary',tab==='itinerary');
  document.body.classList.toggle('printing-menu',tab==='menu');
  const readOnly = !canEditFeature(data,tab);
  const canDelete = canDeleteFeature(data,tab);
  renderAccount();
  document.title = data.wedding.name+' · Our Big Day';
  const chrome = `<section class="intro"><h1>${esc(data.wedding.name)}</h1></section>
    <div class="section-head utility-bar"><div class="actions">${api.pending?btn('retry','Retry pending save'):''}${btn('refresh','Refresh')}
      ${tab==='budget'?btn('export','Budget CSVs')+(readOnly?'':budgetActions()):''}</div></div>
    ${sections.length ? `<nav class="planner-nav" aria-label="Planner sections">${sections.map(([feature,label])=>
      `<button type="button" class="secondary" data-action="tab-${feature}" aria-pressed="${tab===feature}">${label}</button>`).join('')}</nav>` : ''}`;
  const content = tab==='budget' ? renderBudget()
      : tab==='vendors' ? renderVendors()
      : tab==='guests' ? renderGuests(data,guestFilters,guestViewOptions())
      : tab==='planning' ? renderPlanning(data,taskFilter,today(),{readOnly,canDelete})
      : tab==='schedule' ? renderSchedule(data,today(),scheduleFilter,{readOnly,canDelete,canEditTask:canEditFeature(data,'planning'),canRecordPayment:canEditFeature(data,'budget')})
      : tab==='moodboard' ? renderMoodboard(data,{readOnly,canRemove:canDelete})
      : tab==='itinerary' ? renderItinerary(data,itineraryTrack,{readOnly,canDelete})
      : tab==='menu' ? renderMenu(data,menuFilters,{readOnly,canDelete,canSeeGuests:canViewGuestMeals(data),
        canEditGuests:canEditFeature(data,'guests'),canSeeBudget:canViewCateringExpense(data),
        canLinkBudget:canLinkCateringExpense(data),canChooseMeals:canChooseGuestMeals(data)})
      : tab==='inventory' ? inventory.render()
      : tab==='archive' ? renderArchive(data)
      : tab==='seating' ? renderSeatingChart()
      : '<section class="panel"><p>Your wedding owner can share features with you.</p></section>';
  renderPlanner(chrome,content);
  updateBackToTop();
}
function renderContext() {
  return JSON.stringify([today(), Boolean(api.pending), api.session.user.email]);
}

// Keep the latest authorized data for version checks, but don't detach the
// pointer capture or native drag source. Access changes always take priority.
function renderSnapshot(grantChanged=false) {
  if (!grantChanged && (floorControls?.interacting || receptionDrag)) {
    deferredRender=true;
    return;
  }
  const section=tab;
  const expanded=section==='inventory' && !grantChanged
    ? [...document.querySelectorAll('.inv-card details[open]')].map(d=>d.closest('article').id) : [];
  const scrollers='.table-wrap, .table-scroll';
  const left=Array.from(document.querySelectorAll(scrollers),element=>element.scrollLeft);
  render();
  for (const id of expanded) document.getElementById(id)?.querySelector('details')?.setAttribute('open','');
  if (tab===section && left.some(Boolean)) {
    document.querySelectorAll(scrollers).forEach((element,index)=>{
      if (left[index]) element.scrollLeft=left[index];
    });
  }
}
function finishReceptionGesture() {
  if (deferredRender) renderSnapshot();
}
function render() {
  deferredRender=false;
  setPlannerColors(data.wedding);
  if (floorControls) floorCamera=floorControls.camera();
  floorControls=null;
  if (tab==='seating' && seatingUnit && data.seating_ready && !data.seating_units.some(unit=>unit.id===seatingUnit)) seatingUnit='';
  if (tab==='guests' && guestFilters.table
      && (!data.seating_ready || !data.seating_units.some(unit=>unit.event==='reception' && unit.id===guestFilters.table))) {
    guestFilters.table='';
  }
  const field = document.activeElement;
  const searchFocused = ['f-seating-search','f-guest-search','f-menu-search','f-inventory-search'].includes(field?.id);
  const selectFocused = field?.tagName==='SELECT' && field.id && field.closest('#main');
  const searchSelection = searchFocused && [field.selectionStart,field.selectionEnd,field.selectionDirection];
  const dropdown = $('[data-guest-filter][open]');
  const filterFocus = field?.closest('[data-guest-filter], .clear-guest-filters') ? field.id : '';
  const scrollIds = ['unassigned-guest-results','reception-table-scroll'];
  const restoreReception = isReceptionOverview();
  const offsets = restoreReception && scrollIds.map(id=>$('#'+id)?.scrollTop);
  const focusId = restoreReception && /^reception-(guest-|chair-|details-|floor-|choose-chair$|table-scroll$)/.test(field?.id)
    ? field.id : '';
  if (receptionSelection && restoreReception && canAssignGuests(data) &&
      (data.seating_revisions.reception || 0)!==receptionSelection.revision) {
    clearReceptionSelection('The reception plan changed. Review the updated board and select the guest again.');
  }
  if (data.shared) renderSharedWedding();
  else renderFullWedding();
  if (isReceptionOverview() && data.reception_layout && receptionView==='floor') {
    const viewport = $('#reception-floor-viewport');
    if (viewport) floorControls=mountReceptionFloor(viewport,floorCamera,{
      canStartMove:()=>canEditFeature(data,'seating') && !api.pending, saveMove:dragReceptionTable,
      onGestureEnd:finishReceptionGesture
    });
  }
  if (offsets && tab==='seating') {
    scrollIds.forEach((id,index)=>{
      const region = $('#'+id);
      if (region && offsets[index]!==undefined) region.scrollTop=offsets[index];
    });
    updateReceptionControls();
  }
  const nextSearch = searchFocused && $('#'+field.id);
  if (nextSearch) {
    nextSearch.focus({preventScroll:true});
    nextSearch.setSelectionRange(...searchSelection);
  }
  if (selectFocused) document.getElementById(field.id)?.focus({preventScroll:true});
  if (focusId && tab==='seating') {
    const next = document.getElementById(focusId);
    const table = field.dataset.id;
    const fallback = field.dataset.action==='reception-chair' && document.getElementById('reception-details-'+table);
    (next && !next.closest('[hidden]') ? next : fallback || $('#f-seating-search'))?.focus({preventScroll:true});
  }
  const nextDropdown = dropdown && $('#'+dropdown.id);
  if (nextDropdown) nextDropdown.open=true;
  if (filterFocus) $('#'+filterFocus)?.focus({preventScroll:true});
  displayCurrentPhotos();
  renderedContext=renderContext();
}
function renderFullWedding() {
  document.body.classList.toggle('printing-itinerary',tab==='itinerary');
  document.body.classList.toggle('printing-menu',tab==='menu');
  renderAccount();
  if (tab==='archive' && !Array.isArray(data.archive_entries)) tab='budget';
  if (tab==='inventory' && !Array.isArray(data.inventory)) tab='budget';
  const section = plannerSections[tab];
  const primary = section.primary?.() ?? '';
  const showAisle = isAisleOpen();
  document.title=data.wedding.name+' · Our Big Day';
  const chrome = `<section class="intro"><div><p class="eyebrow">${data.members.map(m=>esc(m.display_name)).join(' + ')}</p><h1>${esc(data.wedding.name)}</h1><p class="intro-note">A little planning. A lot of love.</p>${countdown(data.wedding.wedding_date,today())}<p class="wedding-meta">${data.wedding.wedding_date?esc(displayDate(data.wedding.wedding_date)):'Our date is still a beautiful possibility'}<span>·</span>${esc(data.wedding.currency)}</p></div><div class="actions">${primary}</div></section>
    <div class="section-head utility-bar"><small id="sync" class="sync-status">${esc(syncStatus)}</small><div class="actions">${api.pending?btn('retry','Retry pending save'):''}${btn('refresh','Refresh')}${aisleReady(data.wedding)?`<button type="button" class="secondary" id="ask-aisle" data-action="aisle-toggle" aria-expanded="${showAisle}">Ask Aisle</button>`:''}${btn('settings','Wedding settings')}${btn('export','Budget CSVs')}</div></div>
    ${showAisle ? renderAisle(data,$('#f-aisle-vendor')?.value) : ''}
    <nav class="planner-nav" id="planner-sections" aria-label="Planner sections">${plannerFeatures.filter(([id])=>(id!=='archive'||Array.isArray(data.archive_entries)) && (id!=='inventory'||Array.isArray(data.inventory))).map(([id,label],index)=>`<button type="button" data-action="tab-${id}" class="secondary" aria-pressed="${tab===id}"><span aria-hidden="true">${String(index+1).padStart(2,'0')}</span>${label}</button>`).join('')}</nav>`;
  renderPlanner(chrome,section.render());
  updateBackToTop();
}
function displayCurrentPhotos() {
  if (tab==='inventory') void inventory.pictures($('#main'));
  if (tab === 'vendors') void displayPhotos(data.vendor_photos,'storage_path','data-photo',vendorPhotoCache);
  if (tab === 'menu') void displayPhotos(data.menu_options,'photo_path','data-menu-photo',menuPhotos);
}
function showSeatingUnit(id) {
  clearReceptionSelection();
  seatingUnit=id; render();
  const heading=id?$('#unit-title'):$('#f-seating-unit');
  heading?.focus();
}
function editSeating(action,id,event) {
  if(action==='person' && data.seating_ready && !data.seating_units.some(u=>u.event===event && u.capacity>0)){
    tab='seating'; seatingEvent=event; showSeatingUnit(''); return;
  }
  return seatingForm(action,id,{data,event,selectedId:tab==='seating'?seatingUnit:'',openForm,
    save:saveSeating});
}
function saveSeating(plan,expected,command) {
  return operation('rpc/change_seating',{w:weddingId,plan,expected,request_id:crypto.randomUUID(),command});
}
function renderSeatingChart() {
  return renderSeating(data,seatingEvent,seatingUnit,{
    readOnly:!canEditFeature(data,'seating'),canDelete:canDeleteFeature(data,'seating'),
    canSeeGuests:canViewFeature(data,'guests'),canAssign:canAssignGuests(data),search:seatingSearch,
    selectedGuest:receptionSelection?.guestId,filters:seatingFilters,view:receptionView
  });
}
function isReceptionOverview() {
  return tab==='seating' && seatingEvent==='reception' && !seatingUnit && data?.seating_ready;
}
function changeReceptionView(view) {
  if (!isReceptionOverview() || !data.reception_layout || !['grid','floor'].includes(view)) return;
  if (view===receptionView) return;
  receptionView=view;
  render();
  $('#reception-floor-view-'+view)?.focus({preventScroll:true});
}
function editableReceptionLayout() {
  if (!isReceptionOverview() || receptionView!=='floor' || !data.reception_layout || !canEditFeature(data,'seating')) {
    throw new Error('You need Seating Edit to change the floor plan.');
  }
  if (api.pending) throw new Error('Use Retry pending save before changing the floor plan.');
  return data.reception_layout;
}
async function resizeReceptionRoom(change) {
  const layout = editableReceptionLayout();
  if (!layout.room) return;
  const room = receptionFloor(seatingPlan(data,'reception').units,layout.positions,layout.room);
  if (!canResizeReceptionFloor(room,change)) return;
  const epoch = sessionEpoch, grants = grantsRevision;
  notify('Resizing the floor plan…');
  await operation('rpc/resize_reception_room',{
    w:weddingId,expected:layout.revision,request_id:crypto.randomUUID(),size_change:change
  });
  if (epoch!==sessionEpoch || grants!==grantsRevision) return;
  notify('Floor plan is now '+change+'.');
  await reloadAfterSave();
  if (epoch===sessionEpoch && isReceptionOverview() && document.activeElement===document.body) {
    const button = $('#reception-floor-resize-'+change);
    (button?.disabled ? $('#reception-floor-zoom-fit') : button)?.focus({preventScroll:true});
  }
}
function saveReceptionPosition(id,point,expected) {
  const layout = editableReceptionLayout();
  if (layout.revision!==expected) throw new Error('The floor plan changed. Refresh and move the table again.');
  const units = seatingPlan(data,'reception').units;
  if (!units.some(unit=>unit.id===id)) throw new Error('This reception table is unavailable. Refresh and try again.');
  const limit = floorPositionLimits(receptionFloor(units,layout.positions,layout.room));
  if (!validFloorPosition(point) || point.x>limit.x || point.y>limit.y) {
    throw new Error('Choose a position within the reception room.');
  }
  return operation('rpc/change_reception_layout',{w:weddingId,expected,request_id:crypto.randomUUID(),unit_id:id,...point});
}
function editReceptionPosition(id) {
  const layout = editableReceptionLayout();
  const units = seatingPlan(data,'reception').units, unit = units.find(unit=>unit.id===id);
  if (!unit) throw new Error('This reception table is unavailable. Refresh and try again.');
  const room = receptionFloor(units,layout.positions,layout.room), point = room.positions.get(id);
  const limit = floorPositionLimits(room);
  const field = (axis,label,max)=>input(axis,label,point[axis],'number',`required min="0" step="1" max="${max}"`);
  openForm('Move '+unit.label,
    '<p>Positions are measured from the top-left corner of the room.</p>'+
    field('x','From the left',limit.x)+field('y','From the top',limit.y),
    fields=>saveReceptionPosition(id,{x:Number(fields.x),y:Number(fields.y)},layout.revision),'Save position');
}
async function dragReceptionTable(id,point,expected) {
  const epoch=sessionEpoch, grants=grantsRevision;
  const current=()=>sessionEpoch===epoch && grantsRevision===grants;
  try {
    const save=saveReceptionPosition(id,point,expected);
    notify('Saving table position…');
    await save;
    if (!current()) return;
    notify('Table position saved.');
    await reloadAfterSave();
  } catch(error) {
    if (current()) {
      notify(errorMessage(error),true);
      if (api.pending) render();
    }
    throw error;
  }
}
function activeReceptionPlan() {
  if (isReceptionOverview() && canAssignGuests(data)) return seatingPlan(data,'reception');
}
function clearReceptionSelection(message='') {
  receptionSelection=null;
  receptionDrag=null;
  receptionMessage=message;
}
function updateReceptionControls() {
  const status = $('#reception-status');
  if (!status) return;
  const selected = receptionSelection?.guestId;
  const bar = $('#reception-placement-actions');
  const workspace = $('#reception-workspace');
  bar.hidden=!selected || !!receptionDrag;
  workspace.classList.toggle('choosing-chair',!!selected);
  workspace.querySelectorAll('[data-action="reception-guest"]').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.id===selected));
  });
  const message = receptionMessage || (selected
    ? `Choose an open chair for ${receptionSelection.label}.`
    : status.dataset.guide);
  if (status.textContent!==message) status.textContent=message;
}
function selectReceptionGuest(id) {
  const plan = activeReceptionPlan();
  if (!plan || receptionSaving) return false;
  if (api.pending) throw new Error('Use Retry pending save before assigning a chair.');
  const guest = unassignedGuests(plan).find(g=>g.id===id);
  if (!guest) return false;
  receptionSelection={guestId:id,revision:plan.revision,label:guestLabel(guest)};
  receptionMessage='';
  return true;
}
function cancelReceptionSelection(focusGuest=false) {
  const id = receptionSelection?.guestId;
  clearReceptionSelection('Selection canceled.');
  updateReceptionControls();
  if (focusGuest && id) (document.getElementById('reception-guest-'+id) || $('#f-seating-search'))?.focus({preventScroll:true});
}
function chooseReceptionChair() {
  const plan = activeReceptionPlan(), selection = receptionSelection;
  if (!plan || !selection || receptionSaving) return;
  if (api.pending) throw new Error('Use Retry pending save before assigning a chair.');
  const choices = plan.units.filter(unit=>plan.byUnit.get(unit.id).length < unit.capacity);
  if (!choices.length) throw new Error('All reception tables are full.');
  openForm('Choose a reception chair',`<p>Seat ${esc(selection.label)}.</p>`+
    select('reception-destination','Reception table',choices.map(u=>[u.id,`${u.label} · chairs 1–${u.capacity}`]))+
    input('reception-number','Chair number','','number','required min="1" step="1"'), async fields=>{
      const current = activeReceptionPlan();
      if (!current) throw new Error('You need Seating Edit and Guest list View to assign a chair.');
      const {guest,unit,command} = receptionAssignment(current,selection,fields['reception-destination'],Number(fields['reception-number']));
      await saveSeating('reception',selection.revision,command);
      if (receptionSelection===selection) clearReceptionSelection(`${guestLabel(guest)} assigned to ${unit.label}, chair ${command.seat}.`);
    },'Assign chair');
}
async function placeReceptionGuest(unitId,seat) {
  const plan = activeReceptionPlan(), selection = receptionSelection;
  if (!plan || receptionSaving) return;
  if (!selection) {
    receptionMessage='Select a guest first, then choose an open chair.';
    updateReceptionControls();
    return;
  }
  const epoch = sessionEpoch, accessRevision = grantsRevision;
  const current = () => epoch===sessionEpoch && accessRevision===grantsRevision;
  try {
    if (api.pending) throw new Error('Use Retry pending save before assigning a chair.');
    const {guest,unit,command} = receptionAssignment(plan,selection,unitId,seat);
    receptionSaving=true;
    clearReceptionSelection(`Saving ${guestLabel(guest)} to ${unit.label}, chair ${seat}…`);
    updateReceptionControls();
    await saveSeating('reception',selection.revision,command);
    if (!current()) return;
    await reloadAfterSave();
    if (!current()) return;
    receptionMessage=`${guestLabel(guest)} assigned to ${unit.label}, chair ${seat}.`;
    if (!isReceptionOverview()) notify(receptionMessage);
  } catch (error) {
    if (!current()) return;
    clearReceptionSelection(`Could not assign the chair. ${errorMessage(error)}`);
    if (api.pending) render();
    if (!isReceptionOverview()) notify(receptionMessage,true);
    else if (document.activeElement?.id==='reception-choose-chair') $('#f-seating-search')?.focus({preventScroll:true});
  } finally {
    if (current()) {
      receptionSaving=false;
      if (isReceptionOverview()) updateReceptionControls();
    }
  }
}
function updateBackToTop() {
  const nav=document.querySelector('.planner-nav');
  $('#back-to-top').hidden=!nav || nav.getBoundingClientRect().bottom>0;
}
window.addEventListener('scroll',updateBackToTop,{passive:true});
window.addEventListener('resize',updateBackToTop);
$('#back-to-top').onclick=()=>{
  const current=document.querySelector('.planner-nav [aria-pressed="true"]');
  current?.focus({preventScroll:true});
  $('#planner-sections')?.scrollIntoView({block:'start'});
};
function renderBudget() {
  const room = data.wedding.cap_cents - totals.forecast;
  const next = totals.upcoming[0];
  return `<div class="cards"><article class="card feature forecast-card"><a class="forecast-link" href="#expenses">Forecast</a><span class="amount">${fmt(totals.forecast)}</span><small>${totals.unknown ? `${totals.unknown} item(s) awaiting estimate; total incomplete` : 'One price per expense'}</small></article>
    <article class="card"><a href="#payments">Paid, net of refunds</a><span class="amount">${fmt(totals.paid)}</span></article><article class="card"><a href="#expenses">Still owed</a><span class="amount">${fmt(totals.owed)}</span><small>Booked expenses only · ${fmt(totals.credit)} vendor credit</small></article><article class="card"><a href="#expenses">${room < 0 ? 'Over wedding cap' : 'Budget room'}</a><span class="amount ${room < 0 ? 'warning' : ''}">${fmt(Math.abs(room))}</span><small>Cap ${fmt(data.wedding.cap_cents)}${totals.unknown ? ' · provisional' : ''}</small></article></div>
    <section class="panel"><div class="section-head"><h2>Next payment</h2><a href="#installments">All installments</a></div>${next ? `<p><strong>${fmt(next.remaining)}</strong> · ${esc(next.label)} · ${esc(expenseName(next.expense_id))}</p><p>${canSeeVendors()?esc(vendorName(data.expenses.find(e => e.id === next.expense_id)?.vendor_id))+' · ':''}Due ${esc(next.due_date)} ${next.due_date < today() ? '<span class="warning">Overdue</span>' : ''}</p>${canEditBudget()?btn('payment-installment', 'Record payment', next.id):''}` : '<p class="muted">No outstanding installments. Add a due date to a booked expense below.</p>'}
    <p class="muted">${fmt(totals.allocated)} allocated to budgeted amounts · ${fmt(data.wedding.cap_cents - totals.allocated)} left to allocate</p></section>
    ${plannerOverview(data,today(),{showGuests:canViewFeature(data,'guests'),showChecklist:canViewFeature(data,'planning')})}
    <div class="twocol"><section class="panel"><div class="section-head"><h2>Budget vs. paid</h2><select aria-label="Chart comparison" id="comparison"><option value="paid" ${comparison==='paid'?'selected':''}>Paid</option><option value="forecast" ${comparison==='forecast'?'selected':''}>Forecast</option></select></div><div class="legend"><span>Top · budgeted amounts</span><span>Bottom · paid / forecast</span></div><div id="bars">${bars(comparison)}</div></section><section class="panel"><h2>Spending breakdown</h2>${renderSpendingBreakdown(totals,fmt)}</section></div>
    <section class="panel"><div class="section-head"><h2>Category amounts & overages</h2>${canEditBudget()?btn('category-new', 'Add category'):''}</div><p class="muted">Budgeted amounts come from the expenses in each category. Select a category to see its items.</p><div class="table-wrap"><table><thead><tr><th>Category</th><th>Budgeted amount</th><th>Forecast</th><th>Paid</th><th>Forecast vs. budgeted amount</th><th></th></tr></thead><tbody>${totals.categories.map(c => `<tr><td>${btn('filter-category', esc(c.name), c.id)}</td><td>${fmt(c.target)}</td><td>${fmt(c.forecast)}${c.unknown ? ' + unknown' : ''}</td><td>${fmt(c.paid)}</td><td class="${c.forecast > c.target ? 'warning' : 'good'}">${variance(c.forecast - c.target)}</td><td>${canEditBudget()?btn('category-edit', 'Rename', c.id):''}${canDeleteBudget()&&data.feedback_ready?btn('category-delete','Delete',c.id):''}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="panel" id="expenses"><div class="section-head"><h2>Expenses</h2>${select('category-filter', 'Filter category', [['', 'All categories'], ...opts(data.categories)], selectedCategory)}</div>${expenseTable(totals.rows.filter(e => !selectedCategory || e.category_id === selectedCategory))}</section>
    ${selectedExpense ? renderExpense(selectedExpense) : ''}
    ${renderInstallments()}${renderPayments()}`;
}
function variance(value) { return `${fmt(Math.abs(value))} ${value > 0 ? 'over' : value < 0 ? 'under' : 'on budget'}`; }
function bars(key) {
  const max = Math.max(1, ...totals.categories.flatMap(c => [c.target, Math.abs(c[key])]));
  return totals.categories.map(c => `<div class="bar-row"><a href="#expenses" data-action="filter-category" data-id="${c.id}">${esc(c.name)}</a><small> · ${fmt(c.target)} budgeted / ${fmt(c[key])} ${key}</small><svg role="img" aria-label="${esc(c.name)}: ${esc(fmt(c.target))} budgeted; ${esc(fmt(c[key]))} ${key}" viewBox="0 0 100 9" width="100%" height="25" preserveAspectRatio="none"><rect width="100" height="9" fill="var(--lavender)"/><rect width="${c.target/max*100}" height="4" fill="var(--bar-target)"/><rect y="5" width="${Math.abs(c[key])/max*100}" height="4" fill="${c[key]<0?'#a4424c':'var(--green)'}"/></svg></div>`).join('') || '<p class="empty">Add a category and an expense to begin.</p>';
}
function expenseTable(rows) {
  return rows.length ? `<div class="table-wrap"><table><thead><tr><th>Expense / vendor</th><th>Budgeted amount</th><th>Forecast</th><th>Paid</th><th>Owed / credit</th><th>Actions</th></tr></thead><tbody>${rows.map(e => `<tr><td><strong>${esc(e.title)}</strong><small>${canSeeVendors()?`${esc(vendorName(e.vendor_id))} · `:''}${e.agreed_cents === null ? 'Planning' : 'Booked'}</small></td><td>${fmt(e.target_cents)}</td><td>${fmt(e.forecast)}${e.variance !== null ? `<small class="${e.variance > 0 ? 'warning' : ''}">${variance(e.variance)}</small>` : ''}</td><td>${fmt(e.paid)}</td><td>${fmt(e.owed)}${e.credit ? `<small>${fmt(e.credit)} credit</small>` : ''}</td><td>${btn('expense-open', canSeeVendors()?'Details & quotes':'Details', e.id)}${canEditBudget()?btn('payment-expense', 'Payment / refund', e.id):''}${canDeleteBudget()&&data.feedback_ready?btn('expense-delete','Delete',e.id):''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No expenses here yet. Add a planned expense or a purchase paid in full.</p>';
}
function renderQuote(q, expense) {
  const vendor = data.vendors.find(v => v.id === q.vendor_id);
  const booked = q.id === expense?.booked_quote_id;
  const preferred = q.id === expense?.preferred_quote_id;
  return `<article class="quote ${preferred ? 'preferred' : ''}">
    <h3>${esc(q.package_name)}</h3><p>${esc(vendorName(q.vendor_id))}</p><p class="muted">${esc([vendor?.contact_name,vendor?.email,vendor?.phone].filter(Boolean).join(' · '))} ${websiteLink(vendor?.website||'')}</p>
    ${data.vendor_packages_ready
      ? packagePrice(q,data.wedding)+renderPackageTerms(q,data.wedding.currency)
      : `<p class="amount">${fmt(quoteTotal(q))}</p><small>${quotePriceBasis(q,data.wedding.currency)}</small>
        <p class="preline">${esc(q.details)}</p><p class="preline">${esc(q.notes)}</p>`}
    <p>Rating: ${q.rating ? `${q.rating}/5` : 'Not rated'}</p>
    ${data.vendor_packages_ready && expense ? `<p>Linked Budget expense · ${esc(expense.title)}</p>` : ''}
    ${booked ? '<p class="badge">BOOKED · preserved offer</p>' : `
      ${preferred ? '<p class="badge">PREFERRED</p>' : ''}
      <div class="actions">${canEditVendors()?btn('quote-edit',data.vendor_packages_ready?'Edit package':'Edit quote',q.id):''}
      ${data.vendor_packages_ready && !q.expense_id && canAddQuote(data) && data.expenses.length
        ? btn('package-link','Link Budget expense',q.id) : ''}
      ${expense?.agreed_cents===null&&canSelectQuote(data)&&quoteTotal(q)!=null?btn('prefer','Prefer this quote',q.id)+btn('book-quote','Book this package',q.id):''}</div>`}
  ${data.comparison_ready?btn('compare-quote','Compare package',q.id):''}
  ${data.feedback_ready&&canDeleteVendors()&&!booked?btn('quote-delete',data.vendor_packages_ready?'Delete package':'Delete quote',q.id):''}</article>`;
}
function renderExpense(id) {
  const e = data.expenses.find(e => e.id === id); if (!e) return '';
  const quotes = data.quotes.filter(q => q.expense_id === id);
  return `<section class="panel" id="expense-detail"><div class="section-head"><h2>${esc(e.title)}</h2><div class="actions">${canEditBudget()?btn('expense-edit', 'Edit expense', id)+(e.agreed_cents!==null?btn('amend','Amend agreement',id)+(data.feedback_ready?btn('unbook','Unbook agreement',id):'')+btn('installment-new','Add installment',id):btn('book','Book expense',id)):''}${canAddQuote(data)?btn('quote-new','Add quote',id):''}</div></div><p>${esc(e.notes)}</p>
    ${e.menu_linked?`<p class="good">Linked menu estimate: <strong>${fmt(e.menu_estimate_cents)}</strong>. ${e.agreed_cents!==null?'The booked agreement remains the Forecast.':'The menu supplies Forecast while linked, ahead of quotes or the budgeted amount.'} ${btn('tab-menu','Review Our Menu')}</p>`:''}
    ${e.agreed_cents !== null ? `<p>Agreed price: <strong>${fmt(e.agreed_cents)}</strong>. Quote and menu edits do not change this agreement.</p>` : canSeeVendors()?`<p class="muted">Compare offers below. ${e.menu_linked?'Unlink the menu to use the preferred quote or budgeted amount in Forecast.':'Prefer one to use its total in the forecast.'}</p>`:''}
    ${canSeeVendors()?`<div class="quote-grid">${quotes.map(q => renderQuote(q,e)).join('') || '<p class="empty">No quotes yet. Add offers for this job to compare packages side by side.</p>'}</div>`:''}
    ${canSelectQuote(data)&&e.agreed_cents===null&&e.preferred_quote_id?btn('clear-preferred',e.menu_linked?'Clear preferred quote (menu stays linked)':'Use budgeted amount instead',e.id):''}
    ${data.amendments.filter(a => a.expense_id === id).map(a => `<p><small>Amendment ${esc(a.created_at.slice(0,10))} · ${fmt(a.previous_cents)} → ${a.agreed_cents===null?'Unbooked':fmt(a.agreed_cents)} · ${esc(a.reason)} · ${esc(memberName(a.entered_by))}</small></p>`).join('')}
    <p class="muted">Installment schedule: ${fmt(data.installments.filter(i => i.expense_id === id).reduce((s,i) => s+i.amount_cents,0))} · Agreed: ${fmt(e.agreed_cents)}. Unlinked payments need reconciliation against the schedule.</p></section>`;
}
function renderInstallments() {
  return `<section class="panel" id="installments"><h2>Installments & due dates</h2><p class="muted">Balances use linked payments and refunds. Unlinked transactions are included in the expense balance, but do not settle an installment.</p>${data.installments.length ? `<div class="table-wrap"><table><thead><tr><th>Due</th><th>Expense / installment</th><th>Scheduled</th><th>Remaining</th><th></th></tr></thead><tbody>${data.installments.map(i => {
    const balance = installmentBalance(i, data.payments);
    return `<tr><td>${esc(i.due_date)}${balance > 0 && i.due_date < today() ? '<small class="warning">Overdue</small>' : ''}</td><td>${esc(expenseName(i.expense_id))}<small>${esc(i.label)}</small></td><td>${fmt(i.amount_cents)}</td><td>${fmt(Math.max(0,balance))}${balance < 0 ? `<small>${fmt(-balance)} credit</small>` : ''}</td><td>${canEditBudget()?btn('payment-installment','Payment / refund',i.id)+btn('installment-edit','Edit',i.id):''}${canDeleteBudget()&&data.feedback_ready?btn('installment-delete','Delete',i.id):''}</td></tr>`;
  }).join('')}</tbody></table></div>` : '<p class="empty">Open a booked expense to add its deposit and balance dates.</p>'}</section>`;
}
function renderPayments() {
  return `<section class="panel" id="payments"><h2>Payment ledger</h2><p class="muted">${data.feedback_ready?'Edit or delete incorrect records below. Changes keep a private history and update balances; they do not move money.':'Payments are preserved. Record an offsetting transaction to correct a mistake.'} ${fmt(totals.unallocated)} net payments are not linked to installments.</p>${data.payments.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Expense / installment</th><th>Type / amount</th><th>Payer / entered by</th><th>Notes / actions</th></tr></thead><tbody>${[...data.payments].reverse().map(p => `<tr><td>${esc(p.paid_on)}</td><td>${esc(expenseName(p.expense_id))}<small>${esc(data.installments.find(i => i.id === p.installment_id)?.label || (p.installment_id?'Schedule paused while unbooked':'Unallocated — reconcile if scheduled'))}</small></td><td>${esc(p.kind)}<small>${fmt(p.amount_cents)}</small></td><td>${esc(memberName(p.payer_id))}<small>Entered by ${esc(memberName(p.entered_by))}</small></td><td>${esc(p.notes)}${data.feedback_ready?(canEditBudget()?btn('payment-edit','Edit',p.id):'')+(canDeleteBudget()?btn('payment-delete','Delete',p.id):'')+btn('payment-history','History',p.id):''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Your first deposit, purchase, or refund will appear here.</p>'}</section>`;
}
function renderVendorTours(tours) {
  if (!tours.length) return '<p class="muted">No upcoming tours.</p>';
  return `<section class="vendor-tours"><h4>Scheduled tours</h4><ul>${tours.map(tour=>`<li><strong>${esc(tour.title)}</strong><br><time datetime="${esc(tour.date)}">${esc(displayDate(tour.date))}</time> · ${esc(tour.time || 'All day')}${tour.location?' · '+esc(tour.location):''}</li>`).join('')}</ul></section>`;
}
function renderVendors() {
  if (data.comparison_ready && vendorComparison.open) return vendorComparison.render();
  const seeSchedule = data.feedback_ready && canViewFeature(data,'schedule');
  const canSchedule = data.feedback_ready && canScheduleVendorVisit(data);
  const tours = seeSchedule ? upcomingVendorTours(data.events,today()) : [];
  const budget = canViewVendorExpense(data);
  return `<section class="panel"><div class="section-head"><h2>Our Vendors &amp; Quotes</h2><div class="actions">${data.comparison_ready?btn('compare-home','Compare vendors'):''}
    ${canEditVendors()?btn('vendor-new','Add vendor','',''):''}
    ${data.vendor_criteria_ready&&data.quotes.length&&canEditVendors()?btn('package-criteria','Apply criteria to packages'):''}</div></div>
    ${[...data.vendors].sort((a,b)=>(b.rating||0)-(a.rating||0)||a.name.localeCompare(b.name)).map(v => {
      const rows = budget ? totals.rows.filter(e=>e.vendor_id===v.id&&e.agreed_cents!==null) : [];
      const quotes = data.shared || data.vendor_packages_ready ? data.quotes.filter(q=>q.vendor_id===v.id) : [];
      return `<article class="panel"><div class="section-head"><h3>${esc(v.name)}</h3><div class="actions">
        ${data.comparison_ready?btn('compare-vendor','Compare',v.id):''}
        ${canEditVendors()?btn('vendor-edit','Edit details',v.id)+(data.feedback_ready?btn('photo-new','Attach picture',v.id):''):''}
        ${!data.vendor_packages_ready&&data.shared&&canAddQuote(data)&&data.expenses.length?btn('vendor-quote-new','Add quote',v.id):''}
        ${canSchedule?btn('event-vendor','Schedule visit',v.id):''}
        ${data.feedback_ready&&canDeleteVendors()?btn('vendor-delete','Delete',v.id):''}</div></div>
        <p>${esc([v.contact_name,v.email,v.phone].filter(Boolean).join(' · '))}</p><p class="vendor-website">${websiteLink(v.website)}</p>
        <p>${esc(v.vendor_kind==='venue'?'Venue':'Vendor')} · ${v.rating?`${v.rating}/5 overall rating`:'Not rated yet'}</p>
        ${seeSchedule?renderVendorTours(tours.filter(tour=>tour.vendor_id===v.id)):''}
        ${v.next_step?`<p><strong>Next step</strong> · ${esc(v.next_step)}</p>`:''}${vendorPhotos(v.id)}
        ${v.notes?`<p class="preline">${esc(v.notes)}</p>`:''}
        ${canEditVendors()?btn('vendor-note','Add note',v.id):''}
        ${data.menu_ready&&canViewVendorDishes(data)?`<p>${data.menu_options.filter(o=>o.vendor_id===v.id).length} menu dishes ${btn('menu-vendor-open','View dishes',v.id)}</p>`:''}
        ${data.vendor_packages_ready ? `<section class="vendor-packages"><div class="section-head"><h4>Packages</h4>
          ${canEditVendors()?btn('package-new','Add package',v.id):''}</div>
          ${quotes.length ? quotes.map(q=>renderQuote(q,budget?data.expenses.find(e=>e.id===q.expense_id):undefined)).join('')
            : '<p class="empty">No packages yet.</p>'}</section>`
          : quotes.length?`<div class="quote-grid">${quotes.map(q=>renderQuote(q,budget?data.expenses.find(e=>e.id===q.expense_id):undefined)).join('')}</div>`:''}
        ${budget?(rows.length?expenseTable(rows):'<p class="muted">No booked expenses yet.</p>'):''}</article>`;
    }).join('')||'<p class="empty">No vendors yet.</p>'}</section>
    ${budget?`<section class="panel"><h2>Compare offers by expense</h2>${expenseTable(totals.rows)}</section>${selectedExpense?renderExpense(selectedExpense):''}`:''}`;
}
function openForm(title, fields, save, submitLabel='Save') {
  const revision = ++editorRevision;
  $('#save').hidden=false;
  $('#dialog-title').textContent = title; $('#fields').innerHTML = fields; $('#form-error').textContent = '';
  $('#save').disabled = false; $('#cancel').disabled = false; $('#save').textContent = api.pending ? 'Retry original save' : submitLabel;
  $('#edit-form').onsubmit = async event => {
    event.preventDefault(); $('#form-error').textContent=''; $('#save').disabled = true; $('#cancel').disabled = true;
    try {
      if (api.pending) await api.retryPending(); else await save(Object.fromEntries(new FormData(event.currentTarget)));
      if (revision !== editorRevision) return;
      dialog.close(); notify('Saved.'); await reloadAfterSave();
    } catch (error) {
      if (revision !== editorRevision) return;
      const message = $('#form-error');
      message.textContent = errorMessage(error);
      message.scrollIntoView({block:'nearest'});
      $('#save').textContent = api.pending ? 'Retry original save' : submitLabel;
    } finally {
      if (revision === editorRevision) { $('#save').disabled = false; $('#cancel').disabled = false; }
    }
  };
  editor.open();
}
function operation(path, body, method = 'POST', prefer = 'return=representation') {
  const requiredGrants = data.shared ? scopedSaveRequirements(path,body,data) : null;
  const queued = { path, weddingId, requiredGrants, options: { method, body, prefer } };
  if (data.shared && !canRetryScopedSave(queued,data)) throw new Error('Your access changed. Refresh and try again.');
  return api.mutate(queued);
}
function update(table, record, changes) {
  return operation(`${table}?id=eq.${record.id}&version=eq.${record.version}`, { ...changes, version: record.version }, 'PATCH');
}
async function saveAisle(changes) {
  if (api.pending) throw new Error('Retry the pending save before updating Aisle.');
  const epoch = sessionEpoch;
  aisleOpen=true;
  await update('weddings', data.wedding, changes);
  if (epoch !== sessionEpoch) return;
  await reloadAfterSave();
  if (epoch === sessionEpoch && isAisleOpen()) $('#aisle-title')?.focus();
}
function insert(table, record) {
  return operation(table, { id: crypto.randomUUID(), wedding_id: weddingId, ...record }, 'POST', 'return=representation,resolution=ignore-duplicates');
}
function settingsForm(guided = false) {
  if (data.shared) return;
  const w = data.wedding;
  const currencyLocked=data.expenses.length||data.menu_options.some(o=>o.unit_cents!==null);
  const advanceAisle = aisleReady(w) && (w.aisle_step === 'settings' || (guided && !w.aisle_step));
  openForm(guided ? 'Your wedding details' : 'Wedding settings',
    input('name','Wedding name',w.name,'text','required maxlength="120"')
    + colorFields(w,guided)
    + select('currency','Currency (two decimal places)', ['USD','CAD','GBP','EUR','AUD','NZD'].map(c => [c,c]),w.currency)
    + amount('cap',guided?'Wedding budget (optional)':'Wedding cap',guided && !w.cap_cents ? null : w.cap_cents,!guided)
    + input('wedding_date','Wedding date (optional)',w.wedding_date || '','date')
    + (data.planner_ready?input('planning_headcount','Planning guest count (optional)',w.planning_headcount??'','number','min="0" max="100000" step="1"'):'')
    + select('time_zone','Time zone',timeZones(w.time_zone),w.time_zone)
    + '<p class="muted">Currency is fixed after your first expense or recorded menu or package price. Dates follow your wedding’s time zone. Planning headcount is a starting point for new per-guest quotes. Existing offers keep their saved count.</p>',
    f => update('weddings',w,{
      ...colorChanges(w,f),
      name:f.name.trim(),currency:f.currency,cap_cents:cents(f.cap,guided) ?? 0,
      wedding_date:f.wedding_date || null,time_zone:f.time_zone.trim(),
      ...(data.planner_ready?{planning_headcount:f.planning_headcount===''?null:Number(f.planning_headcount)}:{}),
      ...(advanceAisle?{aisle_step:'first_action'}:{})
    }));
  bindColors($('#fields'),w);
  if (currencyLocked) $('#f-currency').disabled = true;
  // Disabled controls are omitted from FormData; retain the original currency.
  if (currencyLocked) { const hidden = document.createElement('input'); hidden.type='hidden'; hidden.name='currency'; hidden.value=w.currency; $('#fields').append(hidden); }
}
const checkbox = (name,label,checked=false) => `<label class="check-label"><input type="checkbox" name="${name}" value="on" ${checked?'checked':''}> <span>${esc(label)}</span></label>`;
function requirePlanner() {
  if(data.planner_ready)return true;
  notify('The shared planning features are being prepared. Your budget is ready to use.');return false;
}
function householdForm(id) {
  if(!requirePlanner())return;
  const household=data.invitations.find(i=>i.id===id), householdId=household?.id||crypto.randomUUID();
  const fields=input('household_name','Household name',household?.household_name||'','text','required maxlength="160" placeholder="The Rivera family"')
    +(!household?area('guest_names','Guest names · one per line')+input('unnamed_count','Unnamed companions',0,'number','required min="0" max="20" step="1"')+(data.feedback_ready?select('invited_by','Guests from',attributionOptions(data.members)):'')+'<p class="muted">Each name and each unnamed companion is one invited seat.</p>':'')
    +input('contact_email','Household email',household?.contact_email||'','email','maxlength="254"')
    +input('phone','Phone',household?.phone||'','tel','maxlength="100"')
    +area('mailing_address','Mailing address',household?.mailing_address||'')
    +input('save_the_date_sent_on','Save-the-date sent on',household?.save_the_date_sent_on||'','date')
    +input('invitation_sent_on','Formal invitation sent on',household?.invitation_sent_on||'','date')
    +area('notes','Household notes',household?.notes||'');
  openForm(household?'Edit household':'Invite your people',fields,async f=>{
    const record={household_name:f.household_name.trim(),contact_email:f.contact_email.trim(),phone:f.phone.trim(),mailing_address:f.mailing_address,
      save_the_date_sent_on:f.save_the_date_sent_on||null,invitation_sent_on:f.invitation_sent_on||null,notes:f.notes};
    if(household)return saveGuestRecord('invitations',household,record);
    const guests=householdGuests(f.guest_names,Number(f.unnamed_count)).map(g=>({...g,id:crypto.randomUUID(),...(data.feedback_ready?{invited_by:f.invited_by||null}:{})}));
    return operation(data.shared?'rpc/create_shared_household':'rpc/create_household',
      {i:{...record,id:householdId,wedding_id:weddingId},g:guests});
  });
  $('#f-mailing_address').maxLength=1000;
}
function guestForm(id,invitationId) {
  if(!requirePlanner())return;
  const guest=data.guests.find(g=>g.id===id), households=data.invitations.filter(i=>!i.archived||i.id===guest?.invitation_id);
  if(!households.length){householdForm();return;}
  // A missing Seating grant in the shared planner does not indicate a legacy schema.
  const legacyTableLabel = !data.shared && data.menu_ready && !data.seating_ready;
  openForm(guest?'Edit guest':'Add a guest',select('invitation_id','Household',households.map(i=>[i.id,i.household_name]),guest?.invitation_id||invitationId||households[0].id)
    +input('name','Guest name (blank for an unnamed companion)',guest?.name||'','text','maxlength="120"')
    +checkbox('is_companion','This guest is a companion',guest?.is_companion)
    +select('rsvp','Reply',[['pending','Awaiting reply'],['yes','Joyfully attending'],['no','Unable to attend']],guest?.rsvp||'pending')
    +(data.feedback_ready?select('invited_by','Guest from',attributionOptions(data.members),guest?.invited_by||''):'')
    +select('tag','Relationship',[['','No tag'],...GUEST_TAGS.map(t=>[t,t])],guest?.tag||'')
    +checkbox('gift_received','Gift received',guest?.gift_received)
    +'<fieldset class="dietary-options"><legend>Dietary needs · choose all that apply</legend>'
    +DIETARY_FLAGS.map(([key,label])=>checkbox(`diet_${key}`,label,guest?.dietary_flags?.includes(key))).join('')+'</fieldset>'
    +area('dietary_notes','Guest’s allergy or dietary request',guest?.dietary_notes||'')
    +area('caterer_confirmation','Caterer’s response / confirmation',guest?.caterer_confirmation||'')
    +(legacyTableLabel?input('meal_table','Caterer table label (optional)',guest?.meal_table||'','text','maxlength="100"')+'<p>Save guest details, then use Choose meals to record a dish for each course.</p>':''),f=>{
      const name=f.name.trim()||null,is_companion=f.is_companion==='on';
      if(!name&&!is_companion)throw new Error('Enter a name or mark this guest as an unnamed companion.');
      const record={...(legacyTableLabel?{meal_table:f.meal_table.trim()}:{}),...(data.feedback_ready?{invited_by:f.invited_by||null}:{}),invitation_id:f.invitation_id,name,is_companion,rsvp:f.rsvp,tag:f.tag,gift_received:f.gift_received==='on',
        dietary_flags:DIETARY_FLAGS.filter(([key])=>f[`diet_${key}`]==='on').map(([key])=>key),dietary_notes:f.dietary_notes,caterer_confirmation:f.caterer_confirmation};
      return saveGuestRecord('guests',guest,record);
    });
  $('#f-dietary_notes').maxLength=2000;$('#f-caterer_confirmation').maxLength=2000;
}
function saveGuestRecord(table,record,changes) {
  if (!data.shared) return record ? update(table,record,changes) : insert(table,changes);
  return operation('rpc/save_guest_record',{
    w:weddingId,kind:table,record_id:record?.id||crypto.randomUUID(),expected:record?.version??null,changes
  });
}
function djSongsForm() {
  if (!requirePlanner()) return;
  const task = djSongsTask(data.tasks);
  openForm(djSongsTitle,
    '<p>Keep one song per line with the artist and any requests. Group them under First dance, Must play, or Do not play.</p>'+
    area('notes','Songs and notes',task?.notes||'')+
    '<p class="muted">Saved in the shared checklist. Keep the task title “DJ songs” to use this shortcut.</p>',
    ({notes})=>{
      if (!task && !notes.trim()) throw new Error('Add a song or a note first.');
      return savePlanningRecord('tasks',task,task?{notes}:{title:djSongsTitle,planning_window:'6_9',notes});
    });
}

function taskForm(id) {
  if(!requirePlanner())return;
  const task=data.tasks.find(t=>t.id===id);
  openForm(task?'Edit our plan':'A little next step',input('title','What needs to happen?',task?.title||'','text','required maxlength="160"')
    +select('planning_window','Planning window',TASK_WINDOWS.map(w=>[w.id,w.label]),task?.planning_window||'12_plus')
    +input('due_date','Fixed due date (optional)',task?.due_date||'','date')
    +'<p class="muted">Leave the fixed date blank to follow your wedding date and planning window.</p>'
    +select('assignee_id','Who’s taking this one?',[['','Together / unassigned'],...data.members.map(m=>[m.user_id,m.display_name])],task?.assignee_id||'')
    +checkbox('completed','Already complete',task?.completed)+area('notes','Notes',task?.notes||''),f=>{
      const record={title:f.title.trim(),planning_window:f.planning_window,due_date:f.due_date||null,assignee_id:f.assignee_id||null,completed:f.completed==='on',notes:f.notes};
      return savePlanningRecord('tasks',task,record);
    });
}
async function seedTasks() {
  if(!requirePlanner())return;
  const records=STARTER_TASKS.map(([starter_key,planning_window,title])=>({id:crypto.randomUUID(),wedding_id:weddingId,starter_key,planning_window,title}));
  if (data.shared) await operation('rpc/seed_shared_checklist',{w:weddingId,records});
  else await operation('tasks?on_conflict=wedding_id,starter_key',records,'POST','return=representation,resolution=ignore-duplicates');
  notify('Your editable starter checklist is ready. Existing starter tasks were preserved.');await reloadAfterSave();
}
async function changePlannerRecord(table,id,fields) {
  const record=data[table].find(r=>r.id===id);if(!record)throw new Error('This record changed. Refresh and try again.');
  if (data.shared && table==='guests') await saveGuestRecord(table,record,fields);
  else await savePlanningRecord(table,record,fields);
  await reloadAfterSave();
}
function savePlanningRecord(table,record,changes) {
  if (!data.shared) return record ? update(table,record,changes) : insert(table,changes);
  return operation('rpc/save_planning_record',{
    w:weddingId,kind:table,record_id:record?.id||crypto.randomUUID(),expected:record?.version??null,changes
  });
}
function importGuests() {
  if (!data.guest_import_ready) throw new Error('The guest import database update is required.');
  if (api.pending) throw new Error('Retry the pending save before starting an import.');
  const w=weddingId, requestId=crypto.randomUUID();
  let preview=null;
  openForm('Import guest list',
    '<a href="./guest-list-template.csv" download>Download the blank CSV template</a>'+
    '<p>Use one row per person. Repeat the household name for people sharing an invitation. For an unnamed plus-one, leave guest_name blank and enter yes in companion.</p>'+
    '<p>Email, phone and address are shared by the household. RSVP accepts yes, no or pending. Blank replies start as pending. Save as comma-separated CSV UTF-8, up to 1 MiB and 1,000 people.</p>'+
    input('guest-file','Guest CSV','','file','accept=".csv,text/csv" required')+
    '<div id="import-preview" role="status" class="preline"></div>',
    async ()=>{
      if (!preview) throw new Error('Select a valid CSV and review the guest list first.');
      fileInput.disabled=true;
      try { await operation('rpc/import_guest_csv',{w,request_id:requestId,households:preview.households}); }
      finally { fileInput.disabled=!!api.pending; }
    });
  const fileInput=$('#f-guest-file'), result=$('#import-preview'), save=$('#save');
  save.disabled=true; save.textContent='Import guests';
  fileInput.onchange=async ()=>{
    const file=fileInput.files[0];
    preview=null; save.disabled=true; $('#form-error').textContent='';
    result.textContent=file?'Checking the guest list…':'Choose a CSV file.';
    if (!file) return;
    const current=()=>fileInput.isConnected && dialog.open && file===fileInput.files[0];
    try {
      if (!/\.csv$/i.test(file.name)) throw new Error('Choose a .csv file. In Excel, save a copy as CSV UTF-8 (comma delimited).');
      if (file.size>maxFileBytes) throw new Error('The file exceeds 1 MiB. Split it into smaller files, keeping households together.');
      let bytes;
      try { bytes=await file.arrayBuffer(); }
      catch { throw new Error('The browser could not read the selected file. Save a local copy, then select it again.'); }
      if (!current()) return;
      let source;
      try { source=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
      catch { throw new Error('The file could not be read as UTF-8. Save it again as CSV UTF-8.'); }
      preview=prepareGuestImport(source,data.invitations);
      const {guestCount,households}=preview;
      result.innerHTML=`<p>Ready to add <strong>${guestCount} ${guestCount===1?'guest':'guests'}</strong> across <strong>${households.length} ${households.length===1?'household':'households'}</strong>.</p><details><summary>Review names by household</summary><ul>${households.map(h=>`<li><strong>${esc(h.household)}</strong> · ${h.people.map(g=>esc(g.name||'Unnamed companion')).join(', ')}</li>`).join('')}</ul></details>`;
      save.disabled=false;
    } catch(error) {
      if (current()) { result.textContent='Nothing imported. '+error.message; fileInput.value=''; }
    }
  };
}
function exportGuests() {
  const rows=guestSummary(data.invitations,data.guests).active.map(g=>{
    const i=data.invitations.find(i=>i.id===g.invitation_id);
    return [g.id,i.household_name,g.name||'Unnamed companion',g.invited_by?memberName(g.invited_by):'Together / unspecified',g.is_companion,g.rsvp,g.tag,g.gift_received,
      i.contact_email,i.phone,i.mailing_address,i.save_the_date_sent_on,i.invitation_sent_on,(g.dietary_flags||[]).join('; '),g.dietary_notes,g.caterer_confirmation];
  });
  const url=URL.createObjectURL(new Blob([csv([['guest_id','household','guest_name','invited_by','companion','rsvp','relationship','gift_received','email','phone','address','save_the_date_sent','invitation_sent','dietary_flags','guest_request','caterer_confirmation'],...rows])],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download='wedding-guests.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  notify('Exported active guests. Keep this file private.');
}
function categoryForm(id) {
  const c = data.categories.find(c => c.id === id);
  openForm(c ? 'Rename category' : 'Add category',input('name','Category name',c?.name || '','text','required maxlength="100"'),
    f => savePlanningRecord('categories',c,{name:f.name.trim()}));
}
function vendorForm(id, guided = false) {
  const v = data.vendors.find(v => v.id === id);
  if (id && guided && !v) throw new Error('This vendor is no longer available. Refresh Aisle to choose another.');
  const nextStep = data.shared||aisleReady(data.wedding) ? input('next_step',guided?'What will you do next?':'Next step (optional)',v?.next_step||'','text',`maxlength="500" placeholder="Ask for a quote" ${guided?'required':''}`) : '';
  openForm(guided && v ? 'Record a vendor follow-up' : v ? 'Edit vendor' : 'Add vendor',
    input('name','Vendor name',v?.name || '','text','required maxlength="120"')
    + nextStep + input('contact_name','Contact person',v?.contact_name)
    + input('email','Email',v?.email,'email') + input('phone','Phone',v?.phone,'tel') + input('website','Website',v?.website,'url')
    + (data.feedback_ready?select('vendor_kind','Type',[['vendor','Vendor'],['venue','Venue']],v?.vendor_kind||'vendor')
      + select('rating','Overall rating',[['','Not rated'],...['1','2','3','4','5'].map(r=>[r,`${r}/5`])],String(v?.rating||'')):'')
    + area('notes','Notes',v?.notes,4000+(v?.notes?.length || 0)), f => {
      const record={...f,...(data.feedback_ready?{rating:f.rating?Number(f.rating):null}:{})};
      if ('next_step' in f) record.next_step=f.next_step.trim() || null;
      if (guided && !record.next_step) throw new Error('Enter what you’ll do next with this vendor.');
      return savePlanningRecord('vendors',v,record);
    });
}
function vendorNoteForm(id) {
  const vendor = data.vendors.find(record => record.id===id);
  if (!vendor) throw new Error('This vendor is no longer available. Refresh and try again.');
  openForm('Add a vendor note',`<p>${esc(vendor.name)}</p>`+
    area('note','Tour observations, questions or follow-up'),form => {
    if (!form.note.trim()) throw new Error('Enter a note.');
    const previous = vendor.notes || '';
    const breaks = previous.match(/\n*$/)[0].length;
    const separator = previous ? '\n'.repeat(Math.max(0,2-breaks)) : '';
    return savePlanningRecord('vendors',vendor,{notes:previous+separator+form.note});
  },'Add note');
}
function expenseForm(id) {
  if (!data.categories.length) { categoryForm(); return; }
  const e = data.expenses.find(e => e.id === id), expenseId = e?.id || crypto.randomUUID(), paymentId = crypto.randomUUID();
  const booked = e?.agreed_cents !== null && !!e;
  const canLinkVendor = !booked && canSeeVendors();
  const fields = (!e ? select('mode','Entry type',[
    ['planned','Planned expense'],['booked','Booked / agreed price'],['paid','Purchase paid in full'],
  ]) : '')
    + input('title','Expense name',e?.title || '','text','required maxlength="160"')
    + select('category_id','Category',opts(data.categories),e?.category_id || data.categories[0].id)
    + amount('target','Budgeted amount (blank = unknown; 0 is a real amount)',e?.target_cents ?? null)
    + (canLinkVendor ? select('vendor_id','Vendor (optional)',[['','No vendor linked'],...opts(data.vendors)],e?.vendor_id || '') : '')
    + area('notes','Notes',e?.notes)
    + (!e ? '<div id="agreement-fields" hidden>'
      + amount('agreed','Agreed price / full purchase amount') + '</div><div id="purchase-fields" hidden>'
      + input('paid_on','Purchase payment date',today(),'date')
      + select('payer_id','Purchase paid by',data.members.map(m => [m.user_id,m.display_name]),api.session.user.id)
      + '<p class="muted">Save once to record this purchase and its full payment together. No installment entry is needed. A free purchase records an agreed price of zero without a payment.</p></div>' : '');
  openForm(e ? 'Edit expense' : 'Add expense or purchase', fields, async f => {
    const fields = {title:f.title.trim(),category_id:f.category_id,target_cents:cents(f.target,true),notes:f.notes,...(canLinkVendor ? {vendor_id:f.vendor_id || null} : {})};
    if (e) return savePlanningRecord('expenses',e,fields);
    const agreed = f.mode === 'planned' ? null : cents(f.agreed);
    const expense = {id:expenseId,wedding_id:weddingId,...fields,agreed_cents:agreed};
    const payment = f.mode === 'paid' && agreed > 0 ? {id:paymentId,wedding_id:weddingId,expense_id:expenseId,kind:'payment',amount_cents:agreed,paid_on:f.paid_on,payer_id:f.payer_id,notes:'Paid in full at purchase'} : null;
    return operation(data.shared?'rpc/create_shared_expense':'rpc/create_expense',{e:expense,p:payment});
  });
  if (!e) $('#f-mode').onchange = () => {
    const mode = $('#f-mode').value;
    $('#agreement-fields').hidden = mode === 'planned';
    $('#purchase-fields').hidden = mode !== 'paid';
    $('#f-agreed').required = mode !== 'planned';
    $('#f-paid_on').required = mode === 'paid';
  };
}
function savePackage(quote, changes) {
  return operation('rpc/save_vendor_package',{
    w:weddingId,package:quote?.id || crypto.randomUUID(),expected:quote?.version ?? null,changes
  });
}
function packageForm(vendorId, quote) {
  const vendor = data.vendors.find(v => v.id === vendorId);
  if (!vendor || !data.vendor_packages_ready) throw new Error('Package unavailable. Refresh and try again.');
  const fields = `<p>${esc(vendor.name)}</p>`
    + (quote?.details ? area('details','Original inclusions',quote.details) : '')
    + select('rating','Your rating',[['','Not rated'],...['1','2','3','4','5'].map(r => [r,`${r}/5`])],String(quote?.rating || ''));
  openPackageForm({openForm,fields,quote,wedding:data.wedding,editor:dialog,
    save:payload => savePackage(quote,{...payload,vendor_id:vendorId})});
}
function packageLinkForm(id) {
  const quote = data.quotes.find(q => q.id === id);
  if (!quote || quote.expense_id || !data.expenses.length) throw new Error('Package or expense unavailable.');
  openForm('Link a Budget expense',`<p>${esc(quote.package_name)}</p>`
    + select('expense_id','Existing expense',[['','Choose an expense'],...opts(data.expenses,'title')])
    + '<p class="muted">After linking, open the expense to choose a preferred quote or record an agreement.</p>', form => {
      if (!form.expense_id) throw new Error('Choose an existing expense.');
      return savePackage(quote,{expense_id:form.expense_id});
    },'Link expense');
}
function quoteForm(id, expenseId, vendorId) {
  if (!data.vendors.length) { notify('Add a vendor contact first, then add its quote.'); vendorForm(); return; }
  const q = data.quotes.find(q => q.id === id);
  if (q && data.vendor_packages_ready) return packageForm(q.vendor_id,q);
  if (!q && (!canAddQuote(data) || !data.expenses.length)) throw new Error('Choose a visible Budget expense for the quote.');
  openForm(q ? 'Edit quote' : 'Add a package quote',input('package_name','Package name',q?.package_name || '','text','required maxlength="160"') + (!q&&!expenseId?select('expense_id','Budget expense',opts(data.expenses,'title'),data.expenses[0].id):'') + select('vendor_id','Vendor',opts(data.vendors),q?.vendor_id || vendorId || data.vendors[0].id) + select('pricing_basis','Pricing basis',[['fixed','Fixed package'],['per_person','Per guest']],q?.pricing_basis || 'fixed') + amount('unit','Package price / price per guest',q?.unit_cents ?? null,true) + input('headcount','Planning headcount for per-guest offers',q?.headcount || data.wedding.planning_headcount || 1,'number','min="1" max="100000" required') + area('details','What’s included',q?.details) + select('rating','Your rating',[['','Not rated'],...['1','2','3','4','5'].map(r => [r,`${r}/5`])],String(q?.rating || '')) + area('notes','Notes',q?.notes), f => {
    const fields = {package_name:f.package_name.trim(),pricing_basis:f.pricing_basis,unit_cents:cents(f.unit),headcount:Number(f.headcount),details:f.details,rating:f.rating ? Number(f.rating) : null,notes:f.notes};
    return savePlanningRecord('quotes',q,q?fields:{...fields,vendor_id:f.vendor_id,expense_id:expenseId||f.expense_id});
  });
  if (q) $('#f-vendor_id').disabled = true;
}
function bookForm(id, quoteId) {
  const e = data.expenses.find(e => e.id === id), q = data.quotes.find(q => q.id === quoteId);
  if (e.agreed_cents !== null) throw new Error('This expense is already booked. Use an amendment.');
  openForm('Record the agreement', `<p>${esc(e.title)}${q ? ` · ${esc(q.package_name)} · ${esc(vendorName(q.vendor_id))}` : ''}</p>`
    + amount('agreed','Agreed price',q ? quoteTotal(q) : null,true)
    + (!q&&canSeeVendors() ? select('vendor_id','Vendor',[['','No vendor linked'],...opts(data.vendors)],e.vendor_id || '') : '')
    + '<p class="muted">Booking uses this existing expense. Other offers stay available for reference.</p>', f => {
      const fields = {agreed_cents:cents(f.agreed)};
      if (q || !data.shared) {
        fields.booked_quote_id=q?.id || null;
        fields.preferred_quote_id=q?.id || e.preferred_quote_id;
      }
      if (canSeeVendors()) fields.vendor_id=q?.vendor_id || f.vendor_id || null;
      return savePlanningRecord('expenses',e,fields);
    });
}
function amendForm(id) {
  const e = data.expenses.find(e => e.id === id);
  openForm('Amend the agreed price',amount('agreed','New agreed price',e.agreed_cents,true) + area('reason','Reason for contract amendment') + '<p class="muted">The original quote stays preserved. This change is recorded in the expense’s amendment history.</p>', f => {
    if (f.reason.trim().length < 3) throw new Error('Explain the contract amendment.');
    return savePlanningRecord('expenses',e,{agreed_cents:cents(f.agreed),amendment_reason:f.reason.trim()});
  });
}
function installmentForm(id, expenseId) {
  const i = data.installments.find(i => i.id === id);
  openForm(i ? 'Edit installment' : 'Add installment',input('label','Installment name',i?.label || '','text','required maxlength="120"') + amount('amount','Scheduled amount',i?.amount_cents ?? null,true) + input('due_date','Due date',i?.due_date || today(),'date','required'), f => {
    const fields = {label:f.label.trim(),amount_cents:cents(f.amount),due_date:f.due_date};
    return savePlanningRecord('installments',i,i?fields:{...fields,expense_id:expenseId});
  });
}
function paymentForm(expenseId = '', installmentId = '', paymentId = '') {
  if (!data.expenses.length) { expenseForm(); return; }
  const payment=data.payments.find(p=>p.id===paymentId);
  const id = payment?.id||crypto.randomUUID(), chosen = payment?.expense_id||expenseId || data.expenses[0].id;
  installmentId=payment?.installment_id||installmentId;
  openForm(payment?'Edit payment or refund':'Record payment or refund',select('expense_id','Expense',opts(data.expenses,'title'),chosen) + select('kind','Transaction type',[['payment','Payment / deposit'],['refund','Refund from vendor']],payment?.kind||'payment') + amount('amount','Amount',payment?.amount_cents??null,true) + input('paid_on','Payment / refund date',payment?.paid_on||today(),'date','required') + select('payer_id','Paid by / refunded to',data.members.map(m => [m.user_id,m.display_name]),payment?.payer_id||api.session.user.id) + '<div id="installment-select"></div>' + area('notes','Notes',payment?.notes||'') + '<p class="muted">Recording or editing a transaction does not move money. Original recorder attribution and change history are preserved.</p>', f => {
    const record={expense_id:f.expense_id,installment_id:f.installment_id || null,kind:f.kind,amount_cents:cents(f.amount),paid_on:f.paid_on,payer_id:f.payer_id,notes:f.notes};
    if(!record.amount_cents)throw new Error('Payments and refunds must be greater than zero.');
    return payment?savePlanningRecord('payments',payment,record)
      :operation(data.shared?'rpc/record_shared_payment':'rpc/record_payment',{p:{id,wedding_id:weddingId,...record}});
  });
  const draw = () => {
    const expense = $('#f-expense_id').value;
    const installments = data.installments.filter(i => i.expense_id === expense);
    const options = [['','Unallocated — reconcile if scheduled'], ...installments.map(i => [
      i.id, `${i.label} · ${i.due_date} · ${fmt(Math.max(0,installmentBalance(i,data.payments)))} open`
    ])];
    // Unbooking hides the schedule from the snapshot but keeps existing allocations.
    if (payment?.installment_id && payment.expense_id === expense &&
        !installments.some(i => i.id === payment.installment_id)) {
      options.push([payment.installment_id,'Current installment (schedule paused)']);
    }
    $('#installment-select').innerHTML = select('installment_id','Allocate to installment',options,installmentId);
  };
  draw(); $('#f-expense_id').onchange = () => { installmentId=''; draw(); };
}
function requireFeedback() {
  if(!data.feedback_ready)throw new Error('These updates need the reviewed database migration before they can be used.');
}
function unbookForm(id) {
  requireFeedback();const e=data.expenses.find(e=>e.id===id);
  openForm('Unbook agreement',`<p>Return ${esc(e.title)} to planning. Forecast returns to ${e.menu_linked?'its linked menu estimate':'its budgeted amount'}. Existing payments and agreement history stay recorded; installment reminders pause until it is booked again. This does not cancel a real vendor contract or refund money.</p>`+area('reason','Reason for unbooking'),f=>{
    if(f.reason.trim().length<3)throw new Error('Enter a reason for unbooking.');
    const fields = {agreed_cents:null,amendment_reason:f.reason.trim()};
    if (!data.shared) Object.assign(fields,{preferred_quote_id:null,booked_quote_id:null});
    return savePlanningRecord('expenses',e,fields);
  });
}
let cleaningFiles = false;
async function cleanupArchiveFiles() {
  if (cleaningFiles || !data?.archive_files_pending) return;
  const w=weddingId, epoch=sessionEpoch;
  cleaningFiles=true;
  try {
    const files=await api.request('rpc/pending_archive_files',{method:'POST',body:{w}});
    for (const file of files) {
      if (epoch!==sessionEpoch || w!==weddingId) return;
      await api.removeArchiveFile(file.bucket,file.path);
    }
    if (epoch!==sessionEpoch || w!==weddingId) return;
    const remaining=await api.request('rpc/pending_archive_files',{method:'POST',body:{w}});
    if (epoch===sessionEpoch && w===weddingId && data) {
      if (data.archive_files_pending !== (remaining.length>0)) {
        data.archive_files_pending=remaining.length>0;
        snapshotText=undefined;
        if (tab==='archive') render();
      }
    }
  } catch {
    if (epoch===sessionEpoch && w===weddingId) notify('Picture cleanup is pending. Retry it from the Archive.',true);
  } finally { cleaningFiles=false; }
}
async function archiveAction(token,action) {
  const entry=data.archive_entries?.find(item=>item.token===token);
  if (!entry) throw new Error('Refresh the Archive and try again.');
  const w=weddingId, epoch=sessionEpoch, revision=grantsRevision, body={w,entry_token:token,action};
  if (action==='restore') {
    const result=await operation('rpc/manage_archive',body);
    if (epoch!==sessionEpoch || w!==weddingId) return;
    await reloadAfterSave();
    if (epoch===sessionEpoch && w===weddingId) notify(result?.seats_to_review ? 'Restored. Review the seating chart for changed or unavailable seats.' : 'Restored.');
    return;
  }
  const impact=await api.request('rpc/manage_archive',{method:'POST',body:{...body,action:'preview'}});
  // This response may have been authorized before the last grant refresh.
  const current = data?.archive_entries?.find(item=>item.token===token);
  if (epoch!==sessionEpoch || w!==weddingId || revision!==grantsRevision
    || !canPurgeArchiveEntry(data,current)) return;
  openForm('Permanently delete '+current.label,
    '<p class="warning">These records and their attached pictures will be permanently deleted. Private edit history is retained.</p>'
      +renderPurgeImpact(impact)+input('confirm','Type DELETE to permanently delete','','text','required autocomplete="off"'),f=>{
      if (f.confirm!=='DELETE') throw new Error('Type DELETE to confirm permanent deletion.');
      return operation('rpc/manage_archive',{...body,confirmed:impact});
    },'Delete permanently');
}
function deleteForm(table,id) {
  requireFeedback();const record=(table==='inventory_records'?data.inventory:data[table]).find(r=>r.id===id);if(!record)throw new Error('Refresh and review this record.');
  const label=record.title||record.name||record.household_name||record.package_name||record.label||record.caption||table.replaceAll('_',' ');
  const messages={
    comparison_criteria:'Its answers will be hidden with the criterion.',
    comparison_lists:'This removes the checklist, its criteria, selected columns and answers for both partners. Vendor contacts and package quotes stay in Vendors & quotes.',
    categories:'This also deletes every expense in this category, their quotes, installments, and payment/refund records from active totals.',
    vendors:'This also deletes expenses linked to this vendor, their payments and schedules, all offers from this vendor, and attached pictures. Scheduled visits, day-of activities, and menu dishes remain, without the vendor link.',
    expenses:'This also deletes its quotes, installments, and payments/refunds from active totals.',
    invitations:'This also deletes every guest in this household and removes their seats and replies from counts.',
    installments:'Its payments remain recorded but become unallocated. This does not change the expense agreement.',
    quotes:'If this is preferred, forecast returns to the budgeted amount. Unbook an agreement before deleting its booked quote.',
    payments:'This removes the transaction from balances and may reopen or reduce an amount owed. It does not refund or transfer money.',
    guests:'This removes this person from active seat, RSVP, and dietary counts.',
    tasks:'This removes this task from checklist progress and the schedule.',events:'This removes the event from the schedule.',vendor_photos:'This removes the picture from the vendor gallery.',itinerary_items:'This removes the activity from the day-of itinerary and its printable copy.',menu_courses:'This also removes its dishes. Existing choices will need review; catering forecasts update.',menu_options:'This removes the dish and its photo from the menu. Affected guest choices will need review; catering forecasts update.'
  };
  const archiveImpact={
    inventory_records:'This removes the record from active Inventory. Remove dependent links or unpack first. Archiving a category leaves its items uncategorized.',
    categories:'Expenses in this category, including their quotes, installments, and payments, will be hidden from active totals.',
    vendors:'Linked expenses, packages, dishes, visits, and pictures will be hidden. Day-of activities stay on the itinerary.',
    expenses:'Its quotes, installments, and payments will be hidden from active totals.',
    invitations:'Guests in this household will be hidden from counts and their seats will become available.',
    comparison_lists:'The checklist, its criteria, columns and answers will be hidden. Vendor contacts and package quotes remain available.'
  };
  const impact=(data.archive_ready && archiveImpact[table]) || messages[table];
  const explanation=data.archive_ready ? 'Wedding owners can restore this item from the Archive. Previously archived items stay archived.' : 'This removes it from the planner and exports. Private history is retained for accountability. There is no restore button for deleted records.';
  openForm(`Delete ${label}`,`<p class="warning">${esc(impact)}</p><p>${explanation}</p>`+input('confirm','Type DELETE to confirm','','text','required autocomplete="off"'),f=>{
    if(f.confirm!=='DELETE')throw new Error('Type DELETE to confirm.');
    return operation('rpc/delete_record',{t:table,r:id,v:record.version});
  });
}
async function paymentHistory(id) {
  const epoch = sessionEpoch;
  const history=await (data.shared
    ? api.request('rpc/shared_payment_history',{method:'POST',body:{w:weddingId,payment:id}})
    : api.request(`record_history?table_name=eq.payments&record_id=eq.${encodeURIComponent(id)}&order=created_at.desc`));
  if (epoch !== sessionEpoch || (data.shared && !canViewFeature(data,'budget'))) return;
  openForm('Payment change history',history.map(h=>`<article><p>${esc(h.created_at)} · ${esc(memberName(h.entered_by))}</p><p>${esc(h.previous.kind)} ${fmt(h.previous.amount_cents)} on ${esc(h.previous.paid_on)} → ${esc(h.current_record.kind)} ${fmt(h.current_record.amount_cents)} on ${esc(h.current_record.paid_on)}</p><p>Payer: ${esc(memberName(h.previous.payer_id))} → ${esc(memberName(h.current_record.payer_id))}</p><p>Expense: ${esc(expenseName(h.previous.expense_id))} → ${esc(expenseName(h.current_record.expense_id))}</p><p>Installment: ${esc(h.previous.installment_id||'Unallocated')} → ${esc(h.current_record.installment_id||'Unallocated')}</p><p>Notes: ${esc(h.previous.notes)} → ${esc(h.current_record.notes)}</p></article>`).join('')||'<p>No edits recorded yet.</p>',()=>{});
  $('#save').hidden=true;
}
function eventForm(id,vendorId='') {
  requireFeedback();const e=data.events.find(e=>e.id===id);
  const canLinkVendor = canViewFeature(data,'vendors');
  openForm(e?'Edit scheduled event':'Schedule a tour, tasting, or appointment',input('title','Event',e?.title||'','text','required maxlength="160"')
    +select('kind','Type',['Tour','Tasting','Appointment','Other'].map(k=>[k,k]),e?.kind||'Tour')
    +input('event_date','Date',e?.event_date||today(),'date','required')+input('start_time',`Time (optional) · ${data.wedding.time_zone}`,e?.start_time?.slice(0,5)||'','time')
    +input('location','Location',e?.location||'','text','maxlength="500"')
    +(canLinkVendor?select('vendor_id','Vendor / venue (optional)',[['','No vendor linked'],...opts(data.vendors)],e?.vendor_id||vendorId):'')
    +checkbox('completed','Completed',e?.completed)+area('notes','Notes',e?.notes||''),f=>{
      const record={...f,title:f.title.trim(),start_time:f.start_time||null,completed:f.completed==='on'};
      if (canLinkVendor) record.vendor_id=f.vendor_id||null;
      return savePlanningRecord('events',e,record);
    });
}
function requireMenu() {
  if(!data.menu_ready)throw new Error('Menu planning needs its reviewed database migration before it can be used.');
}
async function changeMenuService(nextStyle) {
  requireMenu();
  const {ready,style} = menuService(data);
  const next = MENU_SERVICE_STYLES.find(([id]) => id === nextStyle);
  if (!ready || !next || style === nextStyle) return;
  if (api.pending) throw new Error('Resolve the pending save before changing menu service.');
  const {id:w,menu_service_revision:expected_revision} = data.wedding;
  const save = () => operation('rpc/save_menu_service_style',{w,previous_style:style,next_style:nextStyle,expected_revision});
  if (menuCourses(data).length) {
    const buffet = nextStyle === 'buffet';
    const note = buffet ? 'New sections will default to shared service.' : 'New courses will default to offering one choice per guest.';
    const choices = menuChoiceCourses(data).length > 0;
    const perChoice = activeDishes(data).some(dish => dish.pricing_basis === 'per_choice');
    const review = choices && buffet ? `<p>Sections that ask guests to choose will keep asking, and saved choices stay in place. Before making a section shared, review ${perChoice ? 'its per-choice dish pricing and ' : ''}the saved guest choices.</p>`
      : '<p>Existing courses, dishes and any guest choices stay as saved.</p>';
    openForm(`Switch to ${next[1].toLowerCase()}?`,`<p>${note}</p>${review}<p>Prices, catering estimates and agreements stay as saved.</p>`,save,`Switch to ${next[1].toLowerCase()}`);
    return;
  }
  const epoch = sessionEpoch;
  await save();
  if (epoch !== sessionEpoch) return;
  notify('Menu service style saved.');
  await reloadAfterSave();
  if (epoch === sessionEpoch && tab === 'menu') $(`[data-action="menu-service-style"][data-id="${nextStyle}"]`)?.focus({preventScroll:true});
}
function menuCourseForm(id) {
  requireMenu();const course=data.menu_courses.find(c=>c.id===id);
  const service = menuService(data);
  openForm(course?`Edit ${service.group}`:`Add a ${service.group}`,input('name',`${service.groupLabel} name`,course?.name||'','text','required maxlength="100" list="course-names"')
    +`<datalist id="course-names"><option value="Starters"><option value="Mains">${service.style === 'buffet' ? '<option value="Sides">' : ''}<option value="Desserts"><option value="Drinks"></datalist>`
    +input('sort_order','Display order',course?.sort_order??menuCourses(data).length*10,'number','required min="0" max="1000" step="1"')
    +checkbox('choices_offered',`Ask each attending guest for one choice in this ${service.group}`,course?.choices_offered??service.newGroupOffersChoices)
    +`<p class="muted">${service.style === 'buffet' ? 'Turn this on for dishes guests choose individually, such as a plated main.' : 'Turn this off for shared service such as a buffet or drinks. Several selected dishes may be offered in either case.'}</p>`,f=>{
      const name=f.name.trim(),sort_order=Number(f.sort_order);
      if(!name||!Number.isInteger(sort_order)||sort_order<0||sort_order>1000)throw new Error(`Enter a ${service.group} name and whole-number display order from 0 to 1,000.`);
      const record={name,sort_order,choices_offered:f.choices_offered==='on'};
      return savePlanningRecord('menu_courses',course,record);
    });
}
function menuDishForm(id) {
  requireMenu();const dish=data.menu_options.find(o=>o.id===id),courses=menuCourses(data);
  if(!courses.length){menuCourseForm();return;}
  const {group,groupLabel} = menuService(data);
  const canLinkVendor = canViewFeature(data,'vendors');
  openForm(dish?'Edit a dish':'A delicious possibility',input('name','Dish / package name',dish?.name||'','text','required maxlength="160"')
    +select('course_id',groupLabel,opts(courses),dish?.course_id||courses[0].id)
    +(canLinkVendor?select('vendor_id','Prepared by',[['','Vendor to be decided'],...opts(data.vendors)],dish?.vendor_id||''):'')
    +checkbox('selected','Include on our menu',dish?.selected)
    +select('rating','Our rating',[['','Not rated'],...['1','2','3','4','5'].map(n=>[n,`${n} / 5`])],String(dish?.rating||''))
    +select('pricing_basis','How is it priced?',PRICE_BASES,dish?.pricing_basis||'per_person')
    +amount('price','Price (blank = unknown)',dish?.unit_cents??null)
    +input('quantity','Planned quantity (used only for unit × quantity)',dish?.quantity??1,'number','required min="0" max="100000" step="1"')
    +input('unit','Quantity unit',dish?.unit||'serving','text','required maxlength="60"')
    +'<p class="muted">Shared per-person dishes each use the planning headcount. For alternative plated dishes, use per-confirmed-choice pricing or planned quantities. Selecting a dish never books a vendor or records a payment.</p>'
    +area('notes','Ingredients, inclusions & tasting notes',dish?.notes||''),f=>{
      const record=menuOptionRecord(f);
      if(record.pricing_basis==='per_choice'&&!courses.find(c=>c.id===record.course_id)?.choices_offered)throw new Error(`Enable guest choices on this ${group} to use per-choice pricing.`);
      if (!canLinkVendor) delete record.vendor_id;
      return savePlanningRecord('menu_options',dish,record);
    });
}
function menuMealForm(guestId) {
  requireMenu();const guest=menuDiners(data).find(g=>g.id===guestId),courses=menuChoiceCourses(data);
  const {group,groupLabel} = menuService(data);
  if(!guest)throw new Error('Set this guest’s RSVP to Attending and restore their household before choosing meals.');
  if(!courses.length)throw new Error(`Add a ${group} with guest choices first.`);
  let currentMeal;
  openForm(`Meals for ${guest.name||'Unnamed companion'}`,select('course_id',groupLabel,opts(courses),courses[0].id)
    +`<div id="meal-choice"></div><p>Choose a selected dish or leave this ${group} pending.</p>`
    +`<p>Guest request: ${esc([...(guest.dietary_flags||[]),guest.dietary_notes].filter(Boolean).join(' · ')||'None recorded')}</p><p>Caterer confirmation: ${esc(guest.caterer_confirmation||'Not yet confirmed')}</p>`,f=>{
      const record={guest_id:guest.id,course_id:f.course_id,option_id:f.option_id||null};
      return savePlanningRecord('guest_meals',currentMeal,record);
    });
  const draw=()=>{
    const course=$('#f-course_id').value,meal=guestMeal(data,guest.id,course);
    currentMeal=meal.record;
    $('#meal-choice').innerHTML=select('option_id','Meal choice',[['','Choice pending'],...data.menu_options.filter(o=>o.course_id===course&&o.selected).map(o=>[o.id,`${o.name} · ${vendorName(o.vendor_id)}`])],meal.option?.id||'')
      +(meal.status==='review'?'<p class="warning">The previous dish is no longer selected or available. Choose again or save as pending.</p>':'');
  };draw();$('#f-course_id').onchange=draw;
}
function menuLinkForm() {
  requireMenu();const estimate=visibleMenuEstimate(),wedding=data.wedding;
  openForm('Link our catering expense',select('expense_id','One existing expense',[['','No expense linked'],...opts(data.expenses,'title')],data.wedding.menu_expense_id||'')
    +`<p>Current menu estimate: ${fmt(estimate)}. Unbooked Forecast uses the linked menu estimate instead of its preferred quote or budgeted amount. Booked agreements and payments stay unchanged. This does not create an expense.</p>`
    +'<p>To include catering fees, rentals, tax, or service in this estimate, add selected fixed-price package lines. Unlinking restores the usual quote/budget forecast.</p>',f=>data.shared
      ? operation('rpc/save_shared_menu_link',{w:wedding.id,previous_expense:wedding.menu_expense_id||null,next_expense:f.expense_id||null})
      : update('weddings',wedding,{menu_expense_id:f.expense_id||null}));
}
function menuPhotoForm(id) {
  requireMenu();const dish=data.menu_options.find(o=>o.id===id);let path='',uploaded=false;
  const epoch=sessionEpoch;
  openForm(`Photo for ${dish.name}`,input('file','Dish photo · JPEG, PNG, WebP; up to 5 MB','','file','accept="image/jpeg,image/png,image/webp"')
    +(dish.photo_path?checkbox('remove','Remove current photo'):'')+'<p>Save the dish first, then attach a private photo. A replacement gets a new private file.</p>',async f=>{
      if(f.remove==='on')return savePlanningRecord('menu_options',dish,{photo_path:null});
      if(!uploaded){
        const file=$('#f-file').files[0],ext=validatePhoto(file);
        path=`${weddingId}/${dish.id}/${crypto.randomUUID()}.${ext}`;
        await api.photo(path,{file,bucket:'menu-photos'});
        if(epoch!==sessionEpoch)return;
        uploaded=true;$('#f-file').disabled=true;
      }
      return savePlanningRecord('menu_options',dish,{photo_path:path});
    });
}
function downloadMenu() {
  const url=URL.createObjectURL(new Blob([menuCSV(data)],{type:'text/csv;charset=utf-8'}));
  const buffet = menuService(data).style === 'buffet';
  const a=document.createElement('a');a.href=url;a.download=buffet?'wedding-caterer-buffet.csv':'wedding-caterer-meals.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  notify(`Exported the ${buffet ? 'buffet caterer report' : 'attending guest meal list'}. Keep dietary and contact information private.`);
}
function itineraryForm(id) {
  if(!data.itinerary_ready)throw new Error('The day-of itinerary is being prepared. Your existing planner is ready to use.');
  const item=data.itinerary_items.find(i=>i.id===id);
  const partners=itineraryPartners(data), vendors=canViewFeature(data,'vendors')?data.vendors:null;
  openForm(item?'Edit day-of activity':'Add a day-of activity',
    '<div id="activity-fields">'+activityFields(item,partners,vendors,itineraryTrack)+'</div>',
    fields=>savePlanningRecord('itinerary_items',item,activityRecord(fields,partners,vendors)));
  bindActivityFields($('#activity-fields'));
}
function moodboardForm() {
  requireFeedback();
  const wedding = data.wedding;
  openForm('Link our Pinterest board',
    input('url','Public Pinterest board URL',wedding.pinterest_board_url||'','url',
      'placeholder="https://www.pinterest.com/username/board-name/"'+(data.shared?' required':''))
    +(data.shared?'<p>Enter the full link to a public Pinterest board.</p>':
      '<p>Use a public board link. Leave the field blank to unlink it.</p>'),
    f => data.shared ? saveSharedBoard(wedding,pinterestBoard(f.url))
      : update('weddings',wedding,{pinterest_board_url:pinterestBoard(f.url)}));
}
function saveSharedBoard(wedding,boardUrl) {
  return api.request('rpc/save_shared_board',{method:'POST',
    body:{w:wedding.id,expected:wedding.board_version,board_url:boardUrl}});
}
function removeSharedBoard() {
  const wedding = data.wedding;
  openForm('Remove the linked board','<p>This removes the link from the wedding planner. The board stays on Pinterest.</p>',
    ()=>saveSharedBoard(wedding,''),'Remove board');
}
function vendorPhotos(id) {
  return `<div class="vendor-photos">${data.vendor_photos.filter(p=>p.vendor_id===id).map(p=>`<figure><img data-photo="${esc(p.id)}" alt="${esc(p.caption||'Vendor or venue picture')}" loading="lazy"><figcaption>${esc(p.caption)} ${canDeleteVendors()?btn('photo-delete','Delete picture',p.id):''}</figcaption><small data-photo-error="${esc(p.id)}"></small></figure>`).join('')}</div>`;
}
async function displayPhotos(records, pathField, attribute, cache) {
  await Promise.all(records.map(async record => {
    if (!record[pathField]) return;
    // Bind to this render's nodes. A later render may show a replacement for the same record.
    const image = document.querySelector(`[${attribute}="${record.id}"]`);
    if (!image || image.src) return;
    const error = document.querySelector(`[${attribute}-error="${record.id}"]`);
    try {
      const url = await cache.get(record[pathField]);
      if (url && image.isConnected) {
        image.src = url;
        if (error) error.textContent='';
      }
    } catch {
      if (error?.isConnected) error.textContent = 'Photo unavailable. Refresh to retry.';
    }
  }));
}
function photoForm(vendorId) {
  requireFeedback();const id=crypto.randomUUID(),epoch=sessionEpoch;let uploaded=false,path='';
  openForm('Attach a vendor or venue picture',input('file','Picture (JPEG, PNG, WebP; up to 5 MB)','','file','accept="image/jpeg,image/png,image/webp" required')+input('caption','Caption','','text','maxlength="300"'),async f=>{
    if(!uploaded){
      const file=$('#f-file').files[0],ext=validatePhoto(file);
      path=`${weddingId}/${vendorId}/${id}.${ext}`;
      await api.photo(path,{file});
      if(epoch!==sessionEpoch)return;
      uploaded=true;$('#f-file').disabled=true;
    }
    if (!data.shared) return insert('vendor_photos',{id,vendor_id:vendorId,storage_path:path,caption:f.caption});
    return operation('rpc/save_planning_record',{w:weddingId,kind:'vendor_photos',record_id:id,expected:null,
      changes:{vendor_id:vendorId,storage_path:path,caption:f.caption}});
  });
}
function exportCSVs() {
  const download = (name, rows) => {
    const url = URL.createObjectURL(new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a'); a.href=url; a.download=name; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  const vendorColumns = canSeeVendors();
  download('wedding-expenses.csv', [['expense_id','category','title',...(vendorColumns?['vendor']:[]),
    'currency','target_cents','forecast_cents','agreed_cents','paid_net_cents','owed_cents','credit_cents',
    ...(vendorColumns?['preferred_quote_id','booked_quote_id']:[]),'notes'],
  ...totals.rows.map(e => [e.id,data.categories.find(c=>c.id===e.category_id)?.name,e.title,
    ...(vendorColumns?[vendorName(e.vendor_id)]:[]),data.wedding.currency,e.target_cents,e.forecast,e.agreed_cents,
    e.paid,e.owed,e.credit,...(vendorColumns?[e.preferred_quote_id,e.booked_quote_id]:[]),e.notes])]);
  download('wedding-payments.csv', [['payment_id','expense_id','expense','installment_id','kind','amount_cents','currency','date','payer','payer_id','entered_by','entered_by_id','notes'],...data.payments.map(p => [p.id,p.expense_id,expenseName(p.expense_id),p.installment_id,p.kind,p.amount_cents,data.wedding.currency,p.paid_on,memberName(p.payer_id),p.payer_id,memberName(p.entered_by),p.entered_by,p.notes])]);
  notify('Exported expense and payment CSVs. Allow multiple downloads if your browser asks. Amounts are integer cents.');
}
const actions = {
  ...inventory.actions,
  ...vendorComparison.actions,
  'aisle-toggle':()=>{aisleOpen=!isAisleOpen();render();$(aisleOpen?'#aisle-title':'#ask-aisle')?.focus();},
  'aisle-close':()=>{aisleOpen=false;render();$('#ask-aisle')?.focus();},
  'aisle-settings':()=>{if(api.pending)throw new Error('Retry the pending save before editing details in Aisle.');settingsForm(true);},
  'aisle-vendor':id=>{
    if(api.pending)throw new Error('Retry the pending save before editing a vendor in Aisle.');
    vendorForm(id==='selected'?$('#f-aisle-vendor').value:'',true);
  },
  'aisle-import':importGuests,
  'aisle-pause':()=>saveAisle({aisle_paused:true}),
  'aisle-resume':()=>saveAisle({aisle_paused:false}),
  'aisle-finish':()=>saveAisle({aisle_step:'complete',aisle_paused:false}),
  'register-invited':renderRegistration,
  'wedding-access':()=>{if(api.pending)throw new Error('Retry the pending save before changing weddings.');return start({hub:true,target:weddingId});},
  'access-refresh':id=>start({hub:!inviteLink || access.enabled,target:id||hubOptions?.target}),
  'feature-management':showFeatureManagement,
  'access-retry':async()=>{const epoch=sessionEpoch;await api.retryPending();if(epoch===sessionEpoch)await start({hub:true});},
  'open-wedding':id=>start({wedding:id}),
  'choose-planner-invite':id=>showAccess({...hubOptions,selected:id,issued:null}),
  'show-invite-link':id=>showAccess({...hubOptions,issued:id}),
  'email-invite':id=>emailInvitation(id,hubOptions?.target,true),
  'copy-invite':async()=>{
    const field=$('#f-share-link');
    try {
      await navigator.clipboard.writeText(field.value);
      notify('Invitation link copied.');
    } catch {
      field.focus();
      field.select();
      notify('Copy the selected link manually.');
    }
  },
  'revoke-planner-invite':async id=>{
    const epoch=sessionEpoch;
    await api.request('rpc/revoke_planner_invite',{method:'POST',body:{invitation:id}});
    if(epoch===sessionEpoch)await start({hub:true,target:hubOptions?.target});
  },
  ...Object.fromEntries(plannerFeatures.map(([id]) => [`tab-${id}`, () => {
    if (id!=='seating') clearReceptionSelection();
    aisleOpen=false;
    tab = id;
    render();
      if(id==='inventory') $('.inv-tabs [aria-pressed=true]')?.focus();
  }])),
  'seating-event':event=>{seatingEvent=event;showSeatingUnit('');},
  'seating-open':showSeatingUnit,'seating-overview':()=>showSeatingUnit(''),
  'reception-floor-view':changeReceptionView,
  'reception-floor-print':()=>window.print(),
  'reception-floor-zoom':action=>floorControls?.zoom(action),
  'reception-floor-resize':resizeReceptionRoom,
  'reception-floor-move':editReceptionPosition,
  'reception-guest':id=>{
    if (receptionSelection?.guestId===id) cancelReceptionSelection();
    else if (selectReceptionGuest(id)) {
      updateReceptionControls();
      $('#reception-choose-chair')?.focus({preventScroll:true});
    }
  },
  'reception-choose-chair':chooseReceptionChair,
  'reception-cancel':()=>cancelReceptionSelection(true),
  'reception-chair':(id,seat)=>placeReceptionGuest(id,Number(seat)),
  'guest-seating':id=>editSeating('person',id,'reception'),
  ...Object.fromEntries(['add','edit','delete','number','assign','person','chair'].map(action=>['seating-'+action,id=>editSeating(action,id,seatingEvent)])),
  'menu-service-style':changeMenuService,'menu-course-new':()=>menuCourseForm(),'menu-course-edit':menuCourseForm,
  'menu-dish-new':()=>menuDishForm(),'menu-dish-edit':menuDishForm,
  'menu-toggle':id=>changePlannerRecord('menu_options',id,{selected:!data.menu_options.find(o=>o.id===id).selected}),
  'menu-meal':menuMealForm,'menu-link':menuLinkForm,'menu-photo':menuPhotoForm,
  'menu-expense':id=>{selectedExpense=id;tab='budget';render();},
  'menu-vendor-open':id=>{menuFilters.vendor=id;menuFilters.group='vendor';tab='menu';render();},
  'menu-export':()=>downloadMenu(),'menu-print':()=>window.print(),
  'itinerary-new':()=>itineraryForm(),'itinerary-edit':itineraryForm,
  'itinerary-print':()=>window.print(),
  'unbook':unbookForm,'payment-edit':id=>paymentForm('','',id),'payment-history':paymentHistory,
  'event-new':()=>eventForm(),'event-edit':eventForm,'event-vendor':id=>eventForm('',id),
  'moodboard-edit':moodboardForm,'moodboard-remove':removeSharedBoard,
  'moodboard-refresh':()=>{
    const frame=$('.moodboard-frame');
    if (frame) frame.replaceWith(frame.cloneNode());
  },
  'photo-new':photoForm,
  ...Object.fromEntries([['expense','expenses'],['vendor','vendors'],['category','categories'],['household','invitations'],['guest','guests'],['task','tasks'],['quote','quotes'],['installment','installments'],['payment','payments'],['event','events'],['photo','vendor_photos'],['itinerary','itinerary_items'],['menu-course','menu_courses'],['menu-dish','menu_options']].map(([action,table])=>[`${action}-delete`,id=>deleteForm(table,id)])),
  'household-new':()=>householdForm(),'household-edit':householdForm,
  'household-archive':id=>data.archive_ready?deleteForm('invitations',id):changePlannerRecord('invitations',id,{archived:!data.invitations.find(i=>i.id===id).archived}),
  'guest-new':invitationId=>guestForm('',invitationId),'guest-edit':id=>guestForm(id),
  'guest-rsvp':(id,rsvp)=>changePlannerRecord('guests',id,{rsvp}),
  'guest-archive':id=>data.archive_ready?deleteForm('guests',id):changePlannerRecord('guests',id,{archived:!data.guests.find(g=>g.id===id).archived}),
  'guests-import':importGuests,'guests-export':exportGuests,'dj-songs':djSongsForm,'task-new':()=>taskForm(),'task-edit':taskForm,'tasks-seed':seedTasks,
  'task-toggle':id=>changePlannerRecord('tasks',id,{completed:!data.tasks.find(t=>t.id===id).completed}),
  'task-archive':id=>data.archive_ready?deleteForm('tasks',id):changePlannerRecord('tasks',id,{archived:!data.tasks.find(t=>t.id===id).archived}),
  'archive-restore':token=>archiveAction(token,'restore'),
  'archive-purge':token=>archiveAction(token,'purge'),
  'archive-files':cleanupArchiveFiles,
  'task-filter':id=>{taskFilter=id;render();},
  'reset-request': renderResetRequest, 'back-to-login': () => renderLogin(),
  start, refresh: reload, settings: () => settingsForm(), export: exportCSVs,
  'category-new': () => categoryForm(), 'category-edit': categoryForm,
  'filter-category': id => {selectedCategory=id;tab='budget';render();$('#expenses').scrollIntoView({block:'start'});},
  'vendor-new': () => vendorForm(), 'vendor-edit': vendorForm, 'vendor-note':vendorNoteForm,
  'expense-new': () => expenseForm(), 'expense-edit': expenseForm,
  'expense-open': id => {selectedExpense=id;render();$('#expense-detail').scrollIntoView({block:'start'});},
  'quote-new': id => quoteForm('',id), 'quote-edit': id => quoteForm(id),
  'package-new': id => packageForm(id), 'package-link':packageLinkForm,
  'package-criteria': () => criterionCatalogForm({data,openForm,operation}),
  'vendor-quote-new': id => quoteForm('','',id),
  prefer: async id => {const q=data.quotes.find(q => q.id===id);await savePlanningRecord('expenses',data.expenses.find(e => e.id===q.expense_id),{preferred_quote_id:id});await reloadAfterSave();},
  'clear-preferred': async id => {await savePlanningRecord('expenses',data.expenses.find(e => e.id===id),{preferred_quote_id:null});await reloadAfterSave();},
  book: id => bookForm(id), 'book-quote': id => {const q=data.quotes.find(q => q.id===id);bookForm(q.expense_id,id);}, amend: amendForm,
  'installment-new': id => installmentForm('',id), 'installment-edit': id => installmentForm(id),
  'payment-new': () => paymentForm(), 'payment-expense': id => paymentForm(id),
  'payment-installment': id => paymentForm(data.installments.find(i => i.id===id).expense_id,id),
  retry: async () => {await api.retryPending();if (!receptionSelection) receptionMessage='';notify('Original save confirmed.');await reloadAfterSave();},
  'cancel-recovery': signOut,
  logout: signOut,
};
async function signOut() {
  clearInviteLink();
  resetPrivateUI();
  try { await api.signOut(); }
  finally { renderLogin(); }
}
function currentGuestFilters() {
  if (!data || !canViewFeature(data,'guests')) return null;
  if (tab==='guests' && data.planner_ready) return guestFilters;
  if (tab==='seating' && data.seating_ready && canViewFeature(data,'seating')) return seatingFilters;
  return null;
}
function updateSeatingGuestResults() {
  const plan=seatingPlan(data,seatingEvent);
  const results=$('#unassigned-guest-results');
  results.innerHTML=renderUnassignedGuests(plan,unassignedGuests(plan),data.members||[],{
    search:seatingSearch,canAssign:canAssignGuests(data),selectedGuest:receptionSelection?.guestId,filters:seatingFilters
  });
  results.scrollTop=0;
}
function updateGuestResults() {
  $('#guest-results').innerHTML=renderGuestHouseholds(data,guestFilters,guestViewOptions());
}
function updateGuestFilterControls(filters) {
  for (const group of ['rsvp','tag']) {
    $(`#${tab}-filter-${group}-summary`).textContent=selectionSummary(group,filters[group]);
  }
  $(`#${tab}-clear-guest-filters`).hidden=!hasClearableGuestFilters(filters);
  if (tab==='seating') updateSeatingGuestResults();
  else updateGuestResults();
}
function closeGuestFilterOutside(event) {
  const dropdown=$('[data-guest-filter][open]');
  if (!dropdown || dropdown.contains(event.target)) return;
  const restoreFocus=dropdown.contains(document.activeElement);
  dropdown.open=false;
  if (restoreFocus) dropdown.querySelector('summary').focus({preventScroll:true});
}
document.addEventListener('focusin',closeGuestFilterOutside);
document.addEventListener('click', async event => {
  closeGuestFilterOutside(event);
  if (event.target.id===`${tab}-clear-guest-filters`) {
    const filters=currentGuestFilters();
    if (!filters) return;
    Object.assign(filters,guestFilterDefaults());
    if (tab==='guests') {
      guestFilters.table='';
      const table=$('#f-guest-table');
      if (table) table.value='';
    }
    for (const checkbox of document.querySelectorAll('.guest-filters [data-guest-filter-group]:checked')) checkbox.checked=false;
    $(`#${tab}-filter-rsvp-toggle`).focus({preventScroll:true});
    updateGuestFilterControls(filters);
    return;
  }
  const target = event.target.closest('[data-action]'); if (!target) return;
  const action = target.dataset.action;
  if (!canRunPlannerAction(data,action,target.dataset.id)) return;
  const wasOpen = dialog.open;
  event.preventDefault(); target.disabled=true;
  try {
    const result = actions[action]?.(target.dataset.id,target.dataset.value);
    if (!wasOpen && dialog.open) editor.rememberOpener(target);
    await result;
  } catch(error){notify(errorMessage(error),true); if(data)render();} finally{target.disabled=false;}
});
document.addEventListener('change',event => {
  if (['f-inv-filter','f-inv-scope'].includes(event.target.id)) inventory.filter(event.target);
  const group=event.target.dataset?.guestFilterGroup;
  if (group==='tag' || group==='rsvp') {
    const filters=currentGuestFilters();
    if (!filters) return;
    const {checked,value}=event.target;
    filters[group]=checked ? [...filters[group],value] : filters[group].filter(option=>option!==value);
    updateGuestFilterControls(filters);
    return;
  }
  if(event.target.id==='f-seating-unit'&&event.target.value)showSeatingUnit(event.target.value);
  if(event.target.id==='comparison'){comparison=event.target.value;$('#bars').innerHTML=bars(comparison);}
  if(event.target.id==='f-menu-group'){menuFilters.group=event.target.value;render();}
  if(event.target.id==='f-menu-vendor'){menuFilters.vendor=event.target.value;render();}
  if(event.target.id==='f-schedule-filter'){scheduleFilter=event.target.value;render();}
  if(event.target.id==='f-itinerary-track'){itineraryTrack=event.target.value;render();}
  if(event.target.id==='f-category-filter'){selectedCategory=event.target.value;render();}
  if(event.target.id==='f-guest-table'){
    guestFilters.table=event.target.value;
    updateGuestFilterControls(guestFilters);
  }
  if(event.target.id==='f-guest-view'){guestFilters.view=event.target.value;updateGuestResults();}
});
document.addEventListener('input',event=>{
  if (event.target.id==='f-inventory-search') inventory.filter(event.target);
  if (event.target.id==='f-seating-search' && tab==='seating' && data?.seating_ready
      && canViewFeature(data,'seating') && canViewFeature(data,'guests')) {
    seatingSearch=event.target.value;
    updateSeatingGuestResults();
    return;
  }
  if (event.target.id==='f-menu-search') {
    menuFilters.search=event.target.value;
    $('#menu-dish-results').innerHTML=renderMenuDishes(data,menuFilters,data.shared ? {
      readOnly:!canEditFeature(data,'menu'),canDelete:canDeleteFeature(data,'menu'),canSeeGuests:canViewGuestMeals(data)
    } : undefined);
    displayCurrentPhotos();
    return;
  }
  if(event.target.id!=='f-guest-search')return;
  guestFilters.search=event.target.value;
  updateGuestResults();
});
const receptionDragType = 'application/x-reception-guest';
document.addEventListener('dragstart',event=>{
  const source = event.target.closest('[data-action="reception-guest"]');
  if (!source || !event.dataTransfer) return;
  try {
    if (!selectReceptionGuest(source.dataset.id)) { event.preventDefault(); return; }
    const selection = receptionSelection;
    event.dataTransfer.setData(receptionDragType,selection.guestId);
    event.dataTransfer.effectAllowed='move';
    receptionDrag=selection;
    source.addEventListener('dragend',()=>{
      if (receptionDrag===selection) cancelReceptionSelection();
      finishReceptionGesture();
    },{once:true});
    updateReceptionControls();
  } catch (error) {
    clearReceptionSelection();
    event.preventDefault();
    notify(errorMessage(error),true);
  }
});
function receptionDropTarget(event) {
  if (!receptionDrag || receptionDrag!==receptionSelection || !event.dataTransfer?.types.includes(receptionDragType)) return;
  return event.target.closest('[data-action="reception-chair"]');
}
document.addEventListener('dragover',event=>{
  const target = receptionDropTarget(event);
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect='move';
  target.classList.add('drop-target');
});
document.addEventListener('dragleave',event=>{
  receptionDropTarget(event)?.classList.remove('drop-target');
});
document.addEventListener('drop',event=>{
  const target = receptionDropTarget(event);
  if (!target) return;
  event.preventDefault();
  target.classList.remove('drop-target');
  if (event.dataTransfer.getData(receptionDragType)===receptionSelection.guestId) {
    void placeReceptionGuest(target.dataset.id,Number(target.dataset.value));
  }
});
document.addEventListener('keydown',event=>{
  if (event.key!=='Escape' || dialog.open) return;
  const dropdown=event.target.closest('[data-guest-filter][open]');
  if (dropdown) {
    event.preventDefault();
    dropdown.open=false;
    dropdown.querySelector('summary').focus({preventScroll:true});
  } else if (receptionSelection && !receptionDrag) {
    event.preventDefault();
    cancelReceptionSelection(true);
  }
});
$('#cancel').onclick = () => dialog.close();
dialog.addEventListener('cancel',event => {if($('#cancel').disabled)event.preventDefault();});
function refreshOnReturn() {
  if (document.hidden || !api?.session || api.session.recovery || handlingAuthRedirect || hubOptions) return;
  if (data) sync.changed();
  else if (!sync) void start();
}
window.addEventListener('focus', refreshOnReturn);
window.addEventListener('online', refreshOnReturn);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sync?.pause();
  else refreshOnReturn();
});
window.addEventListener('hashchange',() => {
  const parameters = takeAuthRedirect(window.location, window.history);
  if (api && parameters) void finishAuthRedirect(parameters);
});

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl) || !config.publishableKey.startsWith('sb_publishable_')) {
  $('#main').innerHTML='<section class="panel login"><p class="eyebrow">READY WHEN YOU ARE</p><h1>Set up your shared budget.</h1><p>Add your Supabase project URL and publishable key to <code>docs/config.js</code>, then reload. Follow the README to apply the migration and provision both accounts.</p></section>';
} else {
  api = new Api(config);
  api.onSession=() => {if(api.session && weddingId)connectLive();};
  void finishAuthRedirect(initialAuthRedirect);
}
