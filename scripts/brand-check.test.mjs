import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { check, findHits, findUiTitleHits, globToRegExp, readList } from './brand-check.mjs';

// Placeholder terms: the real list lives in scripts/denylist.txt.
const terms = ['Foo Bar', 'Acme', 'Save & Go'];
const hit = (text) => findHits(text, terms).map((h) => h.match);

describe('brand:check matcher', () => {
  it('matches spaced, camelCase, kebab, snake and dotted spellings, any case', () => {
    expect(hit('Foo Bar')).toEqual(['Foo Bar']);
    expect(hit('foo bar')).toEqual(['foo bar']);
    expect(hit('type: ui.fooBar')).toEqual(['fooBar']);
    expect(hit('UiFooBarStep')).toEqual(['FooBar']);
    expect(hit('foo-bar foo_bar foo.bar')).toEqual(['foo-bar', 'foo_bar', 'foo.bar']);
    expect(hit('Click Save & Go now')).toEqual(['Save & Go']);
    expect(hit('<button>Save &amp; Go</button>')).toEqual(['Save &amp; Go']);
  });

  it('respects word and camelCase boundaries', () => {
    expect(hit('fooBarred food bar unfoo bar')).toEqual([]);
    expect(hit('Acmeish acmes')).toEqual([]);
    expect(hit('AcmeX (Acme)')).toEqual(['Acme', 'Acme']);
  });

  it('flags UI-title words only as whole strings or element text', () => {
    const ui = (text) => findUiTitleHits(text, ['Waits']).map((h) => h.match);
    expect(ui(`label: 'Waits'`)).toEqual(['Waits']);
    expect(ui('<h3>Waits</h3> "Waits"')).toEqual(['Waits', 'Waits']);
    expect(ui(`step.waits; ['waits']; 'Waits before'; "Waits'`)).toEqual([]);
  });

  it('reads list files without comments and blanks', () => {
    expect(readList('# c\n\nA\r\n  B  \n')).toEqual(['A', 'B']);
  });

  it('turns allow globs into path matchers', () => {
    expect(globToRegExp('docs/legal/**').test('docs/legal/a/b.md')).toBe(true);
    expect(globToRegExp('docs/legal/**').test('docs/legalese.md')).toBe(false);
    expect(globToRegExp('src/*.ts').test('src/a.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/a/b.ts')).toBe(false);
  });

  it('finds no denylisted terms in this repository', () => {
    const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
    expect(check(root)).toEqual([]);
    // Walks the whole repository: slow on Windows and on a busy machine.
  }, 30_000);
});
