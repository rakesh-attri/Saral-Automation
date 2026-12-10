import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  autoWait,
  lightningIdle,
  pendingLightningRequests,
  runWait,
  trackLightning,
} from './waits';

// Each test gets its own context and page, closed afterwards, and every delayed page action is
// tracked and awaited, so nothing from one test can fire into the next. Launch gets a generous hook
// timeout: under a full parallel `vitest run` many workers start Chromium at once.
let browser: Browser;
let context: BrowserContext;
let page: Page;
let pending: Promise<unknown>[] = [];

/** Runs `fn` against this test's page after `ms`; awaited in afterEach. */
function later(ms: number, fn: (p: Page) => Promise<unknown>): void {
  const p = page;
  pending.push(new Promise((r) => setTimeout(r, ms)).then(() => fn(p)).catch(() => undefined));
}

beforeAll(async () => {
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
}, 60_000);
afterEach(async () => {
  await Promise.all(pending);
  pending = [];
  await context?.close();
});
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
  // Slow fake Aura endpoint on a routed origin.
  await page.route('https://sf.test/**', async (route) => {
    if (route.request().url().includes('/aura')) await new Promise((r) => setTimeout(r, 600));
    await route.fulfill({
      body: '<html><body><div id="x">ok</div></body></html>',
      contentType: 'text/html',
    });
  });
  await page.goto('https://sf.test/lightning/page/home');
  trackLightning(page);
});

describe('lightningIdle', () => {
  it('waits for pending /aura requests', async () => {
    await page.evaluate(() => void fetch('/aura?r=1'));
    await expect.poll(() => pendingLightningRequests(page)).toBe(1);
    const t0 = Date.now();
    expect(await lightningIdle(page, { quietMs: 100 })).toBe(true);
    expect(Date.now() - t0).toBeGreaterThan(300);
    expect(pendingLightningRequests(page)).toBe(0);
  });

  it('waits for visible spinners and gives up (false) at the timeout', async () => {
    await page.setContent('<div class="slds-spinner" id="s">…</div>');
    expect(await lightningIdle(page, { timeoutMs: 400, quietMs: 0 })).toBe(false);
    later(200, (p) => p.evaluate(() => document.getElementById('s')?.remove()));
    expect(await lightningIdle(page, { timeoutMs: 3000, quietMs: 0 })).toBe(true);
  });

  it('ignores hidden spinners', async () => {
    await page.setContent('<div class="slds-spinner" style="display:none"></div>');
    expect(await lightningIdle(page, { timeoutMs: 1000, quietMs: 0 })).toBe(true);
  });
});

describe('autoWait', () => {
  it('waits until the element is visible, enabled and stops moving', async () => {
    await page.setContent(
      '<button id="b" disabled style="display:none;position:absolute;left:0">Go</button>',
    );
    later(100, (p) =>
      p.evaluate(() => {
        const b = document.getElementById('b') as HTMLButtonElement;
        b.style.display = 'block';
        let x = 0;
        const t = setInterval(() => {
          b.style.left = `${(x += 10)}px`;
          if (x >= 100) {
            clearInterval(t);
            (b as HTMLButtonElement).disabled = false;
          }
        }, 20);
      }),
    );
    await autoWait(page.locator('#b'), { timeoutMs: 5000 });
    expect(await page.locator('#b').isEnabled()).toBe(true);
    expect(await page.locator('#b').evaluate((b) => (b as HTMLElement).style.left)).toBe('100px');
  });

  it('fails when the element never becomes enabled', async () => {
    await page.setContent('<button id="b" disabled>Go</button>');
    await expect(autoWait(page.locator('#b'), { timeoutMs: 400 })).rejects.toThrow(/not enabled/);
  });
});

describe('runWait', () => {
  it('handles none, sleep, text and element waits', async () => {
    await runWait(page, { mode: 'none', timeoutMs: 100 });
    const t0 = Date.now();
    await runWait(page, { mode: 'sleep', custom: { kind: 'sleep', ms: 150 }, timeoutMs: 1000 });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
    await page.setContent('<label for="i">First Name</label><input id="i">');
    later(100, (p) => p.evaluate(() => document.body.append('Saved!')));
    await runWait(page, {
      mode: 'custom',
      custom: { kind: 'text', value: '{w}' },
      timeoutMs: 2000,
      text: () => 'Saved!',
    });
    await runWait(page, {
      mode: 'custom',
      custom: { kind: 'element', value: 'First Name' },
      timeoutMs: 2000,
    });
    await expect(
      runWait(page, { mode: 'text', custom: { kind: 'text', value: 'Never' }, timeoutMs: 200 }),
    ).rejects.toThrow();
  });
});
