#!/usr/bin/env node
/**
 * Fails when a term from scripts/denylist.txt appears in a tracked file's path or text, outside
 * the paths in scripts/denylist-allow.txt. Usage: `pnpm brand:check` (also part of `pnpm lint`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BINARY = /\.(png|jpe?g|gif|ico|icns|webp|woff2?|ttf|otf|zip|gz|pdf|sqlite|db)$/i;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Non-empty, non-comment lines of a list file. */
export function readList(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

/** Glob with `**` (any depth) and `*` (one segment) → RegExp over a `/`-separated path. */
export function globToRegExp(glob) {
  const re = glob
    .split(/(\*\*\/?|\*)/)
    .map((part) =>
      part === '**/' || part === '**' ? '.*' : part === '*' ? '[^/]*' : escapeRe(part),
    )
    .join('');
  return new RegExp(`^${re}$`);
}

const isAlnum = (c) => c !== undefined && /[A-Za-z0-9]/.test(c);
const isUpper = (c) => c !== undefined && /[A-Z]/.test(c);
const isLowerOrDigit = (c) => c !== undefined && /[a-z0-9]/.test(c);

/**
 * Matcher for one term: words may be joined by nothing, whitespace, `-`, `_` or `.`; `&` also
 * matches its HTML/JSX entity `&amp;`.
 */
export function termRegExp(term) {
  const words = term
    .trim()
    .split(/\s+/)
    .map((w) => (w === '&' ? '&(?:amp;)?' : escapeRe(w)));
  return new RegExp(words.join('[\\s_.\\-]*'), 'gi');
}

/**
 * Hits of `terms` in `text` as { term, index, match }. A hit must start and end on a word
 * boundary, where a camelCase hump counts as one (`UiFooBarStep` hits "Foo Bar",
 * `fooBarred` does not hit "Foo Bar").
 */
export function findHits(text, terms) {
  const hits = [];
  for (const term of terms) {
    for (const m of text.matchAll(termRegExp(term))) {
      const start = m.index;
      const end = start + m[0].length;
      const before = text[start - 1];
      const after = text[end];
      const leftOk = !isAlnum(before) || (isLowerOrDigit(before) && isUpper(text[start]));
      const rightOk = !isAlnum(after) || isUpper(after);
      if (leftOk && rightOk) hits.push({ term, index: start, match: m[0] });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** Paths whose text is shown to users, where UI-title words are checked. */
export const UI_SOURCES = [
  'apps/*/renderer/src/**',
  'packages/reporter/src/**',
  'packages/cli/src/**',
].map(globToRegExp);

/**
 * Hits of UI-title `words` used as a whole quoted string or element text (`'Waits'`, `"Options"`,
 * `>Waits<`), case-sensitive. Keys and identifiers such as `options` or `step.waits` do not hit.
 */
export function findUiTitleHits(text, words) {
  const hits = [];
  for (const word of words) {
    const re = new RegExp(`(['"\`>])\\s*(${escapeRe(word)})\\s*(['"\`<])`, 'g');
    for (const m of text.matchAll(re)) {
      const pair = m[1] === '>' ? m[3] === '<' : m[1] === m[3];
      if (pair) hits.push({ term: word, index: m.index + m[0].indexOf(word), match: word });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

function lineCol(text, index) {
  const before = text.slice(0, index);
  return { line: before.split('\n').length, col: index - before.lastIndexOf('\n') };
}

/** Problems found in the git checkout at `root` (tracked and untracked, not ignored). */
export function check(root) {
  const read = (p) => readFileSync(`${root}/${p}`, 'utf8');
  const terms = readList(read('scripts/denylist.txt'));
  const allow = readList(read('scripts/denylist-allow.txt')).map(globToRegExp);
  const uiWords = readList(read('scripts/denylist-ui.txt'));
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  const problems = [];
  for (const file of new Set(files)) {
    // Skip allowed paths and files deleted in the working tree but still in the index.
    if (allow.some((re) => re.test(file)) || !existsSync(`${root}/${file}`)) continue;
    for (const h of findHits(file, terms))
      problems.push(`${file}: path contains "${h.match}" (denylisted: ${h.term})`);
    if (BINARY.test(file) || file === 'pnpm-lock.yaml') continue;
    const text = read(file);
    for (const h of findHits(text, terms)) {
      const { line, col } = lineCol(text, h.index);
      problems.push(`${file}:${line}:${col} "${h.match}" (denylisted: ${h.term})`);
    }
    if (!UI_SOURCES.some((re) => re.test(file)) || /\.test\.[cm]?[jt]sx?$/.test(file)) continue;
    for (const h of findUiTitleHits(text, uiWords)) {
      const { line, col } = lineCol(text, h.index);
      problems.push(`${file}:${line}:${col} UI title "${h.match}" (denylisted as a title)`);
    }
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
  const problems = check(root);
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(
      `\nbrand:check: ${problems.length} denylisted term(s). Use the names in docs/GLOSSARY.md.`,
    );
    process.exit(1);
  }
  console.log('brand:check: no denylisted terms');
}
