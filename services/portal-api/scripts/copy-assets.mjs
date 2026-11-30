// Copies non-TS assets (SQL migrations) into dist after tsc.
import { cpSync } from 'node:fs';
cpSync('src/db/migrations', 'dist/db/migrations', { recursive: true });
console.log('assets copied');
