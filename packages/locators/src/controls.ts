import type { ControlContainer, ControlRole, Target } from '@saral/model';
import type { Locator } from 'playwright';
import type { Surface } from './frame';
import { MODAL_SELECTOR, activeScope } from './scope';
import type { Resolved, StrategyName } from './types';

/**
 * Salesforce controls (M12a-5): controls of the standard Salesforce UI found by role and
 * accessible name inside their labelled container. The containers are SLDS / Lightning patterns;
 * the control itself is never found by a selector.
 */

/** "We hit a snag": the error dialog Lightning opens over a record form after a failed save. */
export const ERROR_DIALOG_SELECTOR =
  '[role="dialog"]:has(records-record-edit-error), .forceFormPageError, .pageLevelErrors';
export const TOAST_SELECTOR = '.forceToastMessage, .slds-notify_toast';
export const CARD_SELECTOR = 'article.slds-card, lightning-card';
export const SECTION_SELECTOR =
  '.slds-section, records-record-layout-section, flexipage-field-section2';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The container a control lives in: the last visible one (topmost dialog, newest toast). */
export async function containerLocator(
  page: Surface,
  within: ControlContainer | undefined,
): Promise<{ kind: Resolved['scope']; locator: Locator }> {
  if (!within) {
    const s = await activeScope(page);
    return { kind: s.kind, locator: s.locator };
  }
  const label = within.label;
  switch (within.kind) {
    case 'errorDialog':
      return {
        kind: 'modal',
        locator: page.locator(ERROR_DIALOG_SELECTOR).filter({ visible: true }).last(),
      };
    case 'toast':
      return {
        kind: 'page',
        locator: page.locator(TOAST_SELECTOR).filter({ visible: true }).last(),
      };
    case 'modal': {
      const all = page.locator(MODAL_SELECTOR).filter({ visible: true });
      return {
        kind: 'modal',
        locator: label
          ? all.filter({ has: page.locator('h2, .slds-modal__title', { hasText: label }) }).last()
          : all.last(),
      };
    }
    case 'card':
    case 'section': {
      const scope = await activeScope(page);
      const sel = within.kind === 'card' ? CARD_SELECTOR : SECTION_SELECTOR;
      const title =
        within.kind === 'card'
          ? '.slds-card__header-title, h2'
          : '.slds-section__title, h3, .slds-section__title-action';
      const all = scope.locator.locator(sel);
      return {
        kind: scope.kind,
        locator: label ? all.filter({ has: page.locator(title, { hasText: label }) }) : all,
      };
    }
  }
}

/** Candidates for a control in its container: role + name, then the label (inputs). */
export function controlCandidates(
  container: Locator,
  role: ControlRole,
  name: string,
): [StrategyName, Locator][] {
  const out: [StrategyName, Locator][] = [
    ['controlRole', container.getByRole(role, { name, exact: true })],
  ];
  if (['textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'listbox'].includes(role))
    out.push(['controlLabel', container.getByLabel(name, { exact: true })]);
  // Buttons and links whose accessible name comes from a title or assistive text only.
  if (role === 'button' || role === 'link')
    out.push(['controlLabel', container.getByTitle(name, { exact: true })]);
  return out;
}

/** Resolves a Salesforce control, polling until exactly one visible element matches. */
export async function resolveControl(
  target: Extract<Target, { kind: 'sfControl' }>,
  page: Surface,
  deadline: number,
  notFound: (tried: StrategyName[], detail: string) => Error,
): Promise<Resolved> {
  for (;;) {
    const c = await containerLocator(page, target.within);
    const tried: StrategyName[] = [];
    for (const [name, loc] of controlCandidates(c.locator, target.role, target.name)) {
      const vis = loc.filter({ visible: true });
      if ((await vis.count().catch(() => 0)) === 1)
        return {
          locator: vis,
          strategy: name,
          tried,
          scope: c.kind,
          label: target.name,
          field: null,
          subField: null,
        };
      if (!tried.includes(name)) tried.push(name);
    }
    if (Date.now() >= deadline)
      throw notFound(
        tried,
        target.within
          ? `not found in the ${target.within.kind}${target.within.label ? ` "${target.within.label}"` : ''}`
          : 'not found on the page',
      );
    await sleep(250);
  }
}
