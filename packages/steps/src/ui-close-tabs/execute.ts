import { lightningIdle, type StepExecutor } from '@saral/engine';
import type { UiCloseTabsStep } from '@saral/model';
import { describe, schema } from './schema';

/** Close buttons of the console's workspace tabs (top tab bar). */
const WORKSPACE_CLOSE = '.tabsetHeader li.oneConsoleTabItem button[title^="Close "]';
/** Sub-tabs of the active workspace tab, except the first (the workspace's own record). */
const SUBTAB_CLOSE =
  '.oneWorkspace.active .slds-sub-tabs li.slds-sub-tabs__item:not(:first-child) button[title^="Close "]';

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
      const visible = buttons.filter({ visible: true });
      if ((await visible.count()) === 0) break;
      await visible.last().click({ timeout: 10_000 });
      closed++;
      await lightningIdle(page, { timeoutMs: 5000 });
    }
    ctx.log(`closed ${closed} console tab${closed === 1 ? '' : 's'}`);
    return { output: closed };
  },
};
