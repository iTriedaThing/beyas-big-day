// Loopback fixture only. These tokens encode UI scenarios, never real authorization.
import {plannerFeatures,canRetryScopedSave,canEditFeature,canDeleteFeature} from '../docs/permissions.js';

const prefix='fixture-partner.';
const levels=['view','edit','delete','manage'];
export const available=Object.fromEntries(plannerFeatures.map(([id])=>[id,levels]));

export function memberToken(grants={vendors:'view'}){
  if(!grants || typeof grants!=='object' || Array.isArray(grants) ||
     !Object.entries(grants).every(([id,level])=>Object.hasOwn(available,id) && levels.includes(level))){
    throw new Error('Invalid demo permissions');
  }
  return prefix+Buffer.from(JSON.stringify(grants)).toString('base64url');
}

export function permissions(token){
  if(token==='fixture-partner') return {vendors:'view'};
  if(!token?.startsWith(prefix)) return null;
  const grants=JSON.parse(Buffer.from(token.slice(prefix.length),'base64url').toString());
  if(memberToken(grants)!==token) throw new Error('Invalid demo session');
  return grants;
}

export {inventoryRequest,inventorySnapshot} from './inventory-mock.mjs';
const fields={
  inventory:['inventory'],
  budget:['categories','expenses','installments','payments','amendments'],
  vendors:['vendors','vendor_photos','quotes','comparison_lists','comparison_criteria','comparison_options',
    'comparison_answers','criterion_catalog','vendor_packages_ready','vendor_criteria_ready','comparison_ready'],
  guests:['guests','invitations'],planning:['tasks'],schedule:['events'],itinerary:['itinerary_items'],
  seating:['seating_units','seating_placements','seating_revisions','reception_layout'],
  menu:['menu_courses','menu_options'],archive:['archive_entries']
};

export function scopedSnapshot(data,grants){
  const {id,name,currency,time_zone,primary_color,accent_color}=data.wedding;
  const wedding={id,name,currency,time_zone,primary_color,accent_color};
  const result={wedding,members:data.members,permissions:grants};
  for(const feature of Object.keys(grants)){
    for(const key of fields[feature] || []) result[key]=data[key];
  }
  if(grants.budget) wedding.cap_cents=data.wedding.cap_cents;
  if(grants.inventory || grants.schedule || grants.itinerary || grants.planning) wedding.wedding_date=data.wedding.wedding_date;
  if(grants.moodboard) Object.assign(wedding,{pinterest_board_url:data.wedding.pinterest_board_url,board_version:data.wedding.version});
  if(grants.guests) wedding.planning_headcount=data.wedding.planning_headcount;
  if(grants.menu){
    wedding.menu_service_style=data.wedding.menu_service_style;
    wedding.menu_service_revision=data.wedding.menu_service_revision;
    if(grants.budget) wedding.menu_expense_id=data.wedding.menu_expense_id;
    result.guest_meals=grants.guests ? data.guest_meals : [];
  }
  // data is already a per-request clone.
  if(!grants.budget) for(const quote of result.quotes || []) delete quote.expense_id;
  if(!grants.seating) for(const guest of result.guests || []) delete guest.meal_table;
  if(!grants.guests) for(const placement of result.seating_placements || []) delete placement.guest_id;
  if(!grants.vendors){
    for(const table of ['expenses','events','itinerary_items','menu_options']){
      for(const row of result[table] || []){
        delete row.vendor_id;
        delete row.extra_vendor_ids;
        delete row.preferred_quote_id;
        delete row.booked_quote_id;
      }
    }
  }
  return result;
}

export function allowed(path,body,fixture,grants){
  const snapshot={...fixture,permissions:grants,shared:true};
  if(path==='rpc/shared_payment_history') return !!grants.budget;
  if(path==='rpc/save_shared_board') return body.board_url
    ? canEditFeature(snapshot,'moodboard') : canDeleteFeature(snapshot,'moodboard');
  return canRetryScopedSave({path,options:{body}},snapshot);
}

export function manage(path,body,grants,delegated){
  const features=Object.keys(grants).filter(key=>grants[key]==='manage');
  const user_id='00000000-0000-0000-0000-000000000003';
  if(features.length && path==='rpc/feature_management'){
    const editable=Object.fromEntries(features.map(key=>[key,delegated[key] || 'none']));
    return Response.json({owner:false,members:[{user_id,display_name:'Taylor (demo)',email:'taylor@example.invalid',grants:editable}]});
  }
  if(features.includes(body.feature) && body.recipient===user_id && ['none','view','edit','delete'].includes(body.level)){
    delegated[body.feature]=body.level;
    return Response.json(null);
  }
  return Response.json({message:'Feature access required'},{status:403});
}
