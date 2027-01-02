// Local preview only. Keep deleted rows outside the serializable wedding snapshot.
import {isDeepStrictEqual} from 'node:util';
import {validateInventory} from '../docs/inventory.js';
import {canViewFeature,canEditFeature,canDeleteFeature} from '../docs/permissions.js';

const archives = new WeakMap();
const inventoryKind = 'inventory_records';
const kinds = ['category','item','arrangement','container','packing','acquisition'];
const budgetFields = ['unit_cents','cost_cents','expense_id'];
const conflict = 'Someone changed this record. Refresh and review.';
const denied = () => Response.json({message:'Feature access required'},{status:403});
const reject = message => Response.json({message},{status:409});
const success = () => Response.json(null);
const access = grants => ({shared:!!grants,permissions:grants});

export function inventorySnapshot(snapshot,grants) {
  if (!snapshot.inventory) return;
  const member = access(grants);
  const visible = canViewFeature(member,'inventory');
  if (!canViewFeature(member,'archive')) delete snapshot.archive_entries;
  else snapshot.archive_entries = (snapshot.archive_entries || [])
    .filter(entry=>entry.kind!==inventoryKind || visible)
    .map(entry=>entry.kind!==inventoryKind ? entry : {...entry,
      can_restore:canEditFeature(member,'inventory') && canEditFeature(member,'archive'),
      can_purge:canDeleteFeature(member,'inventory') && canDeleteFeature(member,'archive')
    });
  if (!visible) {
    delete snapshot.inventory;
    return;
  }
  const tables = snapshot.seating_units.filter(t=>t.event==='reception');
  const categories = new Set(snapshot.inventory.filter(r=>r.kind==='category').map(r=>r.id));
  for (const row of snapshot.inventory) {
    if (!categories.has(row.category_id)) delete row.category_id;
    if (row.tables) row.tables = row.tables.filter(id=>tables.some(t=>t.id===id));
    if (!snapshot.expenses.some(e=>e.id===row.expense_id && !e.deleted)) delete row.expense_id;
    if (!snapshot.vendors.some(v=>v.id===row.vendor_id && !v.deleted)) delete row.vendor_id;
    if (['selected','all'].includes(row.mode)) {
      const ids = new Set(row.tables);
      row.table_count = tables.filter(t=>ids.has(t.id)===(row.mode==='selected')).length;
    }
    if (!canViewFeature(member,'seating')) delete row.tables;
    if (!canViewFeature(member,'vendors')) delete row.vendor_id;
    if (!canViewFeature(member,'budget')) for (const field of budgetFields) delete row[field];
  }
}

function validateChange(data,inventory,row,old) {
  validateInventory({...data,inventory});
  if (!row) return;
  if (row.category_id && row.category_id!==old?.category_id && !inventory.some(c=>c.id===row.category_id && c.kind==='category')) {
    throw new Error('Choose an active category.');
  }
  if (!row.name?.trim()) throw new Error('Enter a name.');
  if (row.vendor_id && row.vendor_id!==old?.vendor_id && !data.vendors.some(v=>v.id===row.vendor_id && !v.deleted)) throw new Error('Choose an active vendor.');
  if (!isDeepStrictEqual(row.tables,old?.tables) && row.tables?.some(id=>!data.seating_units.some(t=>t.id===id && t.event==='reception'))) {
    throw new Error('Choose active reception tables.');
  }
  if (row.expense_id && (row.expense_id!==old?.expense_id || row.cost_cents!==old?.cost_cents)) {
    const expense = data.expenses.find(e=>e.id===row.expense_id && !e.deleted);
    if (!expense) throw new Error('Choose an active expense.');
    const attributed = inventory.filter(r=>r.expense_id===expense.id).reduce((sum,r)=>sum+(r.cost_cents??0),0);
    if (expense.agreed_cents!=null && attributed>expense.agreed_cents) throw new Error('The split exceeds the agreed expense amount.');
  }
}

function save(data,archive,{record_id:id,kind,expected,changes},member) {
  if (!canEditFeature(member,'inventory')) return denied();
  if (!id || !kinds.includes(kind) || !changes || typeof changes!=='object' || Array.isArray(changes)) return reject('Invalid inventory record.');
  if ((!canViewFeature(member,'budget') && budgetFields.some(field=>Object.hasOwn(changes,field))) ||
      (!canViewFeature(member,'vendors') && Object.hasOwn(changes,'vendor_id')) ||
      (!canViewFeature(member,'seating') && (Object.hasOwn(changes,'tables') || Object.hasOwn(changes,'mode')))) return denied();
  const old = data.inventory.find(r=>r.id===id);
  if (old && old.kind!==kind || [...archive.values()].some(r=>r.id===id)) return reject(conflict);
  const version = (expected??0)+1;
  const row = {...old,...structuredClone(changes),id,kind,version};
  delete row.table_count;
  if (old && isDeepStrictEqual(row,old)) return success();
  if ((old?.version??null)!==expected) return reject(conflict);
  if (old?.completed && !isDeepStrictEqual(row.components,old.components)) {
    return reject('Undo completed assemblies before changing components.');
  }
  if (old && old.unit!==row.unit && data.inventory.some(r=>r.item_id===id || r.target_id===id || r.components?.some(c=>c.id===id))) {
    return reject('This unit is in use. Create a separate item.');
  }
  const inventory = old ? data.inventory.map(r=>r===old ? row : r) : [...data.inventory,row];
  validateChange(data,inventory,row,old);
  data.inventory = inventory;
  return success();
}

export function inventoryRequest(data,path,body,grants) {
  const deleting = path==='rpc/delete_record' && body.t===inventoryKind;
  if (!data.inventory || !(deleting || path==='rpc/save_inventory' || path==='rpc/manage_archive')) return;
  if (!deleting && body.w!==data.wedding.id) return denied();
  const member = access(grants);
  if (!archives.has(data)) archives.set(data,new Map());
  const archive = archives.get(data);
  try {
    if (path==='rpc/save_inventory') return save(data,archive,body,member);
    if (deleting) {
      if (!canDeleteFeature(member,'inventory')) return denied();
      const row = data.inventory.find(r=>r.id===body.r);
      if (!row && [...archive.values()].some(r=>r.id===body.r && r.version===body.v)) return success();
      if (!row || row.version!==body.v) return reject(conflict);
      if (row.kind==='arrangement' && row.completed) return reject('Undo completed assemblies before archiving.');
      const inventory = data.inventory.filter(r=>r!==row);
      validateChange(data,inventory);
      const token = crypto.randomUUID();
      archive.set(token,row);
      data.archive_entries.push({token,kind:inventoryKind,label:row.name,archived_at:new Date().toISOString(),
        archived_by:data.members[grants?1:0].user_id,can_restore:true,can_purge:true});
      data.inventory = inventory;
      return success();
    }
    const {entry_token:token,action,confirmed} = body;
    const row = archive.get(token);
    if (!row) return reject('Refresh the Archive and try again.');
    const allowed = action==='restore' ? canEditFeature : canDeleteFeature;
    if (!allowed(member,'archive') || !allowed(member,'inventory')) return denied();
    const impact = {inventory_records:[{id:row.id,label:row.name}]};
    if (action==='preview') return Response.json(impact);
    if (action==='restore') {
      const inventory = [...data.inventory,{...row,version:row.version+1}];
      validateChange(data,inventory,row);
      data.inventory = inventory;
    } else if (action!=='purge' || !isDeepStrictEqual(confirmed,impact)) return reject('Review the archive preview again.');
    if (action==='purge' && [...archive.values()].some(r=>
      [r.target_id,r.container_id,r.item_id].includes(row.id) || r.components?.some(c=>c.id===row.id))) {
      return reject('Remove dependent archived inventory records first.');
    }
    archive.delete(token);
    data.archive_entries = data.archive_entries.filter(entry=>entry.token!==token);
    return success();
  } catch (error) {
    return reject(error.message);
  }
}
