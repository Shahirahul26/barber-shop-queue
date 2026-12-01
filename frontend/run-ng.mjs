import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const [major, minor, patch] = process.versions.node.split('.').map(Number);
const supportsAngular22 =
  major > 24 ||
  (major === 24 && (minor > 15 || (minor === 15 && patch >= 0))) ||
  (major === 22 && (minor > 22 || (minor === 22 && patch >= 3)));

const ngBin = './node_modules/@angular/cli/bin/ng.js';
const args = process.argv.slice(2);

const result = supportsAngular22
  ? spawnSync(process.execPath, [resolve(import.meta.dirname, ngBin), ...args], { stdio: 'inherit' })
  : spawnSync('npx', ['--yes', 'node@24.15.0', ngBin, ...args], {
      cwd: import.meta.dirname,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });

process.exit(result.status ?? 1);
