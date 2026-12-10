import type { Page } from 'playwright';
import { lightningIdle, type StepExecutor } from '@saral/engine';
import { activeScope } from '@saral/locators';
import type { PageContext, UiPageContextStep } from '@saral/model';
import { describe, describePage, schema } from './schema';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const RECORD_URL = /\/lightning\/r\/(?:(\w+)\/)?([a-zA-Z0-9]{15,18})\/(view|edit)/;

/**
 * Whether the URL (plus an open modal for new/clone forms) matches the page context. `null` means
 * "no URL rule" (page objects): any page matches.
 */
export function urlMatches(p: PageContext, url: string, modalOpen: boolean): boolean | null {
  const path = new URL(url).pathname;
  const obj = p.object ? esc(p.object) : '\\w+';
  switch (p.kind) {
    case 'sfRecord':
      switch (p.mode ?? 'view') {
        case 'new':
          return new RegExp(`/lightning/o/${obj}/new`, 'i').test(path) || modalOpen;
        case 'clone':
          return /\/clone\b/.test(path) || modalOpen;
        case 'edit':
          return (
            new RegExp(`/lightning/r/(${obj}/)?\\w{15,18}/(edit|view)`, 'i').test(path) || modalOpen
          );
        case 'view':
          return new RegExp(`/lightning/r/(${obj}/)?\\w{15,18}/view`, 'i').test(path);
      }
      return false;
    case 'sfList':
      return new RegExp(`/lightning/o/${obj}/list`, 'i').test(path);
    case 'sfHome':
      return p.object
        ? new RegExp(`/lightning/o/${obj}/home`, 'i').test(path)
        : /\/lightning\/page\/home/.test(path);
    case 'sfApp':
      return /\/lightning\//.test(path);
    case 'vf':
      return p.page ? new RegExp(`/apex/${esc(p.page)}\\b`, 'i').test(path) : /\/apex\//.test(path);
    case 'community':
      return /\/s\//.test(path);
    case 'pageObject':
      return null;
  }
}

async function waitForPage(page: Page, p: PageContext, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const modalOpen = (await activeScope(page)).kind === 'modal';
    if (urlMatches(p, page.url(), modalOpen) !== false) return;
    if (Date.now() > deadline)
      throw new Error(
        `Expected the ${describePage(p)} page but the browser is on ${new URL(page.url()).pathname}`,
      );
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Sets the page context for its children after checking the browser is on that page. */
export const uiPageContext: StepExecutor<UiPageContextStep> = {
  type: 'ui.pageContext',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.useConnection(step.connection);
    await waitForPage(page, step.page, ctx.settings.actionTimeoutMs);
    const rec = RECORD_URL.exec(new URL(page.url()).pathname);
    if (rec?.[2]) ctx.setVar('RecordId', rec[2]);
    await lightningIdle(page, { timeoutMs: 15_000 });
    const prev = ctx.pageContext;
    ctx.pageContext = step.page;
    try {
      const { results, failed } = await ctx.runSteps(step.steps);
      return { children: results, failed };
    } finally {
      ctx.pageContext = prev;
    }
  },
};
