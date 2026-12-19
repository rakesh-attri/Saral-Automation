import type { Page } from 'playwright';
import { id15, lightningIdle, type RunContext, type StepExecutor } from '@saral/engine';
import { activeScope, findFrame, poSurface, poUrlMatches } from '@saral/locators';
import type { PageContext, UiPageContextStep } from '@saral/model';
import { openTarget, type UrlTarget } from '../ui-navigate/execute';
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
      // A Visualforce tab in Lightning shows the page in a frame: checked by the frame, not the URL.
      if (/^\/lightning\/(n|r|o)\//.test(path)) return null;
      return p.page ? new RegExp(`/apex/${esc(p.page)}\\b`, 'i').test(path) : /\/apex\//.test(path);
    case 'community':
      return /\/s\//.test(path);
    case 'pageObject':
      return null;
  }
}

/**
 * Where Page Context navigate goes for a page context. Record pages need the record id (from
 * `page.recordId`, default `{RecordId}`), already evaluated.
 */
export function pageTarget(p: PageContext, recordId: string | null): UrlTarget {
  const object = p.object;
  const need = (what: string) =>
    new Error(`Page Context navigate cannot open ${describePage(p)}: ${what}`);
  switch (p.kind) {
    case 'sfRecord':
      if (!object) throw need('no object');
      if ((p.mode ?? 'view') === 'new')
        return { kind: 'new', object, recordType: p.recordType ?? null };
      if (p.mode === 'clone')
        throw need('clone forms open from a record; add the steps that open one');
      if (!recordId) throw need('no record id; set page.recordId');
      return { kind: 'record', object, recordId, mode: p.mode === 'edit' ? 'edit' : 'view' };
    case 'sfList':
      if (!object) throw need('no object');
      return { kind: 'list', object };
    case 'sfHome':
      return object ? { kind: 'objectHome', object } : { kind: 'url', url: '/lightning/page/home' };
    case 'sfApp':
      if (!p.app) throw need('no app');
      return { kind: 'app', app: p.app };
    case 'vf':
      if (!p.page) throw need('no Visualforce page name');
      return { kind: 'url', url: `/apex/${p.page}` };
    case 'community':
    case 'pageObject':
      throw need('no URL rule for this page kind; add a UI Navigate step');
  }
}

/** `ifUrlDiffers`: whether the browser is on a different page than the page context (or record). */
export function urlDiffers(
  p: PageContext,
  url: string,
  modalOpen: boolean,
  recordId: string | null,
): boolean {
  if (urlMatches(p, url, modalOpen) === false) return true;
  if (p.kind === 'sfRecord' && recordId && p.mode !== 'new' && p.mode !== 'clone') {
    const current = RECORD_URL.exec(new URL(url).pathname)?.[2];
    return !current || id15(current) !== id15(recordId);
  }
  return false;
}

const RECORD_PAGE = (p: PageContext) =>
  p.kind === 'sfRecord' && p.mode !== 'new' && p.mode !== 'clone';

/** Page Context navigate: opens the page first when the step asks for it. */
async function navigateIfNeeded(
  step: UiPageContextStep,
  ctx: RunContext,
  page: Page,
): Promise<void> {
  const mode = step.navigate ?? 'never';
  if (mode === 'never') return;
  let recordId: string | null = null;
  if (RECORD_PAGE(step.page)) {
    try {
      recordId = ctx.text(step.page.recordId ?? '{RecordId}').trim() || null;
    } catch (e) {
      // No record id yet: fine while the record is already open; else pageTarget explains.
      ctx.log(`page record: ${(e as Error).message}`);
    }
  }
  if (mode === 'ifUrlDiffers') {
    const modalOpen = (await activeScope(page)).kind === 'modal';
    if (!urlDiffers(step.page, page.url(), modalOpen, recordId)) {
      ctx.log(`already on ${describePage(step.page)}; not navigating`);
      return;
    }
  }
  await openTarget(
    ctx,
    page,
    step.connection,
    pageTarget(step.page, recordId),
    ctx.settings.actionTimeoutMs,
  );
}

/** Sub-tabs of the active console workspace tab: the first is the workspace's own record. */
export const CONSOLE_SUBTABS =
  '.oneWorkspace.active .slds-sub-tabs li.slds-sub-tabs__item a.tabHeader';

/** Console tab: focuses the workspace's primary record or its newest sub-tab. */
async function focusConsoleTab(
  page: Page,
  which: 'primary' | 'subtab',
  ctx: { log(m: string): void },
): Promise<void> {
  const tabs = page.locator(CONSOLE_SUBTABS).filter({ visible: true });
  const n = await tabs.count();
  if (n === 0) {
    // No sub-tabs: the workspace shows its own record.
    if (which === 'subtab') throw new Error('The console workspace tab has no sub-tab');
    return;
  }
  const tab = which === 'primary' ? tabs.first() : tabs.last();
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
    await lightningIdle(page, { timeoutMs: 10_000 });
  }
  ctx.log(`console ${which} tab: ${(await tab.getAttribute('title')) ?? ''}`);
}

/** Waits until the browser shows `p`; true when it already did at the first check. */
async function waitForPage(page: Page, p: PageContext, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (let first = true; ; first = false) {
    const modalOpen = (await activeScope(page)).kind === 'modal';
    if (urlMatches(p, page.url(), modalOpen) !== false) return first;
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
    const urlBefore = page.url();
    await navigateIfNeeded(step, ctx, page);
    if (step.page.consoleTab) await focusConsoleTab(page, step.page.consoleTab, ctx);
    const already =
      (await waitForPage(page, step.page, ctx.settings.actionTimeoutMs)) &&
      ctx.recorderStep &&
      page.url() === urlBefore &&
      !step.page.consoleTab;
    if (step.page.kind === 'pageObject' && step.page.pageObject) {
      // Page object page: its URL rule, and its frame when it lives in one.
      const po = await ctx.pageObject(step.page.pageObject.path);
      const deadline = Date.now() + ctx.settings.actionTimeoutMs;
      while (!poUrlMatches(po, page)) {
        if (Date.now() > deadline)
          throw new Error(
            `Expected page object ${po.name} (URL ${po.url ?? ''}) but the browser is on ${new URL(page.url()).pathname}`,
          );
        await new Promise((r) => setTimeout(r, 250));
      }
      if (po.frame) await poSurface(page, po, Math.max(1000, deadline - Date.now()));
    }
    if (
      step.page.kind === 'vf' &&
      step.page.page &&
      /^\/lightning\//.test(new URL(page.url()).pathname)
    )
      await findFrame(page, { url: `/apex/${step.page.page}` }, ctx.settings.actionTimeoutMs);
    const rec = RECORD_URL.exec(new URL(page.url()).pathname);
    if (rec?.[2]) ctx.setVar('RecordId', rec[2]);
    // Save & Run in the Saral Recorder, already on the page, nothing navigated: the step's own
    // waits cover Lightning idle (one idle wait per Save & Run instead of two; M12a-5).
    if (!already) await lightningIdle(page, { timeoutMs: 15_000, signal: ctx.stepSignal });
    const prev = ctx.pageContext;
    ctx.pageContext = step.page;
    try {
      const { results, failed, control } = await ctx.runSteps(step.steps);
      return { children: results, failed, ...(control ? { control } : {}) };
    } finally {
      ctx.pageContext = prev;
    }
  },
};
