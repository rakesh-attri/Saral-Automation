import { AssertionFailedError, toText, type StepExecutor } from '@saral/engine';
import type { ListCompareStep } from '@saral/model';
import { asList } from '../control/block';
import { plainRecords } from '../sf-api';
import { describe, schema } from './schema';

type Row = Record<string, unknown>;

const asRows = (v: unknown): Row[] =>
  asList(plainRecords(v)).map((r) =>
    r && typeof r === 'object' && !Array.isArray(r) ? (r as Row) : { value: r },
  );

export interface CompareOptions {
  mode: 'match' | 'compare';
  keyColumns: string[];
  ignoreColumns: string[];
  ignoreCase?: boolean | undefined;
}

/**
 * Differences between two lists of records (empty: equal). Columns are matched ignoring case;
 * values are compared as trimmed text. `compare`: row by row in order. `match`: any order, rows
 * paired by the key columns (default all compared columns).
 */
export function compareLists(expected: Row[], actual: Row[], o: CompareOptions): string[] {
  const ignore = new Set(o.ignoreColumns.map((c) => c.toLowerCase()));
  const norm = (r: Row): Map<string, string> => {
    const m = new Map<string, string>();
    for (const [k, v] of Object.entries(r))
      if (!ignore.has(k.toLowerCase())) {
        const t = toText(v).trim();
        m.set(k.toLowerCase(), o.ignoreCase ? t.toLowerCase() : t);
      }
    return m;
  };
  const exp = expected.map(norm);
  const act = actual.map(norm);
  const columns = [...new Set(exp.flatMap((m) => [...m.keys()]))];
  const keys = o.keyColumns.length ? o.keyColumns.map((c) => c.toLowerCase()) : columns;
  const diff = (e: Map<string, string>, a: Map<string, string>, where: string) =>
    columns
      .filter((c) => (e.get(c) ?? '') !== (a.get(c) ?? ''))
      .map((c) => `${where}: ${c} expected "${e.get(c) ?? ''}", actual "${a.get(c) ?? ''}"`);
  const out: string[] = [];
  if (o.mode === 'compare') {
    if (exp.length !== act.length) out.push(`Expected ${exp.length} rows, actual ${act.length}`);
    for (let i = 0; i < Math.min(exp.length, act.length); i++)
      out.push(...diff(exp[i] ?? new Map(), act[i] ?? new Map(), `Row ${i + 1}`));
    return out;
  }
  const keyOf = (m: Map<string, string>) => keys.map((k) => m.get(k) ?? '').join('\u0000');
  const free = act.map((m, i) => ({ m, i, used: false }));
  exp.forEach((e, i) => {
    const hit = free.find((x) => !x.used && keyOf(x.m) === keyOf(e));
    if (!hit) {
      out.push(`Row ${i + 1} (${keys.map((k) => `${k}=${e.get(k) ?? ''}`).join(', ')}) is missing`);
      return;
    }
    hit.used = true;
    out.push(...diff(e, hit.m, `Row ${i + 1}`));
  });
  for (const x of free)
    if (!x.used)
      out.push(
        `Unexpected row ${x.i + 1} (${keys.map((k) => `${k}=${x.m.get(k) ?? ''}`).join(', ')})`,
      );
  return out;
}

/** List Compare: fails listing the differences (first 20). Output: the row count compared. */
export const listCompare: StepExecutor<ListCompareStep> = {
  type: 'listCompare',
  schema,
  describe,
  execute(step, ctx) {
    const expected = asRows(ctx.value(step.expected));
    const actual = asRows(ctx.value(step.actual));
    const diffs = compareLists(expected, actual, step);
    if (diffs.length) {
      const shown = diffs.slice(0, 20).join('\n');
      throw new AssertionFailedError(
        `List Compare: ${diffs.length} difference${diffs.length === 1 ? '' : 's'}\n${shown}`,
        String(actual.length),
        String(expected.length),
      );
    }
    return Promise.resolve({ output: actual.length });
  },
};
