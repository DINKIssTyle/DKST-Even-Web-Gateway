import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const app = JSON.parse(readFileSync('app.json', 'utf8'));
const result = spawnSync('npm', ['exec', '--', 'evenhub', 'pack', 'app.json', 'dist', '-o', 'dkst-even-web-gateway.ehpk', '--sdk-ver', '0.0.16'], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status || 1);
console.log(`Created dkst-even-web-gateway.ehpk (version ${app.version})`);
