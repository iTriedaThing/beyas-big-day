import {once} from 'node:events';
import {watch} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const checkout = createHash('sha256').update(fileURLToPath(new URL('../',import.meta.url))).digest('hex').slice(0,16);
export const preferredPort = 12000 + 2 * (parseInt(checkout.slice(0,8),16) % 15000);

export async function listenPair(servers, first, automatic) {
  for(let attempt=0; attempt < (automatic ? 64 : 1); attempt++){
    const base=first+attempt*2;
    try {
      for(const [index,server] of servers.entries()){
        server.listen(base+index,'127.0.0.1');
        await once(server,'listening');
      }
      return base;
    } catch(error) {
      for(const server of servers) if(server.listening) server.close();
      if(!automatic || !['EADDRINUSE','EACCES'].includes(error.code)) throw error;
    }
  }
  throw new Error('No free development port pair found. Set PORT in .env.');
}

export function liveReload(directory) {
  const clients=new Set();
  let timer;
  const watcher=watch(directory,(_event,file)=>{
    if(file && !/\.(html|js|css|svg|png|webmanifest|csv)$/i.test(file)) return;
    clearTimeout(timer);
    timer=setTimeout(()=>{
      for(const client of clients) client.write('data: reload\n\n');
    },150);
  });
  return {
    subscribe(response){
      response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      response.write(': ready\n\n');
      clients.add(response);
      response.on('close',()=>clients.delete(response));
    },
    close(){
      watcher.close();
      clearTimeout(timer);
      for(const client of clients) client.end();
    }
  };
}
