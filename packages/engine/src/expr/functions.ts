import { addToDate, formatDate, parseCanonical, parseDate, toCanonical } from './dates';

/** What a function can see of the running test. */
export interface FunctionEnv {
  testName: string;
  /** Environment the run uses (`EnvironmentName()`); null when none. */
  environment?: string | null | undefined;
  /** Test file relative to the project root, with `/` (`TestPath()`); null when not from a file. */
  testPath?: string | null | undefined;
  now(): Date;
  env: Record<string, string | undefined>;
  /** Errors of the steps that failed so far in this test (`TestOutcome()`, `TestErrors()`). */
  errors?: (() => readonly string[]) | undefined;
  /** Browser the run uses (`BrowserName()`). */
  browser?: string | null | undefined;
}

export type ExprFunction = (env: FunctionEnv, ...args: unknown[]) => unknown;

export function toText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(toText).join(';');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function toNumber(v: unknown, fn = 'value'): number {
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/,/g, ''));
  if (v === '' || v === null || v === undefined || Number.isNaN(n))
    throw new Error(`${fn}: "${toText(v)}" is not a number`);
  return n;
}

export function truthy(v: unknown): boolean {
  if (typeof v === 'string') return !['', 'false', '0', 'no'].includes(v.trim().toLowerCase());
  if (Array.isArray(v)) return v.length > 0;
  return Boolean(v);
}

function toList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined || v === '') return [];
  return toText(v).split(';');
}

let counter = 0;

/** Built-in functions (spec §7). Names are matched case-insensitively. */
export const BUILTIN_FUNCTIONS: Record<string, ExprFunction> = {
  Count: (_e, v) => toList(v).length,
  DateAdd: (_e, date, amount, unit) =>
    addToDate(date, toNumber(amount, 'DateAdd'), unit === undefined ? 'days' : toText(unit)),
  DateFormat: (_e, date, pattern) =>
    formatDate(parseCanonical(date).date, toText(pattern ?? 'yyyy-MM-dd')),
  DateParse: (_e, text, pattern) => parseDate(toText(text), toText(pattern ?? 'yyyy-MM-dd')),
  NumberFormat: (_e, v, decimals, locale) => {
    const d = decimals === undefined ? 2 : toNumber(decimals, 'NumberFormat');
    return new Intl.NumberFormat(locale === undefined ? 'en-US' : toText(locale), {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    }).format(toNumber(v, 'NumberFormat'));
  },
  Round: (_e, v, digits) => {
    const f = 10 ** (digits === undefined ? 0 : toNumber(digits, 'Round'));
    return Math.round(toNumber(v, 'Round') * f) / f;
  },
  StringReplace: (_e, s, find, repl) =>
    toText(s)
      .split(toText(find))
      .join(toText(repl ?? '')),
  StringTrim: (_e, s) => toText(s).trim(),
  StringNormalize: (_e, s) => toText(s).normalize('NFC').replace(/\s+/g, ' ').trim(),
  Upper: (_e, s) => toText(s).toUpperCase(),
  Lower: (_e, s) => toText(s).toLowerCase(),
  Concat: (_e, ...parts) => parts.map(toText).join(''),
  Substring: (_e, s, start, len) =>
    toText(s).substr(
      toNumber(start, 'Substring'),
      len === undefined ? undefined : toNumber(len, 'Substring'),
    ),
  Contains: (_e, s, part) => toText(s).includes(toText(part)),
  /** Short, sortable, collision-resistant id (time + counter + random), optional max length. */
  UniqueId: (_e, len) => {
    counter = (counter + 1) % 1296;
    const id =
      Date.now().toString(36) +
      counter.toString(36).padStart(2, '0') +
      Math.random().toString(36).slice(2, 6);
    return len === undefined ? id : id.slice(-toNumber(len, 'UniqueId'));
  },
  IsSorted: (_e, list, order) => {
    const items = toList(list).map(toText);
    const desc = toText(order ?? 'asc')
      .toLowerCase()
      .startsWith('desc');
    const cmp = (a: string, b: string) => {
      const na = Number(a),
        nb = Number(b);
      return a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb)
        ? na - nb
        : a.localeCompare(b);
    };
    return items.every(
      (v, i) =>
        i === 0 || (desc ? cmp(items[i - 1] ?? '', v) >= 0 : cmp(items[i - 1] ?? '', v) <= 0),
    );
  },
  Not: (_e, v) => !truthy(v),
  If: (_e, cond, a, b) => (truthy(cond) ? a : b),
  IsEmpty: (_e, v) => toText(v) === '',
  GetEnvironmentVariable: (e, name, fallback) =>
    e.env[toText(name)] ?? (fallback === undefined ? '' : fallback),
  TestCaseName: (e) => e.testName,
  EnvironmentName: (e) => e.environment ?? '',
  TestPath: (e) => e.testPath ?? '',
  /** "passed" until a step of the test fails, then "failed" (read it in a Finally). */
  TestOutcome: (e) => ((e.errors?.() ?? []).length > 0 ? 'failed' : 'passed'),
  /** Messages of the steps that failed so far, oldest first. */
  TestErrors: (e) => [...(e.errors?.() ?? [])],
  /** Message of the last failed step; empty when none failed. */
  LastError: (e) => (e.errors?.() ?? []).at(-1) ?? '',
  BrowserName: (e) => e.browser ?? '',
  /** Whole match then each group; empty list when nothing matches. Optional flags, e.g. "i". */
  RegexMatch: (_e, s, pattern, flags) => {
    let re: RegExp;
    try {
      re = new RegExp(toText(pattern), flags === undefined ? '' : toText(flags).replace(/g/g, ''));
    } catch (err) {
      throw new Error(`RegexMatch: ${(err as Error).message}`, { cause: err });
    }
    const m = re.exec(toText(s));
    return m ? m.map((g) => g ?? '') : [];
  },
  /** Parts of the text between separators (literal text, not a pattern). */
  StringSplit: (_e, s, sep) => {
    const text = toText(s);
    if (text === '') return [];
    return sep === undefined || toText(sep) === '' ? [...text] : text.split(toText(sep));
  },
  Today: (e) => toCanonical(e.now(), false),
  Now: (e) => toCanonical(e.now(), true),
};
