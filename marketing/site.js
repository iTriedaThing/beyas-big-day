const menu = document.querySelector('.menu');
const nav = document.querySelector('#navigation');
const compact = matchMedia('(max-width: 740px)');
const beta = nav.querySelector('[href="#beta"]');

function toggleMenu(open) {
  menu.hidden = beta.hidden = !compact.matches;
  nav.hidden = compact.matches && !open;
  menu.setAttribute('aria-expanded', String(open));
}
toggleMenu(false);
compact.addEventListener('change', () => toggleMenu(false));
menu.addEventListener('click', () => toggleMenu(nav.hidden));
nav.addEventListener('click', () => toggleMenu(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && compact.matches && !nav.hidden) {
    toggleMenu(false);
    menu.focus();
  }
});

const links = [...document.querySelectorAll('#features nav a')];
let updateDemo;
function showFeature(selected) {
  for (const link of links) {
    document.querySelector(link.hash).hidden = link !== selected;
    if (link === selected) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  updateDemo?.(selected.hash.slice(1));
}
showFeature(links.find(link => link.hash === location.hash) || links[0]);
for (const link of links) {
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showFeature(link);
    const top = link.getBoundingClientRect().top;
    if (top < 0 || top > innerHeight / 4) document.querySelector('#features').scrollIntoView();
  });
}

const dollars = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', maximumFractionDigits:0});
function quote() {
  const price = Number(document.querySelector('[name="venue"]:checked').value);
  document.querySelector('#price').textContent = dollars.format(price);
  for (const value of document.querySelectorAll('#balance, #next')) {
    value.textContent = dollars.format(price - 1400);
  }
}
document.querySelector('#example fieldset').disabled = false;
document.querySelector('#example fieldset').addEventListener('change', quote);
window.addEventListener('pageshow', quote);

if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('arrive');
      observer.unobserve(entry.target);
    }
  }, {threshold: 0.08});
  document.querySelectorAll('.paper, #how li, #faq h2, #beta .wrap').forEach(item => observer.observe(item));
}

// Keep the static gallery and navigation usable even if a sample asset fails.
import('./demo.js').then(({installDemo}) => {
  updateDemo = installDemo();
}).catch(() => {
  console.warn('The interactive sample could not load. Screenshots remain available.');
});
