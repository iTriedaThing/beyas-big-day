import {escapeHTML as esc,input} from './ui.js';

function checkbox(prefix,id,label) {
  return `<label class="criterion-choice"><input type="checkbox" name="${prefix}${esc(id)}"> <span>${esc(label)}</span></label>`;
}

export function criterionCatalogForm({data,openForm,operation,listId}) {
  const board = data.comparison_lists.find(item => item.id===listId);
  const existing = new Set(data.comparison_criteria.filter(row => row.list_id===listId).map(row => row.catalog_id));
  const catalog = data.criterion_catalog.filter(item => !board || !existing.has(item.id));
  const groups = new Map();
  for (const item of catalog) {
    const name = item.section || 'Other criteria';
    if (!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(item);
  }
  const booked = new Set(data.expenses.map(expense => expense.booked_quote_id).filter(Boolean));
  const quotes = data.vendors.flatMap(vendor => data.quotes
    .filter(quote => quote.vendor_id===vendor.id && !booked.has(quote.id))
    .map(quote => [quote.id,vendor.name+' · '+quote.package_name]));
  if (!board && !quotes.length) throw new Error('Add an editable package before applying criteria.');
  const packages = board ? '' : `<fieldset class="criterion-picker"><legend>Packages</legend>
    ${quotes.map(([id,label]) => checkbox('package-',id,label)).join('')}</fieldset>`;
  const choices = [...groups].map(([name,items]) => `<fieldset class="criterion-picker">
    <legend>${esc(name)}</legend>${items.map(item => checkbox('criterion-',item.id,item.label)).join('')}</fieldset>`).join('');
  openForm(board ? 'Add criteria to '+board.name : 'Apply criteria to packages',
    packages+
    '<fieldset class="criterion-picker"><legend>New reusable criterion</legend>'+
    input('custom_label','Criterion name (optional)','','text','maxlength="160"')+
    input('custom_section','Group (optional)','','text','maxlength="80"')+'</fieldset>'+
    `<div class="package-groups">${choices}</div>`,form => {
      const ids = prefix => Object.keys(form).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
      const criterion_ids = ids('criterion-'), custom_label = form.custom_label.trim();
      const package_ids = ids('package-');
      if (!board && !package_ids.length) throw new Error('Select at least one package.');
      if (!criterion_ids.length && !custom_label) throw new Error('Select or name at least one criterion.');
      return operation('rpc/apply_vendor_criteria',{
        w:data.wedding.id,
        request:{...(board ? {list_id:listId} : {package_ids}),criterion_ids,custom_label,custom_section:form.custom_section.trim()}
      });
    },board ? 'Add criteria' : 'Apply criteria');
}
