// Produce a single module for pasting into the Cloudflare dashboard, never marketing/.
// No operator endpoints, scheduled functions, external mail or secrets.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function closedBuild(){
  const intake=readFileSync(new URL('intake.mjs',import.meta.url),'utf8')
    .replace('export async function intake','async function intake');
  if(!intake.includes('async function intake(')||/^import |^export /m.test(intake))throw Error('Review intake exports');
  return `// Our Big Day | Closed beta intake
${intake.trimEnd()}

// Locked until a separate opening release. No scheduler or email credentials.
export default {
  fetch(request, env) {
    return intake(request, {INTEREST: env.INTEREST, OPEN: 'no'});
  }
};
`;
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  mkdirSync('.local',{recursive:true});
  writeFileSync('.local/closed-worker.txt',closedBuild());
}
