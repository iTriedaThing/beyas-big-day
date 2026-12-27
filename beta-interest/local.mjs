// Node-only preview. Never bind this adapter to a public interface or deployed Worker.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {intake} from './intake.mjs';

const read = path => readFileSync(new URL(path,import.meta.url));
export function localDatabase(path=':memory:') {
  const db = new DatabaseSync(path);
  db.exec(read('schema.sql').toString());
  const INTEREST = {prepare(sql) {
    const query = db.prepare(sql);
    const run = (...args)=>({meta:query.run(...args),success:true});
    return {all:()=>({results:query.all()}),run,bind:(...args)=>({run:()=>run(...args)})};
  }};
  return {db,INTEREST};
}

const types = {html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',
  png:'image/png',webp:'image/webp',jpg:'image/jpeg'};
export function preview(storage=localDatabase()) {
  const {db,INTEREST} = storage;
  const env = {OPEN:'yes',INTEREST,THROTTLE:{limit:()=>({success:true})}};
  const page = read('../marketing/index.html').toString()
    .replace('content="no-referrer"','content="same-origin"')
    .replace('</head>','<link rel="stylesheet" href="form.css"><script defer src="form.js"></script></head>')
    .replace('The beta is still invite-only, and public requests aren’t open yet.',
      'Curious about joining? <a href="#beta">Tell us a little about you two.</a> We read each request and invite a few couples at a time.')
    .replace(/<p>Our Big Day is currently invitation only[\s\S]*?Sign in to your planner<\/a>/,
      ()=>'<p><strong>Local preview · Use fictional details. No email is sent.</strong></p>'+read('form.html'))
    .replaceAll('https://app.ourbigdayplanner.com/','#beta');
  if (!page.includes('action="/beta-interest"') || page.includes('public requests aren’t open')) {
    throw Error('Review preview placement against the current landing page');
  }
  const csp = read('../marketing/_headers').toString().match(/Content-Security-Policy: (.+)/)[1]
    .trim().replace("form-action 'none'","form-action 'self'");
  const server = createServer(async(req,res)=>{
    try {
      const host = '127.0.0.1:'+server.address().port;
      if(req.headers.host!==host) return res.writeHead(403).end();
      res.setHeader('Cache-Control','no-store');
      if(req.method==='POST' && req.url==='/beta-interest') {
        if(req.headers.origin!=='http://'+host) return res.writeHead(403).end();
        const size=Number(req.headers['content-length']);
        if(!size || size>8192 || req.headers['transfer-encoding']) return res.writeHead(400).end();
        const chunks=[];
        for await(const chunk of req) chunks.push(chunk);
        // Translate the verified loopback origin into a synthetic Request. Never fetch this URL.
        const origin='https://www.ourbigdayplanner.com';
        const result=await intake(new Request(origin+'/beta-interest',{method:'POST',body:Buffer.concat(chunks),
          headers:{Origin:origin,'CF-Connecting-IP':'192.0.2.1',Accept:req.headers.accept || '',
            'Content-Type':req.headers['content-type'] || '', 'Content-Length':String(size)}}),env);
        return res.writeHead(result.status,Object.fromEntries(result.headers)).end(await result.text());
      }
      const file=req.url==='/' ? 'index.html' : req.url.slice(1);
      const mime=types[file.split('.').pop()];
      if(req.method!=='GET'||!mime||!/^(images\/)?[\w-]+\.\w+$/.test(file)) return res.writeHead(404).end();
      const body=file==='index.html' ? page : read((['form.css','form.js'].includes(file)?'':'../marketing/')+file);
      res.writeHead(200,{'Content-Type':mime,'Content-Security-Policy':csp,'Referrer-Policy':'same-origin'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  server.on('close',()=>db.close());
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const server=preview();
  server.listen(0,'127.0.0.1',()=>console.log('Fictional preview http://127.0.0.1:'+server.address().port+'/#beta'));
}
