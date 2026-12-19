import { describeSmart, type SmartLocator, type SmartScope, type Target } from '@saral/model';

export { describeSmart };
import type { Locator } from 'playwright';
import { containerLocator } from './controls';
import type { Surface } from './frame';
import type { Resolved, StrategyName } from './types';

/**
 * Smart locators (M12a-5): an element no metadata describes, found by what a user or a screen
 * reader names it by (role + accessible name, label, a stable attribute, its own text), inside
 * its labelled container or custom component. The locators are tried in order; the first that
 * matches exactly one visible element wins, and its position is reported (Locator healed when
 * it is not the first).
 */

const css = (s: string) => s.replace(/["\\]/g, '\\$&');

/** The Playwright locator for one Smart locator inside `scope`. */
export function smartLocator(scope: Locator, l: SmartLocator): Locator {
  switch (l.kind) {
    case 'role':
      return scope.getByRole(l.role, { name: l.name, exact: true });
    case 'label':
      return scope.getByLabel(l.value, { exact: true });
    case 'attr':
      return scope.locator(`[${l.name}="${css(l.value)}"]`);
    case 'text':
      return scope.getByText(l.value, { exact: true });
  }
}

/** Where a Smart locator looks: a custom component by its tag, a container, or the page. */
export async function smartScope(
  page: Surface,
  within: SmartScope | undefined,
): Promise<{ kind: Resolved['scope']; locator: Locator }> {
  if (within?.kind === 'component' && within.label) {
    const tag = within.label.replace(/[^a-z0-9_-]/gi, '');
    return { kind: 'page', locator: page.locator(tag).filter({ visible: true }) };
  }
  if (within && within.kind !== 'component')
    return containerLocator(page, {
      kind: within.kind,
      ...(within.label ? { label: within.label } : {}),
    });
  return containerLocator(page, undefined);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Counts each locator's visible matches in the scope once (Test locator, ranking). */
export async function countSmart(
  page: Surface,
  within: SmartScope | undefined,
  list: SmartLocator[],
): Promise<number[]> {
  const scope = await smartScope(page, within);
  return Promise.all(
    list.map((l) =>
      smartLocator(scope.locator, l)
        .filter({ visible: true })
        .count()
        .catch(() => 0),
    ),
  );
}

/** Resolves a Smart locator target, polling until one of its locators matches one element. */
export async function resolveSmart(
  target: Extract<Target, { kind: 'smart' }>,
  page: Surface,
  deadline: number,
  notFound: (tried: StrategyName[], detail: string) => Error,
): Promise<Resolved> {
  for (;;) {
    const scope = await smartScope(page, target.within);
    const counts: number[] = [];
    for (const [i, l] of target.locators.entries()) {
      const vis = smartLocator(scope.locator, l).filter({ visible: true });
      const n = await vis.count().catch(() => 0);
      counts.push(n);
      if (n === 1)
        return {
          locator: vis,
          strategy: 'smartLocator',
          tried: [],
          scope: scope.kind,
          label: target.name,
          field: null,
          subField: null,
          matchedIndex: i,
          matched: describeSmart(l),
        };
    }
    if (Date.now() >= deadline)
      throw notFound(
        ['smartLocator'],
        target.locators.map((l, i) => `${describeSmart(l)}: ${counts[i] ?? 0} matches`).join('; ') +
          (target.within
            ? ` (in the ${target.within.kind}${target.within.label ? ` "${target.within.label}"` : ''})`
            : ''),
      );
    await sleep(250);
  }
}
