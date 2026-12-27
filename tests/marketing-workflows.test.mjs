import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matchesGlob} from 'node:path';

const workflow = name => readFileSync(new URL('../.github/workflows/cloudflare-'+name+'.yml', import.meta.url),'utf8');
const marketing = workflow('marketing');
const planner = workflow('production');

// These workflows use simple, positive single-quoted globs under push.
function filters(source, key) {
  const push = source.split('  push:')[1].split(/\r?\n(?=  \w|\S)/)[0];
  assert.match(push, /branches: \[main\]/);
  return [...push.split(key+':')[1].matchAll(/^      - '([^']+)'/gm)].map(match => match[1]);
}
const publish = filters(marketing, 'paths');
const ignore = filters(planner, 'paths-ignore');
const matches = (path, patterns) => patterns.some(pattern => matchesGlob(path, pattern));

test('main routes static, supporting, planner and mixed changes independently', () => {
  for (const [files, site, app] of [
    [['marketing/index.html','marketing/images/share.jpg'], true, false],
    [['marketing/site.css','MARKETING.md','README.md','tests/marketing.test.mjs'], true, false],
    [['scripts/verify-marketing.mjs','.github/workflows/cloudflare-marketing.yml','beta-interest/worker.mjs'], false, false],
    [['tests/marketing-beta.test.mjs','beta-interest/form.html','beta-interest/intake.mjs','beta-interest/schema.sql'], false, false],
    [['docs/index.html'], false, true],
    [['.github/workflows/cloudflare-production.yml'], false, true],
    [['marketing/site.js','docs/index.html'], true, true]
  ]) {
    assert.equal(files.some(file => matches(file,publish)), site, files.join(', '));
    assert.equal(files.some(file => !matches(file,ignore)), app, files.join(', '));
  }
});

test('planner approval ignores exactly the same paths as the push filter', () => {
  const exclusions = [...planner.matchAll(/':\(exclude,glob\)([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(exclusions.sort(), ignore.sort());
});

test('marketing deploys only reviewed main content to its separate project', () => {
  assert.match(marketing, /if: github.ref == 'refs\/heads\/main'/);
  assert.match(marketing, /needs: validate/);
  assert.match(marketing, /project=ourbigdayplanner-marketing\s/);
  assert.match(marketing, /pages deploy "\$GITHUB_WORKSPACE\/marketing"/);
  assert.doesNotMatch(marketing, /ourbigdayplanner-app|cloudflare-production|secrets\.CLOUDFLARE_API_TOKEN/);
});

test('planner checks main in the checkout before publishing from runner temp', () => {
  const steps = planner.split(/^      - /m);
  const check = steps.findIndex(step => step.includes('git fetch '));
  const deploy = steps.findIndex(step => step.includes('pages deploy '));
  assert.ok(check > 0 && check < deploy);
  assert.match(steps[check], /working-directory: \$\{\{ github\.workspace \}\}/);
  assert.match(steps[check], /git diff --quiet "\$GITHUB_SHA" FETCH_HEAD/);
  assert.match(steps[deploy], /working-directory: \$\{\{ runner\.temp \}\}/);
});
