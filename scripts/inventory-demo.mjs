export const starterCategories = [
  'Ceremony décor', 'Reception décor', 'Centerpieces', 'Florals and greenery', 'Lighting',
  'Signage', 'Table settings', 'Linens', 'Stationery', 'Wedding favors',
  'Attire and accessories', 'Personal belongings', 'Emergency supplies', 'Assembly supplies', 'Miscellaneous'
];

export function seedInventory(data, second) {
  const uuid = n => `dec0000${second ? 2 : 1}-0000-4000-8000-${String(n).padStart(12,'0')}`;
  data.inventory = [];
  data.archive_entries ??= [];
  function add(n, kind, name, fields) {
    const id = uuid(n);
    data.inventory.push({id,kind,name,version:1,...fields});
    return id;
  }
  const categories = new Map(starterCategories.map((name,i)=>[name,add(i+1,'category',name,{position:i+1})]));
  if (second) return;

  // Keep the base fixture's guest assignment and saved coordinates when giving tables UUIDs.
  const {positions} = data.reception_layout;
  for (const table of data.seating_units.filter(t=>t.event==='reception')) {
    const old = table.id;
    table.id = uuid(30+table.position);
    for (const p of data.seating_placements) if (p.unit_id===old) p.unit_id=table.id;
    positions[table.id] = positions[old];
    delete positions[old];
  }
  for (let i=2;i<=8;i++) {
    data.seating_units.push({id:uuid(31+i),event:'reception',label:'Table '+i,shape:'round',capacity:8,position:i+1});
  }
  const head = data.seating_units.find(t=>t.shape==='rectangle').id;
  function item(n,name,category,method,fields={}) {
    return add(n,'item',name,{category_id:categories.get(category),unit:'each',method,quantity:0,...fields});
  }
  function acquire(n,item_id,name,method,quantity,fields={}) {
    add(n,'acquisition',name,{item_id,method,quantity,received:quantity,...fields});
  }
  const part = (id,quantity=1,consumed=false)=>({id,quantity,consumed});
  const charger = item(101,'Wooden charger','Table settings','owned',{size:'12 inches',storage:'Hall closet'});
  const moss = item(102,'Moss base','Centerpieces','make',{assembly:'Glue preserved moss onto a felt circle.'});
  const cloche = item(103,'Glass cloche','Centerpieces','borrow',{handling:'Wrap each dome separately.'});
  const lantern = item(104,'Lantern','Lighting','buy',{
    color:'Antique gold',supplier:'Firefly Home',unit_cents:1500,url:'https://example.invalid/lantern',tags:'woodland, reusable',
    description:'Small pierced metal lantern with a hinged door.',notes:'Keep two for our patio.'
  });
  const lights = item(105,'String lights','Lighting','buy',{unit:'strand',unit_cents:350});
  const stems = item(106,'Artificial flower stems','Florals and greenery','buy',{unit:'stem',color:'Lavender',unit_cents:100});
  const mushrooms = item(107,'Decorative mushrooms','Centerpieces','make',{assembly:'Paint the caps red with white dots.'});
  const batteries = item(108,'AA batteries','Assembly supplies','buy',{pack:12,unit_cents:50});
  acquire(201,charger,'Family dinner set','owned',8);
  acquire(202,moss,'Felt circles with moss','make',8);
  acquire(203,cloche,'Loan from Jules','borrow',8,{
    supplier:'Jules',return_on:'2027-06-21',return_instructions:'Wipe the domes and return in the divided crate.'
  });
  acquire(204,lantern,'Patio lanterns','owned',2);
  acquire(205,lantern,'Firefly Home order','buy',4,{
    received:3,cost_cents:6000,supplier:'Firefly Home',ordered_on:'2027-05-04',due_on:'2027-05-18'
  });
  acquire(206,lights,'Copper wire lights','buy',16,{cost_cents:5600});
  acquire(207,stems,'Silk lavender bundles','buy',48,{cost_cents:4800});
  acquire(208,mushrooms,'Painted clay mushrooms','make',24);
  acquire(209,batteries,'Three packs of twelve','buy',36,{cost_cents:1800});

  const centerpiece = add(301,'arrangement','Woodland centerpiece',{
    mode:'all',tables:[head],completed:3,minutes:20,event:'Reception',person:'Jules',
    components:[part(charger),part(moss),part(cloche),part(lantern),part(lights,2),part(stems,6),part(mushrooms,3),part(batteries,4,true)],
    assembly:'Lay moss on the charger. Nestle the lantern, flowers and mushrooms in the moss. Wind the lights around them and fit the dome.',
    setup:'Center the charger on the table. Switch on both strands and tuck the battery boxes behind the lantern.',
    handling:'Keep upright. Lift by the wooden base.',breakdown:'Bring home'
  });
  const urn = item(109,'Stone urn','Ceremony décor','owned');
  const fern = item(110,'Potted fern','Florals and greenery','owned');
  acquire(210,urn,'Porch urns','owned',2);
  acquire(211,fern,'Porch ferns','owned',2);
  add(302,'arrangement','Altar greenery',{
    quantity:2,mode:'manual',completed:2,components:[part(urn),part(fern)],event:'Ceremony',location:'Altar',
    person:'Rowan',setup:'Place one fern in its urn on each side of the altar.',breakdown:'Bring home',
    move_to:'Reception entrance',move_when:'After the recessional',move_person:'Jules',
    move_instructions:'Use the garden cart to move both urns. Place one on each side of the doors.'
  });
  const garland = item(111,'Ivy garland','Reception décor','owned',{
    quantity:3,spare:1,location:'Staircase',setup:'Tie three garlands to the outside of the railing.',person:'Jules'
  });
  acquire(212,garland,'Salvaged ivy','owned',5,{damaged:1});
  add(303,'arrangement','Head table swag',{
    mode:'selected',tables:[head],components:[part(garland,2)],completed:1,person:'Jules',
    setup:'Drape the ivy across the front and fasten with clips.',breakdown:'Return to lender'
  });
  acquire(213,garland,'Extra ivy for the head table','borrow',3,{returned:1,supplier:'Jules',return_on:'2027-06-20',return_instructions:'Leave the remaining two with Jules after dinner.'});
  const sign = item(112,'Welcome sign','Signage','make',{
    quantity:1,location:'Welcome table',person:'Iris',setup:'Rest the sign on the venue easel.',breakdown:'Bring home'
  });
  acquire(214,sign,'Hand-lettered welcome board','make',1);
  const frame = item(113,'Family portrait','Personal belongings','owned',{
    quantity:1,location:'Memorial table',person:'Rowan',setup:'Stand beside the guest book.',breakdown:'Bring home'
  });
  acquire(215,frame,'Framed portrait','owned',1);
  item(114,'Guest book','Stationery','buy',{wishlist:true,unit_cents:2800,location:'Memorial table'});
  const easel = item(115,'Easel','Signage','provided',{quantity:1,location:'Welcome table',supplier:'The garden',breakdown:'Leave with venue'});
  acquire(216,easel,'Venue easel','provided',1,{received:0,due_on:'2027-06-19'});

  // Two lines from the existing catering package. No new budget or payment records.
  const {id:expense_id,vendor_id} = data.expenses[0];
  const supplier = data.vendors.find(v=>v.id===vendor_id).name;
  for (const [n,name,quantity,cost_cents] of [[116,'Ivory tablecloth',9,9000],[117,'Linen napkin',70,7000]]) {
    const linen = item(n,name,'Linens','rent',{quantity,vendor_id,supplier,location:'Dining room',breakdown:'Return to rental company'});
    acquire(n+110,linen,name+' rental','rent',quantity,{
      received:0,cost_cents,expense_id,supplier,due_on:'2027-06-19',return_on:'2027-06-20',
      return_instructions:'Put used linens in the caterer’s laundry bags for morning pickup.'
    });
  }
  const crate = add(401,'container','Padded crate A',{location:'Dining room',person:'Jules',handling:'Glass inside. Do not stack.',status:'ready'});
  add(501,'packing','Centerpieces in crate A',{target_id:centerpiece,container_id:crate,quantity:3});
  add(502,'packing','Welcome board',{target_id:sign,quantity:1});
}
