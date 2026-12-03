import test from 'node:test';
import assert from 'node:assert/strict';
import {comparisonModel, comparisonRows, outcome, starterCriteria} from '../docs/vendor-comparison.js';
import {comparisonView,listPicker} from '../docs/comparison-view.js';
import {criterionCatalogForm} from '../docs/criterion-catalog.js';
import {quotePriceBasis} from '../docs/budget.js';

function wedding() {
  return {
    wedding:{currency:'USD'}, vendors:[{id:'v',name:'Venue A'},{id:'b',name:'Venue B'}], expenses:[],
    quotes:[{id:'q',package_name:'Evening',vendor_id:'v',expense_id:'e',unit_cents:14500,pricing_basis:'per_person',headcount:100}],
    comparison_options:[['base','v',null,false],['pkg','v','q',true],['other','b',null,true]]
      .map(([id,vendor_id,quote_id,selected]) => ({id,vendor_id,quote_id,selected,list_id:'list'})),
    comparison_criteria:[{id:'suite',label:'Suite',position:10,must_have:true},{id:'food',label:'Dinner',position:1,must_have:false}]
      .map(c => ({...c,list_id:'list',section:'Visit'})),
    comparison_answers:[{id:'a',option_id:'base',criterion_id:'suite',list_id:'list',offer:'extra',fit:'auto',notes:'500 USD for the day'}]
  };
}
test('comparison View shows vendor terms without editing or Budget navigation', () => {
  const data={...wedding(),shared:true,archive_ready:true,permissions:{vendors:'view',budget:'none'},
    comparison_lists:[{id:'list',name:'Venue shortlist',version:1}]};
  const picker=listPicker(data);
  assert.match(picker,/Venue shortlist/);
  assert.doesNotMatch(picker,/data-action="compare-create"/);
  const html=comparisonView(data,data.comparison_lists[0],{filter:'all'});
  assert.match(html,/Evening/);
  assert.match(html,/500 USD for the day/);
  assert.match(html,/data-action="compare-filter"/);
  assert.doesNotMatch(html,/data-action="(?:quote-edit|compare-expense|compare-add|compare-answer|compare-criterion|compare-criterion-delete|compare-remove|compare-delete)"/);
});

test('comparison Edit permits changes and Budget navigation, with archive controls reserved for Delete', () => {
    const data={...wedding(),shared:true,archive_ready:true,permissions:{vendors:'edit',budget:'view'}};
    const list={id:'list',name:'Venue shortlist',version:1};
    const edit=comparisonView(data,list,{filter:'all'});
    for(const action of ['compare-add','compare-answer','compare-criterion','compare-remove','compare-expense']) {
      assert.match(edit,new RegExp('data-action="'+action+'"'));
    }
    assert.doesNotMatch(edit,/data-action="(?:compare-delete|compare-criterion-delete)"/);
    data.permissions.vendors='delete';
    const canDelete=comparisonView(data,list,{filter:'all'});
    assert.match(canDelete,/data-action="compare-delete"/);
    assert.match(canDelete,/data-action="compare-criterion-delete"/);
  });
test('package inherits even after removing the vendor column; explicit unknown and clearing have different meanings',() => {
  const data=wedding();
  const read=() => comparisonModel(data,'list').rows[0].cells.find(c => c.column.id==='pkg');
  assert.equal(read().result,'decide');
  assert.equal(read().inherited,true);
  data.comparison_answers.push({...data.comparison_answers[0],option_id:'pkg',offer:'unknown',notes:''});
  assert.equal(read().result,'ask');
  assert.equal(read().inherited,false);
  data.comparison_answers[1].offer='inherit';
  assert.equal(read().result,'decide');
  data.comparison_answers[0].fit='yes';
  assert.equal(read().result,'met');
  data.comparison_options[0].selected=true;
  assert.equal(comparisonModel(data,'list').columns.length,3);
});
test('each must-have is counted exactly once and tour filters can focus on one option',() => {
  const data=wedding(), model=comparisonModel(data,'list');
  assert.deepEqual(model.rows.map(r => r.criterion.id),['suite','food']);
  for (const c of model.columns) assert.equal(Object.values(c.counts).reduce((a,b) => a+b,0),model.mustHaves);
  assert.equal(comparisonRows(model,'ask').length,2);
  assert.equal(comparisonRows(model,'ask','pkg').length,0);
  assert.equal(comparisonRows(model,'ask','other').length,1);
  assert.equal(comparisonRows(model,'decide','pkg').length,1);
  assert.equal(comparisonRows(model,'different').length,1);
  assert.equal(outcome({offer:'included',fit:'no'}),'declined');
  assert.equal(outcome({offer:'conditional',fit:'auto'}),'decide');
  assert.equal(outcome({offer:'unavailable',fit:'auto'}),'unavailable');
});
test('different terms are visible even for two included offers; removed criteria do not count',() => {
  const data=wedding();
  const [answer]=data.comparison_answers;
  Object.assign(answer,{offer:'included',notes:'Ivory'});
  data.comparison_answers.push({...answer,option_id:'other',notes:'Choice of colors'});
  assert.equal(comparisonRows(comparisonModel(data,'list'),'different').length,1);
  data.comparison_criteria[0].removed=true;
  assert.equal(comparisonModel(data,'list').mustHaves,0);
});
test('templates are editable starting questions and other categories start blank',() => {
  for (const type of ['Venues','Caterers']) {
    const criteria=starterCriteria(type);
    assert.ok(criteria.length>=6);
    assert.ok(criteria.every(c => c.label && c.section && !c.must_have));
  }
  assert.deepEqual(starterCriteria('Custom'),[]);
});
test('saved package facts compare across and within vendors while checklist decisions retain precedence',() => {
  const data=wedding();
  data.criterion_catalog=[{id:'linen-key',label:'Linens',section:'Reception'},{id:'custom-key',label:'Candle storage'}];
  data.comparison_criteria=[
    {...data.comparison_criteria[0],label:'Linen selection',catalog_id:'linen-key'},
    {...data.comparison_criteria[1],label:'Candle storage',catalog_id:'custom-key'}
  ];
  data.quotes[0].package_items=[
    {criterion_id:'linen-key',label:'Table cloths',offer:'included',notes:'30 colors\n\nAsk for samples'},
    {criterion_id:'custom-key',label:'Candle storage',offer:'included',notes:'Lockable room'}
  ];
  data.quotes.push(
    {id:'same',vendor_id:'v',package_name:'Afternoon',pricing_basis:'fixed',unit_cents:null,package_items:[
      {label:'Linens',offer:'included',notes:'Only ivory'},
      {criterion_id:'custom-key',label:'Candle storage',offer:'unknown',notes:''}
    ]},
    {id:'different',vendor_id:'b',package_name:'Courtyard',pricing_basis:'fixed',unit_cents:0,package_items:[
      {criterion_id:'linen-key',label:'Linens',offer:'unavailable',notes:'Bring your own'}
    ]}
  );
  data.comparison_options.push({id:'same-pkg',vendor_id:'v',quote_id:'same',selected:true,list_id:'list'});
  data.comparison_options[2].quote_id='different';
  const cell=(row,column)=>comparisonModel(data,'list').rows[row].cells.find(cell=>cell.column.id===column);
  assert.equal(cell(0,'pkg').answer.notes,'30 colors\n\nAsk for samples');
  assert.equal(cell(0,'same-pkg').answer.notes,'Only ivory');
  assert.equal(cell(0,'other').result,'unavailable');
  assert.equal(cell(1,'pkg').answer.notes,'Lockable room');
  assert.equal(cell(1,'same-pkg').result,'ask');
  assert.equal(cell(1,'same-pkg').answer,undefined);
  const html=comparisonView(data,{id:'list',name:'Venue packages'},{filter:'different'});
  assert.match(html,/Included[\s\S]*Only ivory[\s\S]*Included[\s\S]*30 colors\n\nAsk for samples/);
  assert.match(html,/From package/);
  data.comparison_answers.push({option_id:'pkg',criterion_id:'suite',list_id:'list',offer:'unknown',fit:'auto',notes:'Recheck'});
  assert.equal(cell(0,'pkg').answer.notes,'Recheck');
  data.comparison_answers[1].offer='inherit';
  assert.equal(cell(0,'pkg').answer.notes,'500 USD for the day');
  Object.assign(data.comparison_answers[1],{offer:'package',fit:'no',notes:'Our palette needs more'});
  assert.equal(cell(0,'pkg').result,'declined');
  assert.equal(cell(0,'pkg').answer.notes,'30 colors\n\nAsk for samples');
  assert.equal(cell(0,'pkg').own.notes,'Our palette needs more');
});

test('the catalog sends only deliberately selected criteria and packages in one operation',()=>{
  const data={...wedding(),comparison_lists:[],criterion_catalog:[{id:'linens',label:'Linens',section:'Rentals'}]};
  let submit,request;
  criterionCatalogForm({data,openForm:(title,html,save)=>{
    assert.match(title,/Apply criteria/);
    assert.match(html,/name="package-q"/);
    assert.match(html,/name="criterion-linens"/);
    assert.doesNotMatch(html,/checked/);
    submit=save;
  },operation:(path,body)=>{ request={path,body}; }});
  assert.throws(()=>submit({custom_label:'',custom_section:''}),/Select at least one package/);
  submit({'package-q':'on','criterion-linens':'on',custom_label:' Candle storage ',custom_section:'Logistics'});
  assert.deepEqual(request,{path:'rpc/apply_vendor_criteria',body:{w:data.wedding.id,request:{
    package_ids:['q'],criterion_ids:['linens'],custom_label:'Candle storage',custom_section:'Logistics'
  }}});
});
test('columns reuse saved quote prices and safely render terms and vendor names',() => {
  const data=wedding();
  data.vendors[0].name='<Garden>';
  data.comparison_answers[0].notes='Ask about <suite>\n\nChairs & tables';
  data.expenses=[{id:'e',booked_quote_id:'q',menu_linked:true}];
  const html=comparisonView(data,{id:'list',name:'Venues'},{filter:'all'});
  assert.match(html,/\$14,500.00/);
  assert.match(html,/\$145.00 per guest × 100 guests/);
  assert.match(html,/Awaiting quote/);
  assert.match(html,/View agreement/);
  assert.doesNotMatch(html,/data-action="quote-edit"|<Garden>|<suite>/);
  assert.ok(html.includes('<p>Ask about &lt;suite&gt;\n\nChairs &amp; tables</p>'));
  assert.equal(quotePriceBasis({pricing_basis:'fixed'},'USD'),'Fixed package price');
});
