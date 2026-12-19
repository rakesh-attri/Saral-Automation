#!/usr/bin/env node
/**
 * M12a-3 visual baselines in the same Linux image CI uses (Playwright's Docker image, matching
 * the pinned @playwright/test version), so they compare pixel for pixel in CI.
 *
 *   pnpm visual          compare against e2e/__screenshots__/*-linux.png
 *   pnpm visual:update   write them again (review the PNG diff before committing)
 *
 * The working tree (uncommitted changes included, without node_modules and build output) is
 * copied into the container, installed and built there; only e2e/__screenshots__ comes back.
 * Diffs of a failed compare are in test-results/visual/.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const update = process.argv.includes('--update');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const pw = String(pkg.devDependencies['@playwright/test']).replace(/^[^\d]*/, '');
const image = `mcr.microsoft.com/playwright:v${pw}-noble`;
const shots = join(root, 'e2e/__screenshots__');
const results = join(root, 'test-results/visual');
mkdirSync(shots, { recursive: true });
mkdirSync(results, { recursive: true });

const SPECS = 'e2e/m12a2-recorder-layout.spec.ts e2e/m12a3-studio-layout.spec.ts';
const inner = [
  'set -e',
  'mkdir -p /work && cd /src',
  'tar --exclude=./node_modules --exclude="./*/node_modules" --exclude="./*/*/node_modules"' +
    ' --exclude=./test-results --exclude=./apps/studio/out --exclude=./.git -cf - . | tar -xf - -C /work',
  'cd /work',
  'corepack enable >/dev/null 2>&1 || npm i -g pnpm >/dev/null',
  'ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile --reporter=silent',
  'pnpm -C apps/studio build >/dev/null',
  `pnpm exec playwright test ${SPECS} --project=local ${update ? '--update-snapshots' : ''} || code=$?`,
  'cp -r e2e/__screenshots__/. /shots/ 2>/dev/null || true',
  'cp -r test-results/. /results/ 2>/dev/null || true',
  'exit ${code:-0}',
].join('\n');

const args = [
  'run',
  '--rm',
  '--ipc=host',
  '-v',
  `${root}:/src:ro`,
  '-v',
  `${shots}:/shots`,
  '-v',
  `${results}:/results`,
  '-e',
  'CI=1',
  image,
  'bash',
  '-c',
  inner,
];
console.log(`${update ? 'Updating' : 'Comparing'} visual baselines in ${image}…`);
const r = spawnSync('docker', args, { stdio: 'inherit' });
process.exit(r.status ?? 1);
