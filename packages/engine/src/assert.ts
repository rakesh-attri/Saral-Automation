import type { AssertOp } from '@saral/model';
import { toText } from './expr';

export class AssertionFailedError extends Error {
  constructor(
    message: string,
    readonly actual: string,
    readonly expected: string | undefined,
  ) {
    super(message);
    this.name = 'AssertionFailedError';
  }
}

export interface CheckOptions {
  /** Text operators ignore upper/lower case. */
  ignoreCase?: boolean | undefined;
  /** Locale numbers are read in for compare operators. Default `en-US`. */
  locale?: string | undefined;
}

const VERB: Record<AssertOp, string> = {
  equals: 'to equal',
  notEquals: 'not to equal',
  contains: 'to contain',
  notContains: 'not to contain',
  matches: 'to match',
  empty: 'to be empty',
  notEmpty: 'not to be empty',
  lessThan: 'to be less than',
  lessOrEqual: 'to be less than or equal to',
  greaterThan: 'to be greater than',
  greaterOrEqual: 'to be greater than or equal to',
};

const separators = new Map<string, { group: string; decimal: string }>();

function separatorsOf(locale: string): { group: string; decimal: string } {
  let s = separators.get(locale);
  if (!s) {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    s = {
      group: parts.find((p) => p.type === 'group')?.value ?? ',',
      decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
    };
    separators.set(locale, s);
  }
  return s;
}

/**
 * Reads a number written in `locale` (`1.234,5` under de-DE, `1,234.5` under en-US). Currency
 * symbols, percent signs and spaces are ignored. NaN when the text is not a number.
 */
export function parseLocaleNumber(value: unknown, locale = 'en-US'): number {
  if (typeof value === 'number') return value;
  const text = toText(value).trim();
  if (text === '') return NaN;
  const { group, decimal } = separatorsOf(locale);
  let t = text.replace(/\s/g, '');
  // Spaces were already removed; a space-like group separator needs nothing more.
  if (group.trim() !== '') t = t.split(group).join('');
  t = t.split(decimal).join('.');
  t = t
    .replace(/^\((.*)\)$/, '-$1')
    .replace(/[A-Za-z]{2,}/g, '')
    .replace(/[^\d.eE+-]/g, '');
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? Number(t) : NaN;
}

const isCompare = (op: AssertOp) =>
  op === 'lessThan' || op === 'lessOrEqual' || op === 'greaterThan' || op === 'greaterOrEqual';

/** Compares as text (trimmed). `matches` takes a JavaScript regular expression. */
export function check(
  actual: unknown,
  op: AssertOp,
  expected?: unknown,
  opts: CheckOptions = {},
): boolean {
  if (isCompare(op)) {
    const a = parseLocaleNumber(actual, opts.locale);
    const e = parseLocaleNumber(expected, opts.locale);
    if (Number.isNaN(a) || Number.isNaN(e)) return false;
    switch (op) {
      case 'lessThan':
        return a < e;
      case 'lessOrEqual':
        return a <= e;
      case 'greaterThan':
        return a > e;
      default:
        return a >= e;
    }
  }
  const fold = (s: string) => (opts.ignoreCase ? s.toLocaleLowerCase() : s);
  const a = fold(toText(actual).trim());
  const e = fold(toText(expected).trim());
  switch (op) {
    case 'equals':
      return a === e;
    case 'notEquals':
      return a !== e;
    case 'contains':
      return a.includes(e);
    case 'notContains':
      return !a.includes(e);
    case 'matches':
      return new RegExp(toText(expected), opts.ignoreCase ? 'i' : '').test(toText(actual));
    case 'empty':
      return a === '';
    case 'notEmpty':
      return a !== '';
    default:
      return false;
  }
}

export function assertValue(
  actual: unknown,
  op: AssertOp,
  expected?: unknown,
  message?: string,
  opts: CheckOptions = {},
): void {
  if (check(actual, op, expected, opts)) return;
  const exp = op === 'empty' || op === 'notEmpty' ? '' : ` "${toText(expected)}"`;
  let note = opts.ignoreCase && !isCompare(op) ? ' (ignoring case)' : '';
  if (isCompare(op)) {
    const locale = opts.locale ?? 'en-US';
    const bad = [actual, expected].filter((v) => Number.isNaN(parseLocaleNumber(v, locale)));
    note = bad.length
      ? ` (${bad.map((v) => `"${toText(v)}"`).join(' and ')} is not a number in ${locale})`
      : '';
  }
  throw new AssertionFailedError(
    `${message ? `${message}: ` : ''}expected "${toText(actual)}" ${VERB[op]}${exp}${note}`,
    toText(actual),
    expected === undefined ? undefined : toText(expected),
  );
}
