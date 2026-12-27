// Standalone, offline design review. No delivery or storage.
import {readFile,writeFile} from 'node:fs/promises';
const read = path => readFile(new URL(path,import.meta.url),'utf8');
const css = (await read('../marketing/site.css')).replaceAll(/url\(images\/(sprig(?:-small)?\.webp)\)/g,(_,name)=>'url('+name+')');
let html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'">
<title>Our Big Day • Local preview</title>
<style>${css}
${await read('form.css')}
body {background:#eee8f2} aside {padding:12px;text-align:center;background:white}
</style>
<aside>Local preview · Use fictional details. Nothing is saved or sent.</aside>
<main><section id="beta"><div class="wrap">
<p class="kicker">Beta access</p><h2>Let’s plan your <em>big day.</em></h2>
${(await read('form.html')).replace(/<p><a class="text-link".*<\/p>/,'')}
</div></section></main>
<script>
const fetch = async () => ({ok:true,json:async()=>({accepted:true,message:'Thanks for letting us get to know you two! We review requests by hand and will be in touch if a spot opens up. You’ll still need an invitation to join.'})});
${await read('form.js')}
</script></html>`;
for (const name of ['sprig.webp','sprig-small.webp']) {
  const data = await readFile(new URL('../marketing/images/'+name,import.meta.url));
  html = html.replaceAll('url('+name+')','url(data:image/webp;base64,'+data.toString('base64')+')');
}
await writeFile(process.argv[2] || '.local/beta-preview.html',html);
