import type { Page } from 'playwright';

/**
 * Records every Lightning toast the page shows into `window.__saralToasts`, so a Page Message
 * step still sees a toast that closed while earlier steps waited (a save's toast is up for a few
 * seconds only). Runs in the page; must stay self-contained.
 */
const TOAST_RECORDER = `(() => {
  if (window.__saralToasts) return;
  const seen = (window.__saralToasts = []);
  const texts = new WeakMap();
  const scan = () => {
    for (const el of document.querySelectorAll('.forceToastMessage, .slds-notify_toast, .slds-notify--toast')) {
      const raw = el.innerText || '';
      if (!raw.trim() || texts.get(el) === raw) continue;
      texts.set(el, raw);
      // Without the screen reader text ("Success notification.") and the close button.
      const c = el.cloneNode(true);
      for (const x of c.querySelectorAll('.slds-assistive-text, .assistiveText, button')) x.remove();
      const t = (c.textContent || '').replace(/\\s+/g, ' ').trim();
      if (t) seen.push(t);
    }
  };
  const start = () =>
    new MutationObserver(scan).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start);
})();`;

const tracked = new WeakSet<Page>();

/** Starts recording toasts on the page (now and after navigations). Idempotent, best effort. */
export function trackToasts(page: Page): void {
  if (tracked.has(page) || typeof page.addInitScript !== 'function') return;
  tracked.add(page);
  void page.addInitScript({ content: TOAST_RECORDER }).catch(() => undefined);
  void page.evaluate(TOAST_RECORDER).catch(() => undefined);
}

/** Toast texts recorded since the last call (and clears them). */
export async function takeToasts(page: Page): Promise<string[]> {
  return page
    .evaluate(() => {
      const w = window as unknown as { __saralToasts?: string[] };
      return w.__saralToasts ? w.__saralToasts.splice(0) : [];
    })
    .catch(() => []);
}

/** Toast texts recorded since the last `takeToasts`, without clearing them. */
export async function peekToasts(page: Page): Promise<string[]> {
  return page
    .evaluate(() => {
      const w = window as unknown as { __saralToasts?: string[] };
      return w.__saralToasts ? w.__saralToasts.slice() : [];
    })
    .catch(() => []);
}
