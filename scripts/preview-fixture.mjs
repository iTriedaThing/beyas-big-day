import {checkout,listenPair,liveReload} from './dev-server.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createPreviewServer} from './preview-server.mjs';
import {installMock} from '../tests/fixture.js';
import {menuEstimate} from '../docs/menu.js';
import {starterCriteria} from '../docs/vendor-comparison.js';

import {customize,generation} from './demo.mjs';
import {port} from './environment.mjs';

function demoFetch(second) {
  const original=globalThis.fetch;
  try {
    installMock(menuEstimate,{sharedPreview:true,starterCriteria,
      weddingId:second?'20000000-0000-0000-0000-000000000002':undefined,
      customize:data=>customize(data,second)});
    return globalThis.fetch;
  } finally {
    globalThis.fetch=original;
  }
}
const assets=createPreviewServer(async (file,pathname) => {
  if (file.endsWith('index.html')) return (await readFile(file,'utf8'))
    .replace(' https://*.supabase.co wss://*.supabase.co','').replace('<body>','<body><aside>Local demo - Fictional data only</aside>');
  if (pathname==='/config.js') {
    return "export const config={supabaseUrl:'https://fixture.supabase.co',publishableKey:'sb_publishable_fixture'};";
  }
  if (pathname==='/fixture.js') return readFile(new URL('../tests/fixture.js',import.meta.url));
  if (pathname==='/app.js') {
    return `import {installMockSocket} from './fixture.js';
const changes=new EventSource('/__changes');
changes.onmessage=()=>location.reload();
const previewFetch=globalThis.fetch.bind(globalThis);
const fixtureOrigin='https://fixture.supabase.co/';
globalThis.fetch=(url,options)=>previewFetch(String(url).startsWith(fixtureOrigin)
  ? '/fixture-api/'+String(url).slice(fixtureOrigin.length) : url,options);
installMockSocket();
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
  console.log('Development demo only', 'http://127.0.0.1:'+number+'/');
}
