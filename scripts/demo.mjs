import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const marker='.local/demo-generation';
export function generation() {
  return existsSync(marker) ? readFileSync(marker,'utf8') : 'initial';
}
export function seed(reset) {
  mkdirSync('.local',{recursive:true});
  if(reset || !existsSync(marker)) writeFileSync(marker,randomUUID());
  console.log('Development only. Both fictional weddings ready on next request. Run dev and refresh both tabs.');
}

export function customize(data, second) {
  const names=second ? ['Noor','Robin'] : ['Iris','Rowan'];
  Object.assign(data.wedding,{
    name:names.join(' & '), aisle_step:'complete',
    primary_color:second?'#234b68':'#472f5b', accent_color:second?'#943e28':'#314641'
  });
  data.members.forEach((member,i)=>{member.display_name=names[i];});
  for(const item of data.itinerary_items.slice(0,2)){
    item.track=names[item.track==='Maya'?0:1];
    item.title=item.track+' gets ready';
  }
  data.installments[1].amount_cents=180000;
  data.installments.push({...data.installments[1],id:'progress',label:'Second payment',amount_cents:90000,due_date:'2027-02-01'});
  data.payments.push({...data.payments[0],id:'p2',installment_id:'progress',amount_cents:45000,notes:'First half'});
}
