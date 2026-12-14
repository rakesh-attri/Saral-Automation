#!/usr/bin/env node
/**
 * Fails when a Studio stylesheet uses a raw hex colour instead of a design token
 * (`var(--saral-*)`). The generated tokens file is the only place hex values may appear.
 * Usage: `node scripts/no-raw-colors.mjs` (part of `pnpm lint`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'apps/studio/renderer/src');
const ALLOW = new Set(['theme/tokens.css']);
const HEX = /#[0-9a-fA-F]{3,8}\b/g;

const walk = (d) =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

let bad = 0;
for (const file of walk(dir).filter((f) => f.endsWith('.css'))) {
  const rel = relative(dir, file).replace(/\\/g, '/');
  if (ALLOW.has(rel)) continue;
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line, i) => {
      for (const m of line.matchAll(HEX)) {
        console.error(`${rel}:${i + 1}: raw colour ${m[0]}; use a --saral-* token`);
        bad++;
      }
    });
}
if (bad) process.exit(1);
