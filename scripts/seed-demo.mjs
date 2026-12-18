import {seed} from './demo.mjs';
import assert from 'node:assert/strict';
assert(process.argv.length===4 && ['seed','reset'].includes(process.argv[2]) && process.argv[3]==='development',
  'Use seed or reset with development only');
seed(process.argv[2]==='reset');
