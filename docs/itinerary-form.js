import {escapeHTML as esc, input, textarea} from './ui.js';
import {itineraryRecord, vendorIds, timeMinutes} from './itinerary.js';

const preference='itinerary.period';
function lastPeriod(){
  try { return localStorage.getItem(preference)==='PM'?'PM':'AM'; }
  catch { return 'AM'; }
}
function check(name,label,checked){
  return `<label class="check-label"><input type="checkbox" name="${name}" ${checked?'checked':''}>${esc(label)}</label>`;
}
function clock(key,label,value){
  const minutes=value?timeMinutes(value):null;
  const period=value?(minutes<720?'AM':'PM'):lastPeriod();
  const part=(name,placeholder,n)=>`<input name="${key}_${name}" inputmode="numeric" aria-label="${label} ${name}" placeholder="${placeholder}" maxlength="2" pattern="[0-9]{1,2}" value="${value?n:''}" ${key==='start'?'required':''}>`;
  return `<fieldset class="activity-group"><legend>${label}</legend><div class="activity-clock">
    ${part('hour','HH',Math.floor(minutes/60)%12||12)}<span>:</span>${part('minute','MM',String(minutes%60).padStart(2,'0'))}
    ${['AM','PM'].map(p=>`<label><input type="radio" name="${key}_period" value="${p}" ${p===period?'checked':''}><span>${p}</span></label>`).join('')}
  </div></fieldset>`;
}
export function readClock(f,key){
  const hour=f[key+'_hour'],minute=f[key+'_minute'],period=f[key+'_period'];
  if(key==='end'&&!hour&&!minute)return '';
  if(!/^(0?[1-9]|1[0-2])$/.test(hour)||!/^([0-5]?\d)$/.test(minute)||!['AM','PM'].includes(period))
    throw new Error(`Enter a complete ${key} time with an hour from 1 to 12 and minutes from 00 to 59.`);
  const h=Number(hour)%12+(period==='PM'?12:0);
  return String(h).padStart(2,'0')+':'+minute.padStart(2,'0');
}
export function activityFields(item,partners,vendors,filter){
  const track=item?.track||filter||'Together';
  const custom=item?.custom_track||(!partners.includes(track)&&track!=='Together'?track:'');
  const linked=vendorIds(item);
  return input('title','Activity',item?.title||'','text','required maxlength="160"')
    +check('following','Starts after midnight on the following day',item?.day_offset===1)
    +clock('start','Start time',item?.start_time)+clock('end','End time (optional)',item?.end_time)
    +'<p class="muted">Use the wedding time zone. An earlier end time means the next day.</p>'
    +`<fieldset class="activity-group"><legend>Who is this for?</legend><div class="activity-options">
      ${partners.map((name,i)=>check('partner'+i,name,track==='Together'||track===name)).join('')}
      ${check('custom','Custom',!!custom)}</div>
      <div data-custom-track ${custom?'':'hidden'}>${input('custom_name','Custom track',custom,'text','maxlength="100" placeholder="Wedding party" '+(custom?'required':'disabled'))}</div>
    </fieldset>`
    +input('location','Location',item?.location||'','text','maxlength="500"')
    +(vendors?.length?`<fieldset class="activity-group"><legend>Vendors and venues (optional)</legend><div class="activity-options activity-vendors">
      ${vendors.map((v,i)=>check('vendor'+i,v.name,linked.includes(v.id))).join('')}</div></fieldset>`:'')
    +textarea('notes','Notes',item?.notes||'');
}
export function activityRecord(f,partners,vendors){
  const selected=partners.filter((_,i)=>f['partner'+i]);
  const custom=f.custom?f.custom_name?.trim():'';
  if(f.custom&&!custom)throw new Error('Enter a name for the custom track.');
  if(custom?.length>100)throw new Error('Use up to 100 characters for the custom track.');
  if(custom&&(custom==='Together'||partners.includes(custom)))throw new Error('Use the partner checkboxes for this track.');
  if(!selected.length&&!custom)throw new Error('Choose a partner or a custom track.');
  const ids=vendors?.filter((_,i)=>f['vendor'+i]).map(v=>v.id);
  const record=itineraryRecord({...f,day_offset:f.following?1:0,track:selected.length===2?'Together':selected[0]||custom,
    start_time:readClock(f,'start'),end_time:readClock(f,'end'),vendor_id:ids?.[0]});
  record.custom_track=selected.length&&custom?custom:null;
  if(ids)record.extra_vendor_ids=ids.slice(1);
  else delete record.vendor_id;
  return record;
}
export function bindActivityFields(root){
  root.onchange=({target})=>{
    if(target.name==='custom'){
      const box=root.querySelector('[data-custom-track]'),field=box.querySelector('input');
      box.hidden=field.disabled=!target.checked;
      field.required=target.checked;
      if(target.checked)field.focus();
    }
    if(target.name==='start_period'||target.name==='end_period'){
      try { localStorage.setItem(preference,target.value); } catch { /* Storage unavailable. */ }
      const form=target.form.elements;
      if(target.name==='start_period'&&!form.end_hour.value&&!form.end_minute.value)form.end_period.value=target.value;
    }
  };
}
