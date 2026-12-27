// Trusted server code only. The public intake Worker never imports this module.
// Authorize the reviewer before calling either operation in a hosted service.
const transitions={
  pending:['approved','declined','waitlisted'],
  waitlisted:['approved','declined','pending'],
  declined:['pending'],
  approved:['pending','invited'],
  invited:[]
};
export async function applications(database){
  const {results}=await database.prepare(`SELECT id,email,ritual,detail,requested_at,review_status,
    reviewed_at,revision,acknowledged,notified,attempts FROM interest
    ORDER BY requested_at DESC,id`).all();
  return results.map(row=>({...row,actions:transitions[row.review_status]}));
}
export async function decide(database,{id,revision,from,to}){
  if(typeof id!=='string'||!id||typeof from!=='string'||!Number.isSafeInteger(revision)||revision<0||
     !Object.hasOwn(transitions,from)||!transitions[from].includes(to))return 400;
  const result=await database.prepare(`UPDATE interest SET review_status=?,
    reviewed_at=CURRENT_TIMESTAMP, revision=revision+1
    WHERE id=? AND review_status=? AND revision=?`).bind(to,id,from,revision).run();
  return result.meta.changes===1 ? 200 : 409;
}
