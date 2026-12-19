#!/usr/bin/env node
/**
 * Layout-robustness runner. For each variant: deploy a modified copy of the Lead metadata from
 * fixtures/sf-dev-org, run the robustness e2e (fixtures/robustness), then restore the original
 * metadata. Prints pass/fail per variant and writes test-results/robustness-report.md.
 *
 *   SARAL_SF_CLI_ALIAS=saral-dev node scripts/robustness-variants.mjs [variant ...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VARIANTS, deploy, run } from './lib/deploy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const alias = process.env.SARAL_SF_CLI_ALIAS;
if (!alias) {
  console.error('Set SARAL_SF_CLI_ALIAS (e.g. saral-dev).');
  process.exit(2);
}

const wanted = process.argv.slice(2);
// `df-*` variants change the Sales app's Dynamic Forms page: the M13a layout e2e uses them.
// `lwc-dom` changes the Saral Tasks component: the M12a-5 Smart locator e2e uses it.
const names = wanted.length
  ? wanted
  : Object.keys(VARIANTS).filter((n) => !n.startsWith('df-') && n !== 'lwc-dom');
const results = [];
for (const name of names) {
  const variant = VARIANTS[name];
  if (!variant) {
    results.push({ name, status: 'unknown variant' });
    continue;
  }
  const { pre, files, restore } = variant();
  const started = Date.now();
  let status = 'FAIL';
  let detail = '';
  try {
    console.log(`\n=== ${name}: deploying variant`);
    if (pre) deploy(pre, `${name} prerequisites`);
    deploy(files, name);
    console.log(`=== ${name}: running fixtures/robustness`);
    const t = run('pnpm', ['exec', 'playwright', 'test', 'fixtures/robustness'], {
      stdio: 'inherit',
    });
    status = t.ok ? 'PASS' : 'FAIL';
  } catch (e) {
    detail = String(e.message ?? e).split('\n')[0];
  } finally {
    try {
      console.log(`=== ${name}: restoring original metadata`);
      deploy(restore, `${name} restore`);
    } catch (e) {
      status = 'FAIL';
      detail = `${detail} RESTORE FAILED: ${String(e.message ?? e).split('\n')[0]}`.trim();
    }
  }
  results.push({ name, status, seconds: Math.round((Date.now() - started) / 1000), detail });
}

const table = [
  '| Variant | Result | Time | Notes |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.name} | ${r.status} | ${r.seconds ?? '-'}s | ${r.detail ?? ''} |`),
].join('\n');
console.log(`\n${table}`);
mkdirSync(join(root, 'test-results'), { recursive: true });
writeFileSync(
  join(root, 'test-results', 'robustness-report.md'),
  `# Robustness variants\n\n${table}\n`,
);
process.exit(results.every((r) => r.status === 'PASS') ? 0 : 1);
