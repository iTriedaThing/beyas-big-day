import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {legacy,target} from '../scripts/environment.mjs';
import {takeAuthRedirect} from '../docs/api.js';
import {invitationId} from '../docs/enrollment.js';

const script=readFileSync('transition/move.js','utf8');
const site=target('production').site;
const id='160da7f3-cdc5-4869-9401-4bf647eb85a7';
function follow(suffix){
  const calls=[];
  const location={href:legacy+suffix,replace:url=>calls.push(url)};
  const history={replaceState:(_,__,path)=>calls.push(path)};
  runInNewContext(script,{URL,URLSearchParams,location,history});
  assert.equal(calls.length,2);
  assert.equal(calls[0],new URL(location.href).pathname);
  return calls[1];
}

test('legacy bookmarks and invitations have one destination and no open redirect',()=>{
  assert.equal(follow(''),site);
  assert.equal(follow('index.html?next=https://evil.invalid/#expenses'),site);
  assert.equal(follow('?invitation=bad&access_token=ignored#//evil.invalid'),site);
  assert.equal(follow('?invitation='+id+'&return_to=https://evil.invalid/'),site+'?invitation='+id);
  const html=readFileSync('transition/index.html','utf8');
  assert(html.includes('src="./move-v2.js"'));
  assert(html.includes('href="'+site+'"'));
  assert.match(html,/no-referrer/);
  assert.match(html,/default-src 'none'/);
});

test('legacy email callbacks reach the actual consumer as fragments and are cleared',()=>{
  for(const type of ['signup','recovery','invite','magiclink']){
    const href=follow('?invitation='+id+'#type='+type+'&access_token=a%2Bb&refresh_token=c%3Dd&expires_in=3600&next=evil');
    assert.equal(href.split('#')[0],site+'?invitation='+id);
    assert.equal(invitationId(href),id);
    let cleaned;
    const auth=takeAuthRedirect({href},{replaceState:(_,__,path)=>{cleaned=path;}});
    assert.deepEqual(Object.fromEntries(auth),{access_token:'a+b',refresh_token:'c=d',expires_in:'3600',type});
    assert.equal(cleaned,'/?invitation='+id);
  }
  for(const suffix of ['?code=private','?error=failed','#error_code=expired&access_token=private']){
    assert.equal(follow(suffix),site+'#error=unsupported_or_expired_link');
  }
});
