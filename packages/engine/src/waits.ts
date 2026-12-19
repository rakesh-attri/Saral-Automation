import type { Locator, Page, Request } from 'playwright';
import type { CustomWait, WaitMode } from '@saral/model';
import { trackToasts } from './toasts';

/** Requests that mean Lightning is still working. */
export const LIGHTNING_XHR = /\/(aura|webruntime)\b/;
const SPINNERS =
  'lightning-spinner, .slds-spinner_container:not(.slds-hide), .slds-spinner, .forceListViewManagerSpinner';

interface Tracker {
  pending: Set<Request>;
  lastActivity: number;
}
const trackers = new WeakMap<Page, Tracker>();

/** Starts counting in-flight `/aura` and `/webruntime` requests on the page. Idempotent. */
export function trackLightning(page: Page): void {
  if (trackers.has(page)) return;
  trackToasts(page);
  const t: Tracker = { pending: new Set(), lastActivity: Date.now() };
  trackers.set(page, t);
  const done = (r: Request) => {
    if (t.pending.delete(r)) t.lastActivity = Date.now();
  };
  page.on('request', (r) => {
    if (!LIGHTNING_XHR.test(r.url())) return;
    t.pending.add(r);
    t.lastActivity = Date.now();
  });
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) t.lastActivity = Date.now();
  });
}

export function pendingLightningRequests(page: Page): number {
  return trackers.get(page)?.pending.size ?? 0;
}

export interface IdleOptions {
  timeoutMs?: number;
  /** No Lightning traffic for this long counts as idle. Default 300 ms. */
  quietMs?: number;
  pollMs?: number;
  /** Ends the wait early (Stop; M12a-5). */
  signal?: AbortSignal | undefined;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Aura's own queue, when the page exposes it. */
async function auraBusy(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped Aura global
      const a = (globalThis as any).$A;
      const cs = a?.clientService;
      if (!cs) return false;
      if (typeof cs.inFlightXHRs === 'function') return Number(cs.inFlightXHRs()) > 0;
      return false;
    })
    .catch(() => false);
}

/**
 * Waits for "Lightning idle": no visible spinner, no pending `/aura` or `/webruntime` request for
 * `quietMs`, and Aura's queue empty. Best effort: returns false on timeout instead of throwing
 * (background polling must not fail a step).
 */
export async function lightningIdle(page: Page, opts: IdleOptions = {}): Promise<boolean> {
  trackLightning(page);
  const quiet = opts.quietMs ?? 300;
  const poll = opts.pollMs ?? 100;
  const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
  const t = trackers.get(page);
  if (!t) return true;
  while (Date.now() < deadline) {
    if (page.isClosed() || opts.signal?.aborted) return true;
    const quietFor = Date.now() - t.lastActivity;
    if (t.pending.size === 0 && quietFor >= quiet) {
      const spinners = await page
        .locator(SPINNERS)
        .filter({ visible: true })
        .count()
        .catch(() => 0);
      if (spinners === 0 && !(await auraBusy(page))) return true;
    }
    await sleep(poll);
  }
  return false;
}

/** attached + visible + enabled + stable (same bounding box on two consecutive polls). */
export async function autoWait(
  locator: Locator,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<void> {
  const timeout = opts.timeoutMs ?? 30_000;
  const poll = opts.pollMs ?? 100;
  const deadline = Date.now() + timeout;
  await locator.waitFor({ state: 'visible', timeout });
  let last: string | null = null;
  for (;;) {
    const left = Math.max(1, deadline - Date.now());
    const enabled = await locator.isEnabled({ timeout: Math.max(left, 1000) }).catch(() => false);
    const box = await locator.boundingBox({ timeout: Math.max(left, 1000) }).catch(() => null);
    const key = box
      ? `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`
      : null;
    if (enabled && key !== null && key === last) return;
    last = key;
    if (Date.now() >= deadline)
      throw new Error(`Element not ${enabled ? 'stable' : 'enabled'} after ${timeout} ms`);
    await sleep(poll);
  }
}

export interface WaitRequest {
  mode: WaitMode;
  custom?: CustomWait | undefined;
  timeoutMs: number;
  pollMs?: number;
  /** Evaluates expressions in custom wait values. */
  text?: (expr: string) => string;
  /** Ends the wait early (Stop; M12a-5). */
  signal?: AbortSignal | undefined;
}

/**
 * Page-level part of a before/after wait. `auto` = Lightning idle (the element part of auto wait
 * is done by the executor once it has resolved the target).
 */
export async function runWait(page: Page | undefined, w: WaitRequest): Promise<void> {
  const mode = w.mode === 'custom' ? (w.custom?.kind ?? 'lightningIdle') : w.mode;
  const value =
    w.custom?.value !== undefined ? (w.text ? w.text(w.custom.value) : w.custom.value) : undefined;
  if (mode === 'none') return;
  if (mode === 'sleep') {
    await sleep(w.custom?.ms ?? 1000);
    return;
  }
  if (!page) return;
  const idle = {
    timeoutMs: Math.min(w.timeoutMs, 15_000),
    ...(w.pollMs ? { pollMs: w.pollMs } : {}),
    signal: w.signal,
  };
  switch (mode) {
    case 'auto':
    case 'lightningIdle':
      await lightningIdle(page, idle);
      return;
    case 'pageLoad':
      await page.waitForLoadState('load', { timeout: w.timeoutMs });
      await lightningIdle(page, idle);
      return;
    case 'text':
    case 'element': {
      if (!value) throw new Error(`Wait for ${mode} needs a value`);
      const loc =
        mode === 'text'
          ? page.getByText(value)
          : page
              .getByLabel(value, { exact: true })
              .or(page.getByRole('button', { name: value, exact: true }));
      await loc
        .filter({ visible: true })
        .first()
        .waitFor({ state: 'visible', timeout: w.timeoutMs });
      return;
    }
  }
}
