// Fictional data only. No hosted D1 access, Resend, planner credentials or public routes.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {localDatabase,preview} from './local.mjs';
import {applications,decide} from './review.mjs';

export function reviewPreview(shared){
  const {db,INTEREST}=shared||localDatabase();
  const seed=db.prepare(`INSERT INTO interest(id,email,ritual,detail,consent_version,
    requested_at,review_status,acknowledged,notified) VALUES(?,?,?,?,'v2',datetime('now',?),?,?,1)`);
  const examples=[
    ['jules','The long way home so we can finish our podcast.','Tiny crossword puzzles at each place setting.','pending'],
    ['sam','Every Sunday we make pancakes shaped like our dog.','','pending'],
    ['kai','','A table of secondhand books with notes tucked inside.','pending'],
    ['rory','We send each other pictures of the moon.','A midnight breakfast bar.','waitlisted'],
    ['alex','We try a new recipe on Friday evenings.','Our favourite dumplings!','approved'],
    ['morgan','Reading side by side at the park.','','invited']
  ];
  examples.forEach(([user,ritual,detail,status],i)=>seed.run(crypto.randomUUID(),user+'@example.invalid',
    ritual,detail,'-'+(i*18+1)+' hours',status,i===1?0:1));
  const assets=new Map([['/',['review.html','text/html']],['/review.css',['review.css','text/css']],
    ['/review.js',['review.js','text/javascript']],['/brand.svg',['../marketing/images/brand.svg','image/svg+xml']]]);
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    const end=(code,body='')=>res.writeHead(code,{'Content-Type':'application/json'}).end(body);
    if(req.headers.host!==host || (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site'])))return end(403);
    try{
      if(req.method==='GET' && assets.has(req.url)){
        const [path,mime]=assets.get(req.url);
        const asset=readFileSync(new URL(path,import.meta.url));
        return res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'}).end(asset);
      }
      if(req.url!=='/reviews')return end(404);
      if(req.method==='GET')return end(200,JSON.stringify(await applications(INTEREST)));
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return end(403);
      if(!(Number(req.headers['content-length'])<=512)||req.headers['transfer-encoding'])return end(413);
      let body='';
      for await(const part of req)body+=part;
      return end(await decide(INTEREST,JSON.parse(body)));
    }catch{return end(400);}
  });
  if(!shared)server.on('close',()=>db.close());
  return server;
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const shared=localDatabase();
  const form=preview(shared);
  const server=reviewPreview(shared);
  form.listen(0,'127.0.0.1',()=>console.log('Fictional application http://127.0.0.1:'+form.address().port+'/#beta'));
  server.listen(0,'127.0.0.1',()=>console.log('Fictional operator preview http://127.0.0.1:'+server.address().port+'/'));
}
