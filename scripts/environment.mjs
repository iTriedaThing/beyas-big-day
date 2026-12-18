import {preferredPort} from './dev-server.mjs';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import {config as production} from '../docs/config.js';

if (existsSync('.env')) process.loadEnvFile('.env');
export const port = Number(process.env.PORT ?? preferredPort);
assert(Number.isInteger(port) && port >= 1024 && port <= 65534, 'PORT must be 1024–65534');
const planner = 'https://app.ourbigdayplanner.com/';
export const legacy = 'https://itriedathing.github.io/beyas-big-day/';

export function target(name, env = process.env) {
  if (name === 'development') return {site:`http://127.0.0.1:${port}/`};
  if (name === 'production' || name === 'legacy') {
    return {site:name === 'production' ? planner : legacy, config:production};
  }
  assert.equal(name, 'staging', 'Select development, staging, legacy or production');
  const {STAGING_SITE:site, STAGING_REF:ref, STAGING_PUBLISHABLE_KEY:key} = env;
  assert(/^https:\/\/([a-z0-9-]+\.pages\.dev|staging\.ourbigdayplanner\.com)\/$/.test(site),
    'Set STAGING_SITE to the approved HTTPS staging root with trailing slash');
  assert(/^[a-z]{20}$/.test(ref), 'Set STAGING_REF to the staging project reference');
  const supabaseUrl = `https://${ref}.supabase.co`;
  assert(supabaseUrl !== production.supabaseUrl && ref !== 'nennjenlgfkblsmpkzfr', 'Production project blocked');
  assert(/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key) && key !== production.publishableKey,
    'Set a distinct staging publishable key');
  return {site, config:{supabaseUrl,publishableKey:key,invitationEmail:false}};
}

export function browserConfig({site,config}) {
  return `if (location.origin !== ${JSON.stringify(new URL(site).origin)}) throw new Error("Wrong planner origin");\nexport const config = ${JSON.stringify(config)};\n`;
}
