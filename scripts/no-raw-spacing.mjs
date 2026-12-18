#!/usr/bin/env node
/**
 * Fails when a Studio stylesheet sets spacing, type size or corner radius in raw px instead of a
 * design token (`var(--saral-space-*)`, `--saral-text-*`, `--saral-leading-*`, `--saral-radius-*`).
 * Hairlines (0, 1px, 2px) are allowed. Layout sizes (widths, heights, grid tracks, positions) are
 * not checked. `--fix` rewrites raw values to the nearest token (M12a-3).
 * Usage: `node scripts/no-raw-spacing.mjs [--fix]` (part of `pnpm lint`).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'apps/studio/renderer/src');
const tokens = JSON.parse(readFileSync(join(root, 'design/tokens.json'), 'utf8'));
const ALLOW = new Set(['theme/tokens.css']);
const fix = process.argv.includes('--fix');

const SPACING = /^(padding|margin|gap|row-gap|column-gap)(-[a-z-]+)?$/;
const RADIUS = /^border(-[a-z]+)*-radius$/;
const DECL = /^(\s*)([a-z-]+)(\s*:\s*)([^;{}]+)(;.*)$/;
const PX = /(-?)(\d+(?:\.\d+)?)px\b/g;

const nearest = (n, list) =>
  list.reduce((best, x) => (Math.abs(x.v - n) < Math.abs(best.v - n) ? x : best));
const space = Object.entries(tokens.space).map(([k, v]) => ({ name: `--saral-space-${k}`, v }));
const text = Object.entries(tokens.type.scale ?? tokens.type).flatMap(([k, v]) =>
  typeof v === 'object' && v && 'size' in v ? [{ name: `--saral-text-${k}`, v: v.size }] : [],
);
const leading = Object.entries(tokens.type.scale ?? tokens.type).flatMap(([k, v]) =>
  typeof v === 'object' && v && 'line' in v ? [{ name: `--saral-leading-${k}`, v: v.line }] : [],
);
const radius = Object.entries(tokens.radius)
  .filter(([k]) => k !== 'pill')
  .map(([k, v]) => ({ name: `--saral-radius-${k}`, v }));

/** The token for a raw value of `prop`, or null when the property is not checked. */
function tokenFor(prop, n) {
  if (SPACING.test(prop)) return nearest(n, space).name;
  if (prop === 'font-size') return nearest(n, text).name;
  if (prop === 'line-height') return nearest(n, leading).name;
  if (RADIUS.test(prop)) return n >= 20 ? '--saral-radius-pill' : nearest(n, radius).name;
  return null;
}

const walk = (d) =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

let bad = 0;
for (const file of walk(dir).filter((f) => f.endsWith('.css'))) {
  const rel = relative(dir, file).replace(/\\/g, '/');
  if (ALLOW.has(rel)) continue;
  const src = readFileSync(file, 'utf8');
  const out = src.split('\n').map((line, i) => {
    const m = DECL.exec(line);
    if (!m) return line;
    const [, indent, prop, colon, value, rest] = m;
    if (!tokenFor(prop, 4)) return line;
    const fixed = value.replace(PX, (all, sign, num) => {
      const n = Number(num);
      if (n <= 2) return all;
      const t = tokenFor(prop, n);
      if (!fix) {
        console.error(`${rel}:${i + 1}: raw ${prop} ${all}; use var(${t})`);
        bad++;
        return all;
      }
      return sign ? `calc(-1 * var(${t}))` : `var(${t})`;
    });
    return `${indent}${prop}${colon}${fixed}${rest}`;
  });
  if (fix) writeFileSync(file, out.join('\n'));
}
if (bad) process.exit(1);
