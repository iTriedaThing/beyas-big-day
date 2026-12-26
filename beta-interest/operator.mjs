import {applications,decide} from './review.mjs';

const headers={
  'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Robots-Tag':'noindex, nofollow',
  'X-Frame-Options':'DENY',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};

function reply(status,body=null,type='text/plain'){
  return new Response(body,{status,headers:{...headers,'Content-Type':type+'; charset=utf-8'}});
}

// Only Cloudflare's authenticated execution context can establish an identity.
// Neither a client-supplied header nor the presence of an Access cookie suffices.
export function operator({email,origin,assets}){
  return {async fetch(request,env,ctx){
    const url=new URL(request.url);
    if(!email || url.origin!==origin || url.search || !ctx?.access)return reply(403);
    try{
      const user=await ctx.access.getIdentity();
      if(typeof user?.email!=='string' || user.email.toLowerCase()!==email)return reply(403);
    }catch{return reply(403);}
    const path=url.pathname;
    if(request.method==='GET' && Object.hasOwn(assets,path)){
      const [mime,text]=assets[path];
      return reply(200,text,mime);
    }
    if(path!=='/reviews')return reply(404);
    const h=request.headers;
    if(h.get('X-Review-Request')!=='1' ||
      (h.has('Sec-Fetch-Site') && h.get('Sec-Fetch-Site')!=='same-origin') ||
      (h.has('Origin') && h.get('Origin')!==origin))return reply(403);
    if(request.method==='GET'){
      try{return reply(200,JSON.stringify(await applications(env.INTEREST)),'application/json');}
      catch{return reply(503);}
    }
    if(request.method!=='POST')return reply(405);
    if(h.get('Origin')!==origin || h.get('Content-Type')!=='application/json')return reply(403);
    const length=Number(h.get('Content-Length'));
    if(!Number.isInteger(length)||length<1||length>512||h.has('Transfer-Encoding'))return reply(413);
    let body;
    try{
      const bytes=await request.arrayBuffer();
      if(bytes.byteLength!==length)return reply(400);
      body=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(bytes));
      if(!body || Object.keys(body).sort().join(',')!=='from,id,revision,to')return reply(400);
    }catch{return reply(400);}
    try{return reply(await decide(env.INTEREST,body));}
    catch{return reply(503);}
  }};
}
