import type { AssertOp, Interaction, PageContext, UiActionStep } from '@saral/model';
import { describePage } from '../StepTree';

/** Plain words for the assert operators (YAML keeps the operator ids). */
export const ASSERT_OP_LABEL: Record<AssertOp, string> = {
  equals: 'equals',
  contains: 'contains',
  matches: 'matches pattern',
  notEquals: 'does not equal',
  notContains: 'does not contain',
  empty: 'is empty',
  notEmpty: 'is not empty',
  lessThan: 'is less than',
  lessOrEqual: 'is at most',
  greaterThan: 'is greater than',
  greaterOrEqual: 'is at least',
};

/** The actions shown as segmented buttons, most used first; the rest go under *More*. */
const PRIMARY: Interaction[] = ['set', 'select', 'assert', 'click', 'clear', 'read'];
export const PRIMARY_COUNT = 4;

/** Splits the offered interactions into the segmented buttons and the *More* list. */
export function splitActions(
  offered: Interaction[],
  current: Interaction,
): { primary: Interaction[]; more: Interaction[] } {
  const all = offered.includes(current) ? offered : [current, ...offered];
  const primary = PRIMARY.filter((i) => all.includes(i)).slice(0, PRIMARY_COUNT);
  for (const i of all) if (primary.length < PRIMARY_COUNT && !primary.includes(i)) primary.push(i);
  return { primary, more: all.filter((i) => !primary.includes(i)) };
}

const waitsText = (w: UiActionStep['waits']): string => {
  const modes = [w.before, w.after];
  const base = modes.every((m) => m === 'auto')
    ? 'auto waits'
    : modes.every((m) => m === 'none')
      ? 'no waits'
      : 'custom waits';
  return w.timeoutMs !== 30000 ? `${base}, ${Math.round(w.timeoutMs / 1000)} s timeout` : base;
};

/**
 * One-line summary of the step card's *Advanced* part: page, waits and behaviour, for example
 * `Lead · New · auto waits · stop on error`.
 */
export function advancedSummary(step: UiActionStep, page: PageContext | null): string {
  const o = step.options;
  const parts = [
    page ? describePage(page) : null,
    waitsText(step.waits),
    o.continueOnFail ? 'continue on error' : 'stop on error',
    o.disabled ? 'disabled' : null,
    o.screenshot === 'always' || o.screenshot === 'beforeAfter' ? 'screenshots' : null,
  ];
  return parts.filter(Boolean).join(' · ');
}
