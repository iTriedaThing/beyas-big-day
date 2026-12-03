import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createPreviewServer} from './preview-server.mjs';
import {installMock} from '../tests/fixture.js';
import {menuEstimate} from '../docs/menu.js';
import {starterCriteria} from '../docs/vendor-comparison.js';

installMock(menuEstimate,{sharedPreview:true,starterCriteria});
const assets=createPreviewServer(async (file,pathname) => {
  if (pathname==='/config.js') {
    return "export const config={supabaseUrl:'https://fixture.supabase.co',publishableKey:'sb_publishable_fixture'};";
  }
  if (pathname==='/fixture.js') return readFile(new URL('../tests/fixture.js',import.meta.url));
  if (pathname==='/app.js') {
    return `import {installMockSocket} from './fixture.js';
const previewFetch=globalThis.fetch.bind(globalThis);
const fixtureOrigin='https://fixture.supabase.co/';
globalThis.fetch=(url,options)=>previewFetch(String(url).startsWith(fixtureOrigin)
  ? '/fixture-api/'+String(url).slice(fixtureOrigin.length) : url,options);
installMockSocket();
`+await readFile(file,'utf8');
  }
  return readFile(file);
});

createServer(async (request,response) => {
  const prefix='/fixture-api/';
  if (!request.url.startsWith(prefix)) return assets.emit('request',request,response);
  try {
    const chunks=[];
    for await (const chunk of request) chunks.push(chunk);
    const body=Buffer.concat(chunks);
    const result=await fetch('https://fixture.supabase.co/'+request.url.slice(prefix.length),{
      method:request.method,headers:{Authorization:request.headers.authorization},
      body:request.headers['content-type']?.startsWith('application/json') ? body.toString() : body.length ? body : undefined
    });
    response.writeHead(result.status,Object.fromEntries(result.headers)).end(Buffer.from(await result.arrayBuffer()));
  } catch {
    response.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({message:'Invalid fixture request'}));
  }
}).listen(4174, '127.0.0.1', () => {
  console.log('Mock-data UI preview only: http://127.0.0.1:4174');
});
