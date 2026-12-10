import type { Locator } from 'playwright';
import type { Surface } from './frame';
import type { ScopeInfo } from './types';

/** Open Lightning modals (record create/edit, quick actions). Topmost = last visible in DOM order. */
export const MODAL_SELECTOR = [
  '.uiModal.open .modal-container',
  'section[role="dialog"].slds-modal.slds-fade-in-open',
  'div.slds-modal.slds-fade-in-open',
].join(', ');

/** Active console sub-tab (workspace tab → selected sub-tab content). */
export const CONSOLE_TAB_SELECTOR = [
  '.oneWorkspace.active .tabContent.active',
  '.oneConsoleTabset .tabContent.active',
].join(', ');

/** Active standard-navigation page; Lightning keeps hidden `.oneContent` copies for cached tabs. */
export const PAGE_SELECTOR = '.oneContent.active, .windowViewMode-normal.active';

/**
 * Resolution scope: topmost open modal → active console sub-tab → active page → body.
 * Only visible containers count, so hidden cached tabs are ignored.
 */
export async function activeScope(page: Surface): Promise<ScopeInfo> {
  const modal = page.locator(MODAL_SELECTOR).filter({ visible: true });
  if ((await modal.count()) > 0) return { kind: 'modal', locator: modal.last() };
  const sub = page.locator(CONSOLE_TAB_SELECTOR).filter({ visible: true });
  if ((await sub.count()) > 0) return { kind: 'consoleTab', locator: sub.last() };
  const active = page.locator(PAGE_SELECTOR).filter({ visible: true });
  if ((await active.count()) > 0) return { kind: 'page', locator: active.first() };
  return { kind: 'page', locator: page.locator('body') };
}

/** Convenience for callers that only need the locator. */
export async function scopeLocator(page: Surface): Promise<Locator> {
  return (await activeScope(page)).locator;
}
