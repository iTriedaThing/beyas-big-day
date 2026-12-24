import {readdir, readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {relative, join, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = new URL('../marketing/', import.meta.url);
const site = 'https://www.ourbigdayplanner.com/';
const paths = (await readdir(root, {recursive:true, withFileTypes:true}))
  .filter(file => file.isFile())
  .map(file => relative(fileURLToPath(root), join(file.parentPath, file.name)).split(sep).join('/'));

async function check(path, expected, status = 200) {
  const url = new URL(path, site);
  if (path) url.searchParams.set('revision', process.env.GITHUB_SHA || Date.now());
  const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(10000)});
  assert.equal(response.status, status, url.href + ' returned ' + response.status);
  const actual = Buffer.from(await response.arrayBuffer());
  assert.ok(actual.equals(expected), url.href + ' does not match the published commit');
}

for (let attempt = 1; ; attempt++) {
  try {
    await check('', await readFile(new URL('index.html', root)));
    for (const path of paths) {
      if (['_headers','index.html','404.html'].includes(path)) continue;
      await check(path, await readFile(new URL(path, root)));
    }
    await check('missing-marketing-page', await readFile(new URL('404.html', root)), 404);
    console.log('Verified live homepage, assets and custom 404.');
    break;
  } catch (error) {
    if (attempt === 6) throw error;
    console.warn(error.message);
    await delay(10000);
  }
}
