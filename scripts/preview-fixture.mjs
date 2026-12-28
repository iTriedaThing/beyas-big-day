import {checkout,listenPair,liveReload} from './dev-server.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createPreviewServer} from './preview-server.mjs';
import {installMock} from '../tests/fixture.js';
import {menuEstimate} from '../docs/menu.js';
import {starterCriteria} from '../docs/vendor-comparison.js';

import {seedInventory} from './inventory-demo.mjs';
import {customize,generation} from './demo.mjs';
import * as demoAccess from './demo-access.mjs';
import {port} from './environment.mjs';

function demoFetch(second) {
  const original=globalThis.fetch;
  try {
    installMock(menuEstimate,{demoAccess,starterCriteria,
      weddingId:second?'20000000-0000-0000-0000-000000000002':undefined,
      customize:data=>{ customize(data,second); seedInventory(data,second); }});
    return globalThis.fetch;
  } finally {
    globalThis.fetch=original;
  }
}
const assets=createPreviewServer(async (file,pathname) => {
  if (pathname==='/demo-login.js' || pathname==='/demo-login.css') return readFile(new URL('.'+pathname,import.meta.url));
  if (file.endsWith('index.html')) return (await readFile(file,'utf8'))
    .replace('</head>','<link rel="stylesheet" href="./demo-login.css"></head>')
    .replace(' https://*.supabase.co wss://*.supabase.co','').replace('<body>',`<body><aside id="demo-bar">Local demo - Fictional data only
      <strong id="demo-name"></strong><a id="demo-switch">Switch demo wedding</a></aside>`);
  if (pathname==='/config.js') {
    return "export const config={supabaseUrl:'https://fixture.supabase.co',publishableKey:'sb_publishable_fixture'};";
  }
  if (pathname==='/fixture.js') return readFile(new URL('../tests/fixture.js',import.meta.url));
  if (pathname==='/app.js') {
    return `import {installShortcuts} from './demo-login.js';
import {installMockSocket} from './fixture.js';
const secondDemo=Number(location.port)===${base+1};
document.querySelector('#demo-name').textContent=secondDemo?'Noor & Robin':'Iris & Rowan';
document.querySelector('#demo-switch').href='http://127.0.0.1:'+(secondDemo?${base}:${base+1})+'/';
const changes=new EventSource('/__changes');
changes.onmessage=()=>location.reload();
const previewFetch=globalThis.fetch.bind(globalThis);
const fixtureOrigin='https://fixture.supabase.co/';
let demoGrants;
globalThis.fetch=(url,options)=>{
  if(!String(url).startsWith(fixtureOrigin)) return previewFetch(url,options);
  const path=String(url).slice(fixtureOrigin.length);
  if(demoGrants && path==='auth/v1/token?grant_type=password'){
    options={...options,body:JSON.stringify({...JSON.parse(options.body),demoGrants})};
  }
  return previewFetch('/fixture-api/'+path,options);
};
installMockSocket();
installShortcuts(async grants=>{
  demoGrants=grants;
  try { await api.signIn(grants?'partner@example.invalid':'preview@example.invalid','demo'); }
  finally { demoGrants=null; }
  await start();
});
`+await readFile(file,'utf8');
  }
  return readFile(file);
});

const reload=liveReload(new URL('../docs/',import.meta.url));
const servers=[false,true].map(second=>{
  let current, mock;
  return createServer(async (request,response) => {
    if(request.url==='/__changes') return reload.subscribe(response);
    if(request.url==='/__checkout') return response.end(checkout);
    const prefix='/fixture-api/';
    if (!request.url.startsWith(prefix)) return assets.emit('request',request,response);
    try {
      const chunks=[];
      for await (const chunk of request) chunks.push(chunk);
      const body=Buffer.concat(chunks);
      const next=generation();
      if (current!==next) {
        mock=demoFetch(second);
        current=next;
      }
      const result=await mock('https://fixture.supabase.co/'+request.url.slice(prefix.length),{
        method:request.method,headers:{Authorization:request.headers.authorization},
        body:request.headers['content-type']?.startsWith('application/json') ? body.toString() : body.length ? body : undefined
      });
      response.writeHead(result.status,Object.fromEntries(result.headers)).end(Buffer.from(await result.arrayBuffer()));
    } catch {
      response.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({message:'Invalid fixture request'}));
    }
  });
});

const base=await listenPair(servers,port,process.env.PORT===undefined);
mkdirSync('.local',{recursive:true});
writeFileSync('.local/dev-port',String(base));
for(const number of [base,base+1]){
  console.log(number===base?'Iris & Rowan':'Noor & Robin', 'http://127.0.0.1:'+number+'/');
}

console.log('Local demo only. Choose a role or use preview@example.invalid or partner@example.invalid with any dummy password.');
console.log('Press Ctrl+C to stop both sites.');
export const firstSite='http://127.0.0.1:'+base+'/';
