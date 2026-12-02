import { spawnSync } from 'node:child_process';

for (const script of ['scripts/build.mjs', 'scripts/pack-ehpk.mjs']) {
  const res = spawnSync('node', [script], { stdio: 'inherit' });
  if (res.status !== 0) process.exit(res.status || 1);
}
