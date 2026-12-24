import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {legacy,target} from './environment.mjs';

// Compare public assets with reviewed source. Never execute downloaded JavaScript
// or use a real invitation, access token or recovery link for this check.
const invitation='?invitation=00000000-0000-4000-8000-000000000001';
const app=target('production').site;
async function get(url,type) {
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,200,'HTTP '+response.status+' at '+url);
  assert.match(response.headers.get('content-type') ?? '',type,'Unexpected content type at '+url);
  return response.text();
}

for (const [path,file,type] of [
  ['', 'transition/index.html', /^text\/html\b/i],
  ['index.html', 'transition/index.html', /^text\/html\b/i],
  [invitation, 'transition/index.html', /^text\/html\b/i],
  ['move-v2.js', 'transition/move.js', /^(text|application)\/javascript\b/i],
  ['brand.svg', 'docs/brand.svg', /^image\/svg\+xml\b/i]
]) {
  const served=await get(legacy+path,type);
  const expected=readFileSync(file,'utf8');
  assert(served.replaceAll('\r\n','\n')===expected.replaceAll('\r\n','\n'),
    legacy+path+' does not match '+file);
  console.log('Verified',legacy+path);
}
const html=await get(app,/^text\/html\b/i);
assert(html.includes('src="./app.js"'),'Planner entry script missing');
assert(await get(app+invitation,/^text\/html\b/i)===html,'Planner invitation route changed');
console.log('Verified planner entry and invitation route',app);
