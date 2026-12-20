import {button,escapeHTML as esc,input,select} from './ui.js';
import {timeZones} from './features.js';
import {plannerFeatures} from './permissions.js';

const levelLabels = {none:'No access',view:'View',edit:'Edit',delete:'Delete',manage:'Manage'};
const featureLabels = Object.fromEntries(plannerFeatures);
const initialAvailability = {guests:['view'],moodboard:['view']};

export function invitationRequest(fields, permissionsReady, available = initialAvailability) {
  const {target,recipient} = fields;
  const w = target === 'new' ? null : target;
  if (!w || !permissionsReady) return {command:'issue_planner_invite',args:{w,recipient}};
  const grants = Object.fromEntries(plannerFeatures
    .map(([feature]) => [feature,fields['access-'+feature]])
    .filter(([feature,level]) => available[feature]?.includes(level)));
  return {command:'issue_scoped_planner_invite',args:{w,recipient,grants}};
}

function grantChoices(levels, owner = true) {
  return Object.entries(levelLabels).filter(([level])=>level==='none' || (levels.includes(level) && (owner || level!=='manage')));
}

export function renderFeatureManagement(wedding, management, available, selectedMember) {
  const member = management.members.find(m=>m.user_id===selectedMember) || management.members[0];
  return `<div class="enrollment"><section class="panel"><h1>Manage feature access</h1>
    <p>${esc(wedding.name)}</p>
    ${member ? `<fieldset id="member-access-controls"><legend>Wedding members</legend>
      ${select('feature-member','Wedding member',management.members.map(m=>
        [m.user_id,m.display_name+(m.email?' • '+m.email:'')+(m.is_active===false?' (removed)':'')]),member.user_id)}
      ${member.is_active===false
        ? '<p>This member’s wedding access is removed. Restoring access brings back their previous permissions.</p>'
        : `<p>Feature access saves when you change a selection.</p><div class="feature-grants">
          ${plannerFeatures.filter(([feature])=>Object.hasOwn(member.grants,feature)).map(([feature,label])=>`
            <div>${select('grant-level-'+feature,esc(label),grantChoices(available[feature] || [],management.owner),member.grants[feature])}</div>`).join('')}
          </div>`}
      ${management.owner && typeof member.is_active==='boolean'
        ? `<p><button id="member-access-toggle" type="button">${member.is_active?'Remove from wedding':'Restore wedding access'}</button></p>` : ''}
      </fieldset>` : '<p>There are no members whose feature access you can change.</p>'}
    ${button('access-refresh','Back to weddings & invitations',wedding.id)}</section></div>`;
}

function invitationGrants(grants) {
  const entries = Object.entries(grants);
  return entries.length
    ? '<ul>'+entries.map(([feature,level])=>`<li>${esc(featureLabels[feature] || feature)} · ${esc(levelLabels[level] || level)}</li>`).join('')+'</ul>'
    : '<p>The owner can share features with you after you join.</p>';
}

export function normalizeInvitationId(id) {
  return typeof id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null;
}
export function invitationId(url) {
  return normalizeInvitationId(new URL(url).searchParams.get('invitation'));
}
export function invitationURL(base,id) {
  const url=new URL(base);
  url.hash=''; url.search=''; url.searchParams.set('invitation',id);
  return url.href;
}
export async function loadPlannerAccess(api,linkId) {
  try {
    const access=await api.request('rpc/planner_access',{method:'POST',body:{link_id:linkId}});
    if (!Array.isArray(access?.incoming) || !Array.isArray(access.weddings)
      || !Array.isArray(access.outgoing) || !Object.hasOwn(access,'accepted_wedding')) {
      throw new Error('Couldn’t check your weddings and invitations. Please try again.');
    }
    return {...access,enabled:true};
  }
  catch (error) {
    // Pages can be released before the database migration. Preserve existing planners.
    if (error.code!=='PGRST202') throw error;
    return {enabled:false,operator:false,incoming:[],outgoing:[],weddings:await api.request('weddings?select=id,name')};
  }
}
export function invitationLinkStatus(access,linkId) {
  if (!linkId) return 'none';
  if (!access.enabled) return 'unconfirmed';
  if (access.incoming.some(invite=>invite.id===linkId)) return 'pending';
  if (access.weddings.some(wedding=>wedding.id===access.accepted_wedding)) return 'accepted';
  return 'unavailable';
}
export function chooseWedding(access,{wedding,hub=false,linkId}={}) {
  if (hub) return null;
  const candidate=wedding || (linkId && access.accepted_wedding);
  if (candidate) return access.weddings.find(w=>w.id===candidate)?.id || null;
  if (linkId || access.incoming.length || access.weddings.length!==1) return null;
  return access.weddings[0].id;
}
export function invitationNotice(status) {
  const messages={
    sent:'Invitation accepted by the email service.',
    sent_unrecorded:'The email service accepted the invitation, but the planner couldn’t save its status. Check with the recipient before resending.',
    existing:'Invitation already requested. Check its status under Pending invitations.',
    limited:'Sending is limited to once per invitation per minute and 10 emails per hour. Try again later.',
    failed:'Email service rejected the invitation. Copy the link or try again later.',
    missing_sender:'Email wasn’t sent. The sender address is missing. Ask the administrator to set INVITATION_FROM in Supabase Edge Function secrets.',
    missing_provider_key:'Email wasn’t sent. Ask the administrator to set RESEND_API_KEY in Supabase Edge Function secrets.',
    missing_backend:'Email wasn’t sent. The administrator needs to check the Supabase URL and service role key.',
    missing_config:'Email wasn’t sent. Ask the administrator to check the invitation email settings in Supabase.',
    unauthorized:'Email wasn’t sent. Sign in again and retry from Pending invitations.',
    unavailable:'This invitation is unavailable or you no longer have permission to send it. Refresh your invitations.',
    invalid:'Email wasn’t sent. The invitation request was invalid. Refresh your invitations and try again.',
    auth_unavailable:'Email wasn’t sent. The planner couldn’t verify your session. Try again later.',
    claim_failed:'Email wasn’t sent. The planner couldn’t start the send request in the database. Try again later.',
  };
  return Object.hasOwn(messages,status) ? messages[status]
    : 'Email status unknown. Check with the recipient before resending or share the link privately.';
}

function pendingInvitation(invite,emailEnabled) {
  const statuses={
    sent:'Email accepted by provider', sending:'Sending email…',
    failed:'Email rejected', unknown:'Email status unknown',
  };
  const lastSent=invite.sent_at ? ' · Last sent '+new Date(invite.sent_at).toLocaleString() : '';
  const status=statuses[invite.mail_status] || 'No email recorded';
  const sendLabel=invite.sent_at || invite.mail_status==='unknown' ? 'Resend email' : 'Send email';
  return `<li><div><strong>${esc(invite.email)}</strong>
    <small>${esc(invite.wedding||'New beta wedding')} · Expires ${esc(new Date(invite.expires_at).toLocaleString())}</small>
    ${emailEnabled ? '<small>'+esc(status+lastSent)+'</small>' : ''}</div>
    <div class="actions">
      ${emailEnabled && invite.mail_status!=='sending' ? button('email-invite',sendLabel,invite.id) : ''}
      ${button('show-invite-link','Show link',invite.id)}
      ${button('revoke-planner-invite','Revoke link',invite.id)}
    </div></li>`;
}
export function renderAccess(access,{selected,linkId,requireInviteChoice=false,origin,target,issued,emailEnabled=false}) {
  const received=access.incoming;
  const invite=received.find(i=>i.id===(selected||linkId))
    || (!linkId && !requireInviteChoice && received.length===1?received[0]:null);
  const showChoices=received.length>1 || (received.length>0 && !invite);
  const locations=access.weddings.filter(w=>!access.feature_permissions_ready || w.is_owner).map(w=>[w.id,w.name]);
  if (access.operator) locations.push(['new','New beta wedding']);
  const canSend=access.enabled && locations.length>0;
  // Keep outbound invitations out of the way while a received invitation is being accepted.
  const separateSending=received.length>0 && canSend;
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  const link=access.outgoing.find(i=>i.id===issued);
  const selectedTarget=locations.some(([id])=>id===target)?target:locations[0]?.[0];
  const availability=access.available_feature_permissions || initialAvailability;
  return `<div class="enrollment"><section class="panel"><h1>Your Big Days</h1>
    ${access.weddings.length?`<div class="actions">${access.weddings.map(w=>button('open-wedding',esc(w.name),w.id)).join('')}</div>`:''}
    ${access.weddings.some(w=>w.can_manage_features)?`<ul class="seat-roster">${access.weddings.filter(w=>w.can_manage_features).map(w=>`<li><strong>${esc(w.name)}</strong>${button('feature-management','Manage feature access',w.id)}</li>`).join('')}</ul>`:''}
    ${!access.weddings.length&&!received.length&&!canSend?'<p>There is no wedding or pending invitation for this account. Ask the sender to invite the email address shown above. For your own wedding, ask your beta operator for a new-wedding invitation.</p>':''}
    </section>
    ${linkId&&!access.enabled?'<p class="panel" role="status">The planner couldn’t check this invitation. Use Refresh invitations to try again.</p>':''}
    ${received.length?`<section class="panel"><h2>Your invitations</h2>${showChoices?`<div class="actions">${received.map(i=>button('choose-planner-invite',i.wedding?'Join '+esc(i.wedding):'Create your Big Day',i.id)).join('')}</div>`:''}
      ${invite?`<form id="accept-planner-invite" data-id="${esc(invite.id)}"><h3>${invite.wedding?'Join '+esc(invite.wedding):'Create your private wedding'}</h3>${input('member_name','Your name in the planner','','text','required maxlength="100" autocomplete="given-name"')}
      ${invite.wedding?'':input('wedding_name','Wedding name','','text','required maxlength="120" placeholder="Our wedding"')+select('zone','Wedding time zone',timeZones(zone),zone)}
      ${invite.feature_grants ? invitationGrants(invite.feature_grants) : `<p>${invite.wedding?'Joining opens the shared planner.':'Create wedding opens your planner and gives this account access. You can invite other people later.'}</p>`}<button type="submit">${invite.wedding?'Join wedding':'Create wedding'}</button></form>`:''}</section>`:''}
    ${separateSending?`<details${link?' open':''}><summary>Manage invitations you send</summary>`:''}
    ${canSend?`<section class="panel"><h2>Invite someone</h2><form id="issue-planner-invite">${select('target','Invitation for',locations,selectedTarget)}${input('recipient','Recipient’s email address','','email','required maxlength="254" autocomplete="off"')}
      ${access.feature_permissions_ready?`<fieldset id="invite-feature-grants"${selectedTarget==='new'?' hidden':''}><legend>Feature access</legend>
        <p>Edit includes View. Delete includes Edit. Manage also lets a member change access for others on that feature.</p>
        <div class="feature-grants">${plannerFeatures.map(([id,label])=>availability[id]?.length
          ? `<div>${select('access-'+id,esc(label),grantChoices(availability[id]),'none')}</div>`
          : `<div><label for="f-access-${id}">${esc(label)}</label><select id="f-access-${id}" disabled><option>Unavailable</option></select></div>`).join('')}</div>
      </fieldset>`:''}
      <p>The link works for the recipient’s verified email for seven days.</p><button type="submit">${emailEnabled?'Send invitation':'Create invitation link'}</button></form></section>`:''}
    ${link?`<section class="panel"><h2>Share this invitation</h2>${input('share-link','Link for '+esc(link.email),invitationURL(origin,link.id),'url','readonly')}${link.feature_grants?invitationGrants(link.feature_grants):''}<p>Copy the link and send it privately to the invited person.</p>${button('copy-invite','Copy link')}</section>`:''}
    ${access.outgoing.length?`<section class="panel"><h2>Pending invitations</h2><ul class="seat-roster">${access.outgoing.map(i=>pendingInvitation(i,emailEnabled)).join('')}</ul></section>`:''}
    ${separateSending?'</details>':''}
    ${button('access-refresh','Refresh invitations')}</div>`;
}
