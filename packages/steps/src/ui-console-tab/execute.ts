import { lightningIdle, type StepExecutor } from '@saral/engine';
import type { UiConsoleTabStep } from '@saral/model';
import type { Locator, Page } from 'playwright';
import { describe, schema } from './schema';

const ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** Workspace tabs (top bar) and the sub-tabs of the active workspace tab. */
export const WORKSPACE_TABS = '.tabsetHeader li.oneConsoleTabItem';
export const SUB_TABS = '.oneWorkspace.active .slds-sub-tabs li.slds-sub-tabs__item';

/** Tab items whose title starts with `label` (console titles read "Name | Object"). */
export function tabItems(page: Page, subtab: boolean, label: string): Locator {
  const items = page.locator(subtab ? SUB_TABS : WORKSPACE_TABS).filter({ visible: true });
  return items.filter({
    has: page.locator(`a[role="tab"][title^="${label.replace(/["\\]/g, '\\$&')}"]`),
  });
}

/** Workspace path of the active workspace tab's record, for opening a sub-tab under it. */
function workspacePath(page: Page): string {
  const u = new URL(page.url());
  return u.searchParams.get('ws') ?? u.pathname;
}

/**
 * Console Tab: opens a record in a workspace tab (or a sub-tab of the active one), or switches
 * to / closes a tab by its label. Output: the active tab's label.
 */
export const uiConsoleTab: StepExecutor<UiConsoleTabStep> = {
  type: 'ui.consoleTab',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.useConnection(step.connection);
    const timeout = step.waits.timeoutMs;
    if (step.action === 'open') {
      const id = ctx.text(step.record ?? '').trim();
      if (!ID.test(id)) throw new Error(`"${id}" is not a Salesforce record id`);
      const target = new URL(`/lightning/r/${id}/view`, page.url());
      if (step.subtab) target.searchParams.set('ws', workspacePath(page));
      ctx.log(`open ${step.subtab ? 'sub-tab' : 'tab'} ${target.pathname}${target.search}`);
      await page.goto(target.toString(), { timeout, waitUntil: 'domcontentloaded' });
      await lightningIdle(page, { timeoutMs: timeout });
      if (step.label) {
        const label = ctx.text(step.label);
        await tabItems(page, step.subtab, label).first().waitFor({ timeout });
      }
    } else {
      const label = ctx.text(step.label ?? '');
      const item = tabItems(page, step.subtab, label);
      await item.first().waitFor({ timeout });
      if ((await item.count()) > 1)
        ctx.log(`${await item.count()} tabs match "${label}"; using the first`);
      if (step.action === 'switch') {
        await item.first().locator('a[role="tab"]').first().click({ timeout });
      } else {
        const before = await page.locator(step.subtab ? SUB_TABS : WORKSPACE_TABS).count();
        await item.first().locator('button[title^="Close "]').first().click({ timeout });
        await page
          .waitForFunction(
            ({ sel, n }) => document.querySelectorAll(sel).length < n,
            { sel: step.subtab ? SUB_TABS : WORKSPACE_TABS, n: before },
            { timeout },
          )
          .catch(() => ctx.log('the tab count did not drop'));
      }
      await lightningIdle(page, { timeoutMs: timeout });
    }
    const active = await page
      .locator(`${step.subtab ? SUB_TABS : WORKSPACE_TABS} a[role="tab"][aria-selected="true"]`)
      .first()
      .getAttribute('title', { timeout: 2000 })
      .catch(() => null);
    ctx.log(`active ${step.subtab ? 'sub-tab' : 'tab'}: ${active ?? '-'}`);
    return { output: active ?? '' };
  },
};
