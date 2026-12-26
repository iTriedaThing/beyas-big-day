// Package a single Worker module for Cloudflare's dashboard. No Workers Static
// Assets router, preview fixtures, intake code, scheduled sender or credentials.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n');

export function operatorBuild(email,origin){
  if(!/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]+$/.test(email||'') ||
     !/^https:\/\/ourbigday-beta-review\.[a-z0-9-]+\.workers\.dev$/.test(origin||''))throw Error('Specify one operator and the exact review origin');
  const page=read('review.html')
    .replace('<span>Operator preview</span>','<a href="/cdn-cgi/access/logout">Sign out</a>')
    .replace(/<p class="intro">.*?<\/p>/,'<p class="intro">Private operator dashboard · Decisions update the review list only. Send invitations separately in the planner.</p>');
  if(!page.includes('Sign out')||page.includes('Fictional'))throw Error('Review hosted copy');
  const assets={
    '/':['text/html',page],
    '/review.css':['text/css',read('review.css')],
    '/review.js':['text/javascript',read('review.js')],
    '/brand.svg':['image/svg+xml',read('../marketing/images/brand.svg')]
  };
  const code=(read('review.mjs')+'\n'+read('operator.mjs').replace("import {applications,decide} from './review.mjs';",''))
    .replace(/^export /gm,'');
  if(/^import /m.test(code))throw Error('Check Worker imports');
  return '// Our Big Day | Private operator dashboard\n'+code+'\nconst config = '+JSON.stringify({assets,email,origin},null,2)+';\nexport default operator(config);\n';
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  mkdirSync('.local',{recursive:true});
  writeFileSync('.local/operator-worker.txt',operatorBuild(process.env.REVIEW_EMAIL,process.env.REVIEW_ORIGIN));
}
