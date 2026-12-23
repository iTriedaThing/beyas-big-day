import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';

const types = {
  html:'text/html', css:'text/css', js:'text/javascript', svg:'image/svg+xml',
  webp:'image/webp', png:'image/png', jpg:'image/jpeg', txt:'text/plain', xml:'application/xml'
};

// Mirror the static site's exact paths and trailing wildcard rules on loopback.
const rules = (await readFile(new URL('../marketing/_headers',import.meta.url),'utf8'))
  .trim().split(/\r?\n(?=\/)/).map(block => {
    const [pattern,...lines] = block.split(/\r?\n/);
    const headers = lines.map(line => {
      const colon = line.indexOf(':');
      return [line.slice(0,colon).trim(),line.slice(colon+1).trim()];
    });
    return {pattern,headers};
  });

const server = createServer(async (req,res) => {
  const path = req.url.split('?')[0];
  const file = path === '/' ? '/index.html' : path;
  const type = types[file.split('.').pop()];
  try {
    if (!type || !/^\/(images\/)?[\w-]+\.\w+$/.test(file)) throw Error();
    const body = await readFile(new URL('../marketing'+file,import.meta.url));
    for (const {pattern,headers} of rules) {
      if (pattern.endsWith('*') ? path.startsWith(pattern.slice(0,-1)) : path === pattern) {
        for (const [key,value] of headers) res.setHeader(key,value);
      }
    }
    res.writeHead(200,{'Content-Type':type});
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});
server.listen(Number(process.argv[2] || 4176),'127.0.0.1',()=>{
  console.log('Our Big Day preview at http://127.0.0.1:'+server.address().port+'/');
});
