import {GUEST_TAGS} from './planner.js';
import {escapeHTML as esc} from './ui.js';

const groups = {
  rsvp: {label:'Reply', all:'All replies', options:[['yes','Attending'],['pending','Awaiting reply'],['no','Declined']]},
  tag: {label:'Relationship', all:'All relationships', options:GUEST_TAGS.map(tag=>[tag,tag])}
};

export const guestFilterDefaults = () => ({rsvp:[],tag:[]});
export const hasGuestSelections = ({rsvp,tag}) => rsvp.length>0 || tag.length>0;
export const hasClearableGuestFilters = filters => hasGuestSelections(filters) || Boolean(filters.table);
export const matchesGuestSelections = (guest,{rsvp,tag}) =>
  (!rsvp.length || rsvp.includes(guest.rsvp)) && (!tag.length || tag.includes(guest.tag));

export function selectionSummary(group, selected) {
  const {all,options} = groups[group];
  if (!selected.length) return all;
  if (selected.length===1) return options.find(([value])=>value===selected[0])[1];
  return `${selected.length} selected`;
}

export function renderGuestFilters(view, filters, includeDeclined=true) {
  return Object.entries(groups).map(([group,{label,options}])=>{
    const id = `${view}-filter-${group}`;
    const choices = includeDeclined || group!=='rsvp' ? options : options.filter(([value])=>value!=='no');
    return `<details class="guest-filter" id="${id}" name="${view}-guest-filters" data-guest-filter>
      <summary id="${id}-toggle"><span class="guest-filter-label">${label}</span><span class="guest-filter-value"><span id="${id}-summary">${esc(selectionSummary(group,filters[group]))}</span></span></summary>
      <fieldset aria-label="${label}">${choices.map(([value,text],index)=>`<label class="guest-filter-option"><input type="checkbox" id="${id}-${index}" data-guest-filter-group="${group}" value="${esc(value)}"${filters[group].includes(value)?' checked':''}> ${esc(text)}</label>`).join('')}</fieldset>
    </details>`;
  }).join('');
}

export function renderClearGuestFilters(view, filters) {
  return `<button type="button" class="secondary clear-guest-filters" id="${view}-clear-guest-filters"${hasClearableGuestFilters(filters)?'':' hidden'}>Clear Selection</button>`;
}
