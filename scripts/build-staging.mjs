import {mkdir} from 'node:fs/promises';
import {writeStaging} from './site-assets.mjs';

// Pages supplies a clean checkout. Never mix a previous build into this one.
await mkdir('dist');
await writeStaging(process.env,'dist');
console.log('Staging build ready in dist');
