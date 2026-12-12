import { lightningIdle, type StepExecutor } from '@saral/engine';
import type { UiCloseTabsStep } from '@saral/model';
import type { Page } from 'playwright';
import { describe, schema } from './schema';

/** Close buttons of the console's workspace tabs (top tab bar). */
const WORKSPACE_CLOSE = '.tabsetHeader li.oneConsoleTabItem button[title^="Close "]';
/** Sub-tabs of the active workspace tab, except the first (the workspace's own record). */
const SUBTAB_CLOSE =
  '.oneWorkspace.active .slds-sub-tabs li.slds-sub-tabs__item:not(:first-child) button[title^="Close "]';
const TAB_BARS = '.tabsetHeader, .oneWorkspace.active .slds-sub-tabs';

/**
 * Waits until the console tab bars stop changing (no DOM change for `quietMs`). Closing a tab
 * makes the console re-render its tab bar for a few seconds while the next tab loads; a click in
 * that time lands on a button that is about to be replaced. Lightning idle does not cover it:
 * it is DOM work, not a request.
 */
async function tabBarsSettled(page: Page, quietMs = 600, timeoutMs = 15_000): Promise<void> {
  await page
    .evaluate(
      ({ sel, quiet, timeout }) =>
        new Promise<void>((done) => {
          const bars = [...document.querySelectorAll(sel)];
          if (!bars.length) return done();
          let timer = setTimeout(finish, quiet);
          const stop = setTimeout(finish, timeout);
          const o = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(finish, quiet);
          });
          for (const b of bars)
            o.observe(b, { subtree: true, childList: true, attributes: true, characterData: true });
          function finish() {
            o.disconnect();
            clearTimeout(timer);
            clearTimeout(stop);
            done();
          }
        }),
      { sel: TAB_BARS, quiet: quietMs, timeout: timeoutMs },
    )
    .catch(() => undefined);
}

/**
 * Close Console Tabs: closes every workspace tab (a clean console for the next test) or the
 * sub-tabs of the active one. Output: how many tabs it closed.
 */
export const uiCloseTabs: StepExecutor<UiCloseTabsStep> = {
  type: 'ui.closeTabs',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.useConnection(step.connection);
    const buttons = page.locator(step.scope === 'all' ? WORKSPACE_CLOSE : SUBTAB_CLOSE);
    let closed = 0;
    for (let guard = 0; guard < 100; guard++) {
      await tabBarsSettled(page);
      const visible = buttons.filter({ visible: true });
      const before = await visible.count();
      if (before === 0) break;
      await visible.last().click({ timeout: 10_000 });
      closed++;
      // The tab is gone once the count drops; then let the bar finish re-rendering.
      await page
        .waitForFunction(
          ({ sel, n }) =>
            [...document.querySelectorAll(sel)].filter((b) => (b as HTMLElement).offsetParent)
              .length < n,
          { sel: step.scope === 'all' ? WORKSPACE_CLOSE : SUBTAB_CLOSE, n: before },
          { timeout: 10_000 },
        )
        .catch(() => undefined);
      await lightningIdle(page, { timeoutMs: 5000 });
    }
    ctx.log(`closed ${closed} console tab${closed === 1 ? '' : 's'}`);
    return { output: closed };
  },
};
