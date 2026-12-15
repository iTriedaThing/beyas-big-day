import {readFileSync} from 'node:fs';
import {renderSpendingBreakdown} from '../docs/planner-views.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyColors,colorChanges,colorFields,palettes,themeTokens} from '../docs/colors.js';
import {renderAisle} from '../docs/aisle.js';

const pair=(primary_color,accent_color)=>({primary_color,accent_color});
const original=pair('#472f5b','#314641');
const defaults=pair('#345471','#974e38');

test('Aisle offers colors with the wedding details only on a migrated snapshot',()=>{
  const aisle=wedding=>renderAisle({wedding:{aisle_step:'settings',...wedding}});
  assert.doesNotMatch(aisle({}),/wedding colors/);
  assert.match(aisle(defaults),/wedding colors/);
  assert.equal(colorFields({},true),'');
  assert.deepEqual(colorChanges({},defaults),{});
  const guided=colorFields(defaults,true);
  assert.match(guided,/class="wedding-colors" open/);
  assert.match(guided,/Skip for now/);
  assert.equal(guided.match(/data-palette=/g).length,8);
  assert.equal(guided.match(/type="color"/g).length,2);
  assert.doesNotMatch(colorFields(original,false),/Skip for now/);
});

test('both fields require six hex digits, with safe handling of malformed snapshots',()=>{
  assert.deepEqual(colorChanges(original,pair('#AbC123','#FFFFFF')),pair('#abc123','#ffffff'));
  for (const value of [null,undefined,[],['#ffffff'],'fff','#abc',' #abcdef','#FFFFFF00','#fff" autofocus','#000000;']) {
    for (const invalid of [pair(value,'#abcdef'),pair('#abcdef',value)]) {
      assert.throws(()=>colorChanges(original,invalid),/hexadecimal/);
      assert.equal(colorFields(invalid), '');
      assert.equal(themeTokens(invalid),null);
    }
  }
});

test('previews stay local and missing, original and signed-out snapshots restore the stylesheet',()=>{
  function target(){
    const values=new Map();
    return {values,style:{setProperty:(k,v)=>values.set(k,v),removeProperty:k=>values.delete(k)}};
  }
  const planner=target(),preview=target();
  for (const reset of [original,{},null]) {
    applyColors(defaults,planner);
    applyColors(pair('#000000','#ffffff'),preview);
    assert.equal(planner.values.get('--primary-swatch'),'#345471');
    assert.equal(preview.values.get('--primary-swatch'),'#000000');
    assert.equal(planner.values.has('--red'),false);
    applyColors(reset,planner);
    assert.equal(planner.values.size,0);
  }
});

function luminance(color) {
  const channels=color.startsWith('#')?color.slice(1).match(/../g).map(h=>parseInt(h,16)):color.match(/\d+/g).map(Number);
  return channels.reduce((total,c,i)=>{
    const s=c/255;
    return total+[.2126,.7152,.0722][i]*(s<=.04045?s/12.92:((s+.055)/1.055)**2.4);
  },0);
}

test('generated text, focus and button shades meet 4.5:1 on light surfaces even for identical extremes',()=>{
  const colors=['#000000','#010101','#ffffff','#fffffe','#ffff00','#00ffff','#ff00ff','#00ff00','#ff0000','#0000ff','#777777'];
  for (const [primary,accent] of [...palettes.map(([,a,b])=>[a,b]),...colors.flatMap(a=>colors.map(b=>[a,b]))]) {
    const t=themeTokens(pair(primary,accent));
    if (!t) { assert.deepEqual(pair(primary,accent),original);continue; }
    assert.equal(t['primary-swatch'],primary);
    assert.equal(t['accent-swatch'],accent);
    for (const dark of [t.purple,t.green,t.plum,t.sage,t.ink,t['button-hover']]) {
      for (const light of ['#ffffff','#f7f5f2',t.lavender,t['sage-light'],t['primary-soft']]) {
        assert.ok((luminance(light)+.05)/(luminance(dark)+.05)>=4.5, dark+' on '+light);
      }
    }
  }
});

test('chair numbers stay legible on the highlighted seat in SVG and button views',()=>{
  const css=readFileSync(new URL('../docs/seating.css',import.meta.url),'utf8');
  const tokens=readFileSync(new URL('../docs/tokens.css',import.meta.url),'utf8');
  const legacy=Object.fromEntries([...tokens.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map(([,key,value])=>[key,value]));
  assert.match(css,/a\.reception-chair:hover text,\s*\.choosing-chair a\.reception-chair\.drop-target text\s*\{\s*fill: var\(--ink\)/);
  assert.match(css,/button\.reception-chair:hover,\s*\.choosing-chair button\.reception-chair\.drop-target\s*\{\s*color: var\(--ink\); background: var\(--accent-mid\)/);
  for (const [,primary,accent] of [...palettes,['Black','#000000','#000000'],['White','#ffffff','#ffffff']]) {
    const t=themeTokens(pair(primary,accent)) ?? legacy;
    assert.ok((luminance(t['accent-mid'])+.05)/(luminance(t.ink)+.05)>=4.5,accent);
  }
});

function spending(amounts) {
  return renderSpendingBreakdown({
    paid:amounts.reduce((sum,n)=>sum+n,0),
    categories:amounts.map((paid,i)=>({name:'Item '+i,paid}))
  },String);
}

test('identical chart colors have gaps between adjacent slices and across the top seam',()=>{
  const t=themeTokens(pair('#000000','#000000'));
  const html=spending([500,0,499,1]);
  const slices=[...html.matchAll(/pathLength="100"[^>]*stroke="var\(--([\w-]+)\)"[^>]*stroke-dasharray="([^ ]+) 100" transform="rotate\(([^ ]+)/g)]
    .map(([,key,length,angle])=>({color:t[key],start:(Number(angle)+90)/3.6,length:Number(length)}));
  assert.equal(slices.length,3);
  assert.equal(slices[0].color,'rgb(0,0,0)');
  assert.equal(slices[0].color,slices[1].color);
  let end=0;
  for (const slice of slices) {
    assert.ok(slice.start>end);
    assert.ok(slice.length>0,'small positive slices survive');
    end=slice.start+slice.length;
  }
  assert.ok(end<100);
  assert.match(html,/Clockwise from the top.*Item 0: 500 \(50\.0%\).*Item 2: 499 \(49\.9%\).*Item 3: 1 \(0\.1%\)/);
  assert.doesNotMatch(html,/Item 1:/);
});

test('one paid category has a full ring and credits or zero totals keep the table fallback',()=>{
  assert.match(spending([0,50,0]),/stroke-dasharray="100 100" transform="rotate\(-90/);
  for (const amounts of [[0,0],[100,-20]]) assert.doesNotMatch(spending(amounts),/<svg/);
});
