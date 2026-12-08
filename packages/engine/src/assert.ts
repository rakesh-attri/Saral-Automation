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

const VERB: Record<AssertOp, string> = {
  equals: 'to equal',
  notEquals: 'not to equal',
  contains: 'to contain',
  notContains: 'not to contain',
  matches: 'to match',
  empty: 'to be empty',
  notEmpty: 'not to be empty',
};

/** Compares as text (trimmed). `matches` takes a JavaScript regular expression. */
export function check(actual: unknown, op: AssertOp, expected?: unknown): boolean {
  const a = toText(actual).trim();
  const e = toText(expected).trim();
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
      return new RegExp(toText(expected)).test(toText(actual));
    case 'empty':
      return a === '';
    case 'notEmpty':
      return a !== '';
  }
}

export function assertValue(
  actual: unknown,
  op: AssertOp,
  expected?: unknown,
  message?: string,
): void {
  if (check(actual, op, expected)) return;
  const exp = op === 'empty' || op === 'notEmpty' ? '' : ` "${toText(expected)}"`;
  throw new AssertionFailedError(
    `${message ? `${message}: ` : ''}expected "${toText(actual)}" ${VERB[op]}${exp}`,
    toText(actual),
    expected === undefined ? undefined : toText(expected),
  );
}
