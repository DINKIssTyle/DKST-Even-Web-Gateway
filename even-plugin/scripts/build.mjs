import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

function bumpPatch(version) {
  const parts = version.split('.').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) throw new Error(`Invalid version: ${version}`);
  parts[2] += 1;
  return parts.join('.');
}

const run = (cmd, args) => {
  const res = spawnSync(cmd, args, { stdio: 'inherit' });
  if (res.status !== 0) process.exit(res.status || 1);
};

// Type-check before bumping
run('npx', ['tsc', '--noEmit']);

const pkgRaw = readFileSync('package.json', 'utf8');
const appRaw = readFileSync('app.json', 'utf8');
const pkg = JSON.parse(pkgRaw);
const app = JSON.parse(appRaw);
const nextVersion = bumpPatch(pkg.version);

pkg.version = nextVersion;
app.version = nextVersion;
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
writeFileSync('app.json', JSON.stringify(app, null, 2) + '\n');

const buildRes = spawnSync('npx', ['vite', 'build'], { stdio: 'inherit' });
if (buildRes.status !== 0) {
  writeFileSync('package.json', pkgRaw);
  writeFileSync('app.json', appRaw);
  process.exit(buildRes.status || 1);
}

console.log(`Built DKST-Even-Web-Gateway v${nextVersion}`);
