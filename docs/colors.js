// The first pair is the new-wedding default. The second uses the original CSS tokens.
const defaults=['Blue & Clay', '#345471', '#974e38'];
const original=['Enchanted Forest', '#472f5b', '#314641'];
export const palettes = [
  defaults, original,
  ['Garden Romance', '#e6a6a4', '#829c80'],
  ['Coastal Elegance', '#193655', '#85afca'],
  ['Autumn Harvest', '#bc5d40', '#777841'],
  ['Timeless Elegance', '#36353b', '#dec29a'],
  ['Lavender Fields', '#ac92ce', '#719284'],
  ['Winter Romance', '#832844', '#18574c']
];
const valid = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
export const colorsReady = w => valid(w?.primary_color) && valid(w?.accent_color);
const mix = (rgb,end,fraction) => rgb.map(c=>Math.round(c+(end-c)*fraction));
const css = rgb => 'rgb('+rgb.join(',')+')';

function luminance(rgb) {
  return rgb.reduce((sum,c,i)=>{
    const s=c/255;
    return sum+[.2126,.7152,.0722][i]*(s<=.04045?s/12.92:((s+.055)/1.055)**2.4);
  },0);
}

// Preserve the exact swatch. Bound text/solid luminance even on tinted panels.
function shades(hex) {
  const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16));
  let dark=rgb;
  while(luminance(dark)>.125) dark=mix(dark,0,.06);
  return {dark:css(dark),ink:css(mix(dark,0,.45)),tint:amount=>css(mix(dark,255,amount))};
}

export function themeTokens(w) {
  if (!colorsReady(w)) return null;
  const primary=w.primary_color.toLowerCase(), accent=w.accent_color.toLowerCase();
  if (primary===original[1] && accent===original[2]) return null;
  const a=shades(primary), b=shades(accent);
  return {
    purple:a.dark, plum:a.ink, lilac:a.tint(.39), lavender:a.tint(.92),
    green:b.dark, sage:b.tint(.04), 'sage-light':b.tint(.92), ink:'#27272a',
    line:a.tint(.80), 'primary-soft':a.tint(.96), 'bar-target':a.tint(.30),
    'accent-mid':b.tint(.66), 'primary-mid':a.tint(.66), botanical:a.dark,
    'palette-stripe':'linear-gradient(to right,'+primary+' 50%,'+accent+' 50%)',
    'primary-swatch':primary, 'accent-swatch':accent, 'button-hover':a.ink
  };
}

const applied = new WeakMap();
export function setPlannerColors(w) {
  applyColors(w,document.body);
  const theme=document.querySelector('meta[name="theme-color"]');
  const color=applied.get(document.body)?.green || original[2];
  if (theme && theme.content!==color) theme.content=color;
}

export function applyColors(w,target) {
  const tokens=themeTokens(w);
  const previous=applied.get(target);
  if (previous && !tokens) {
    for (const name of Object.keys(previous)) target.style.removeProperty('--'+name);
    applied.delete(target);
  }
  if (tokens) {
    for (const [name,value] of Object.entries(tokens)) {
      if (previous?.[name]!==value) target.style.setProperty('--'+name,value);
    }
    applied.set(target,tokens);
  }
}

export function colorChanges(w,f) {
  if (!colorsReady(w)) return {};
  if (!colorsReady(f)) throw new Error('Use six hexadecimal digits after # for both colors.');
  return {primary_color:f.primary_color.toLowerCase(),accent_color:f.accent_color.toLowerCase()};
}

function colorInput(name,label,value) {
  return `<div><label for="hex-${name}">${label}</label>
    <div class="color-input"><input type="color" aria-label="Pick ${label.toLowerCase()}" value="${value}">
    <input id="hex-${name}" name="${name}" value="${value}" required pattern="#[0-9a-fA-F]{6}"
      title="Use # followed by six hexadecimal digits" spellcheck="false" autocomplete="off"></div></div>`;
}

export function colorFields(w,guided) {
  if (!colorsReady(w)) return '';
  return `<details class="wedding-colors" ${guided?'open':''}>
    <summary>Make it yours <small>Wedding colors · optional</small></summary>
    <p>Every wedding has its own personality. Let’s give your planner a little of yours.</p>
    ${guided?'<button type="button" class="text-button" data-skip>Skip for now</button>':''}
    <div class="palettes">${palettes.map(([name],i)=>`
      <button type="button" class="secondary" data-palette="${i}">
        <span class="swatches" aria-hidden="true"></span>${name}</button>`).join('')}
    </div>
    <div class="color-pair">${colorInput('primary_color','Primary color',w.primary_color)}
      ${colorInput('accent_color','Accent color',w.accent_color)}</div>
    <div class="color-preview" aria-label="Planner preview" role="group">
      <span class="eyebrow">Your planner</span><strong></strong>
      <div><span>✓ Guest list</span><span>Add guest</span></div>
    </div>
    <small>Pick a color or enter a hex code like #345471. We shade colors for readability.</small>
    <button type="button" class="text-button" data-reset>Reset to Blue &amp; Clay</button>
  </details>`;
}

export function bindColors(fields,w) {
  if (!colorsReady(w)) return;
  const group=fields.querySelector('.wedding-colors');
  const name=fields.querySelector('#f-name');
  const preview=group.querySelector('.color-preview');
  const buttons=group.querySelectorAll('[data-palette]');
  const inputs=[...group.querySelectorAll('.color-input')].map(pair=>pair.querySelectorAll('input'));
  function refresh() {
    const [primary_color,accent_color]=inputs.map(([,hex])=>hex.value.toLowerCase());
    buttons.forEach((button,i)=>{
      const [,a,b]=palettes[i];
      button.setAttribute('aria-pressed',String(primary_color===a && accent_color===b));
    });
    if (valid(primary_color) && valid(accent_color)) applyColors({primary_color,accent_color},preview);
  }
  function choose(primary,accent) {
    inputs.forEach(([picker,hex],i)=>{picker.value=hex.value=i?accent:primary;});
    refresh();
  }
  buttons.forEach((button,i)=>{
    const [,a,b]=palettes[i];
    button.style.setProperty('--first',a);
    button.style.setProperty('--second',b);
    button.onclick=()=>choose(a,b);
  });
  for (const [picker,hex] of inputs) {
    picker.oninput=()=>{hex.value=picker.value;refresh();};
    hex.oninput=()=>{if(valid(hex.value))picker.value=hex.value;refresh();};
    hex.oninvalid=()=>{group.open=true;};
  }
  const title=()=>{preview.querySelector('strong').textContent=name.value.trim() || 'Our big day';};
  name.addEventListener('input',title);
  group.querySelector('[data-reset]').onclick=()=>choose(defaults[1],defaults[2]);
  const skip=group.querySelector('[data-skip]');
  if (skip) skip.onclick=()=>{
    choose(w.primary_color,w.accent_color);
    group.open=false;
    group.querySelector('summary').focus();
  };
  title();
  refresh();
}
