import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderGuests,renderPlanning} from '../docs/planner-views.js';
import {renderMoodboard} from '../docs/features.js';
import {guestFilterDefaults} from '../docs/guest-filters.js';

const filters={search:'',view:'active',table:'',...guestFilterDefaults()};

test('Invited seats counts households and uses the singular for one',()=>{
  const data={planner_ready:true,wedding:{},members:[],
    invitations:[{id:'h1',household_name:'Taylor'},{id:'h2',household_name:'Lee'}],
    guests:[
      {id:'g1',invitation_id:'h1',name:'Alex Taylor',rsvp:'yes'},
      {id:'g2',invitation_id:'h1',name:'Sam Taylor',rsvp:'pending'},
      {id:'g3',invitation_id:'h2',name:'Jamie Lee',rsvp:'pending'},
    ],
  };
  for(const [households,seats,subtitle] of [[0,0,'0 households'],[1,2,'1 household'],[2,3,'2 households']]){
    const markup=renderGuests({...data,invitations:data.invitations.slice(0,households),guests:data.guests.slice(0,seats)},filters);
    assert.equal(markup.match(/Invited seats<\/span><strong[^>]*>\d+<\/strong><small>([^<]+)<\/small>/)?.[1],subtitle);
  }
});

test('shared guest and mood board views expose information without edit controls',()=>{
  const data={
    planner_ready:true,feedback_ready:true,archive_ready:true,members:[],
    wedding:{pinterest_board_url:'https://www.pinterest.com/test/board/'},
    invitations:[{id:'h',household_name:'Household',contact_email:'test@example.invalid',phone:'',mailing_address:'Test address'}],
    guests:[{id:'g',invitation_id:'h',name:'Guest name',rsvp:'yes',dietary_notes:'Test dietary note'}],
  };
  const guests=renderGuests(data,filters,{readOnly:true});
  assert.match(guests,/test@example.invalid[\s\S]*Test address[\s\S]*Guest name[\s\S]*RSVP · Attending[\s\S]*Test dietary note/);
  assert.doesNotMatch(guests,/data-action="(?:settings|household-|guest-|guests-import)/);
  assert.match(guests,/data-action="guests-export"/);
  const {details,preview}=renderMoodboard(data,{readOnly:true});
  assert.match(preview,/class="moodboard-frame"/);
  assert.match(preview,/Open board on Pinterest/);
  assert.match(details,/moodboard-refresh/);
  assert.doesNotMatch(details,/moodboard-edit|moodboard-remove/);
});
test('guest rendering escapes household, contact and guest content',()=>{
  const markup=renderGuests({planner_ready:true,wedding:{},members:[],invitations:[{id:'h',household_name:'<script>unsafe</script>',contact_email:'',phone:'',mailing_address:'',notes:'',archived:false}],guests:[{id:'g',invitation_id:'h',name:'<img src=x>',rsvp:'yes',tag:'<b>test</b>',dietary_flags:[]}]},filters);
  assert.ok(!markup.includes('<script>'));assert.ok(!markup.includes('<img src=x>'));assert.ok(markup.includes('&lt;img src=x&gt;'));
  assert.ok(markup.includes('1 attending, 0 pending, 0 declined'));
});
test('each household guest renders their name, actions, tags and RSVP controls in that order',()=>{
  const markup=renderGuests({
    planner_ready:true,feedback_ready:true,seating_ready:true,menu_ready:true,wedding:{},members:[],seating_units:[],
    invitations:[{id:'h',household_name:'Household',contact_email:'',phone:''}],
    guests:[
      {id:'g1',invitation_id:'h',name:'Alex Taylor',rsvp:'yes',tag:'Family'},
      {id:'g2',invitation_id:'h',name:'Sam Taylor',rsvp:'pending',tag:'Friends'},
    ],
  },filters);
  const rows=markup.split('class="guest-row ').slice(1);
  assert.equal(rows.length,2);
  for(const [index,name] of ['Alex Taylor','Sam Taylor'].entries()){
    const row=rows[index];
    assert.deepEqual([...row.matchAll(/class="(guest-person|actions guest-actions|guest-tags|rsvp-controls)"/g)].map(match=>match[1]),
      ['guest-person','actions guest-actions','guest-tags','rsvp-controls']);
    assert.ok(row.includes(`<strong title="${name}">${name}</strong>`));
    assert.ok(row.includes(`aria-label="${name} RSVP"`));
    assert.ok(row.includes('data-action="guest-seating"'));
  }
  assert.ok(rows[0].includes('data-action="menu-meal"'));
  assert.ok(!rows[1].includes('data-action="menu-meal"'));
});
test('Guest list shows Choose meals only for individually chosen sections in a buffet',()=>{
  const data={
    planner_ready:true,menu_ready:true,wedding:{menu_service_style:'buffet'},
    invitations:[{id:'h',household_name:'Household',contact_email:'',phone:''}],
    guests:[{id:'g',invitation_id:'h',name:'Attending guest',rsvp:'yes'}],
    menu_courses:[{id:'sides',name:'Sides',sort_order:1,choices_offered:false}],
  };
  assert.doesNotMatch(renderGuests(data,filters),/data-action="menu-meal"/);
  data.menu_courses.push({id:'main',name:'Mains',sort_order:2,choices_offered:true});
  assert.match(renderGuests(data,filters),/data-action="menu-meal"/);
  assert.doesNotMatch(renderGuests(data,filters,{canEditMenu:false}),/data-action="menu-meal"/);
});
test('guest filters include untagged guests by default and intersect choices with search and table',()=>{
  const data={
    planner_ready:true,seating_ready:true,wedding:{},members:[],
    invitations:[{id:'h',household_name:'Rivera household',contact_email:'',phone:''}],
    seating_units:[{id:'garden',label:'Garden',event:'reception'}],
    guests:[
      {id:'a',invitation_id:'h',name:'Alex Rivera',rsvp:'yes',tag:'Friends',meal_table:'Garden'},
      {id:'b',invitation_id:'h',name:'Jamie Rivera',rsvp:'no',tag:'Family',meal_table:'Garden'},
      {id:'c',invitation_id:'h',name:'Casey Rivera',rsvp:'pending',tag:'Family',meal_table:'Garden'},
      {id:'d',invitation_id:'h',name:'Jules Rivera',rsvp:'yes',tag:'Colleagues',meal_table:'Garden'},
      {id:'e',invitation_id:'h',name:'Lee Rivera',rsvp:'yes',meal_table:'Garden'},
      {id:'f',invitation_id:'h',name:'Robin Rivera',rsvp:'yes',tag:'Friends',meal_table:'Other'},
    ],
  };
  const all=renderGuests(data,filters);
  assert.match(all,/Lee Rivera/);
  assert.match(all,/All replies/);
  assert.match(all,/All relationships/);
  assert.match(all,/id="guests-clear-guest-filters" hidden/);
  const selected={...filters,tag:['Friends','Family'],rsvp:['yes','no'],table:'garden'};
  const both=renderGuests(data,selected);
  assert.match(both,/id="guests-clear-guest-filters">Clear Selection/);
  assert.match(both,/value="no" checked> Declined/);
  assert.match(both,/Alex Rivera[\s\S]*Jamie Rivera/);
  assert.doesNotMatch(both,/Casey Rivera|Jules Rivera|Lee Rivera|Robin Rivera/);
  const searched=renderGuests(data,{...selected,search:'JaMiE'});
  assert.match(searched,/Jamie Rivera/);
  assert.doesNotMatch(searched,/Alex Rivera/);
  assert.match(renderGuests(data,{...selected,search:'Lee'}),/No matches just yet/);
  assert.match(renderGuests({...data,invitations:[],guests:[]},selected),/Start with someone you love/);
});
test('task rendering preserves note line breaks and escapes notes and titles',()=>{
  const markup=renderPlanning({planner_ready:true,wedding:{wedding_date:null},members:[],tasks:[{id:'t',title:'<script>unsafe</script>',notes:'First line\nSecond line\n\n<b>note</b> & more',planning_window:'12_plus',completed:false}]},'all','2026-11-13');
  assert.doesNotMatch(markup,/<script>|<b>note<\/b>/);
  assert.ok(markup.includes('<small class="preline">First line\nSecond line\n\n&lt;b&gt;note&lt;/b&gt; &amp; more</small>'));
});
test('new planner screens stay usable while the additive migration is pending',()=>{
  assert.ok(renderGuests({planner_ready:false},{}).includes('Your budget is ready to use'));
  assert.ok(renderPlanning({planner_ready:false},'all','2026-11-13').includes('Your budget is ready to use'));
});
