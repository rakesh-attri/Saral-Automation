import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import type { BrowserName, BrowserPermissions } from '@saral/model';
import { launchPersistent } from './browser';

const BROWSERS = ['chromium', 'chrome', 'edge', 'firefox'] as const;

/** Launches, or skips the test when this browser is not installed here. */
async function launch(
  name: BrowserName,
  skip: (msg: string) => void,
  permissions?: Partial<BrowserPermissions>,
): Promise<BrowserContext | null> {
  const dir = await mkdtemp(join(tmpdir(), `saral-${name}-`));
  try {
    return await launchPersistent({
      userDataDir: dir,
      browser: name,
      headless: true,
      ...(permissions ? { extras: { permissions } } : {}),
    });
  } catch (e) {
    if (/is not installed/.test((e as Error).message)) {
      skip((e as Error).message);
      return null;
    }
    throw e;
  }
}

/** A secure page (notifications need https), served by a route instead of the network. */
async function securePage(ctx: BrowserContext): Promise<Page> {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.route('https://saral.test/**', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<h1>ready</h1>' }),
  );
  await page.goto('https://saral.test/');
  return page;
}

/** What the page sees: permission, query state, and how a request ends (`pending` = a prompt). */
function notificationState(page: Page) {
  return page.evaluate(async () => {
    const query = await navigator.permissions
      .query({ name: 'notifications' as PermissionName })
      .then(
        (s) => s.state,
        () => 'unsupported',
      );
    if (typeof Notification === 'undefined')
      return { permission: 'unavailable', request: 'unavailable', query };
    const request = await Promise.race([
      Notification.requestPermission(),
      new Promise<string>((r) => setTimeout(() => r('pending'), 3000)),
    ]);
    return { permission: Notification.permission, request, query };
  });
}

// Integration: real headless launches. A browser that is not installed on this machine is reported, not failed.
describe('browser launches', () => {
  for (const name of BROWSERS) {
    it(`launches ${name} headless with a persistent profile`, async (t) => {
      const ctx = await launch(name, (m) => t.skip(m));
      if (!ctx) return;
      try {
        const page = ctx.pages()[0] ?? (await ctx.newPage());
        await page.setContent('<h1>ready</h1>');
        expect(await page.textContent('h1')).toBe('ready');
        const ua = await page.evaluate(() => navigator.userAgent);
        if (name === 'firefox') expect(ua).toMatch(/Firefox/);
        if (name === 'edge') expect(ua).toMatch(/Edg\//);
      } finally {
        await ctx.close();
      }
    }, 120_000);
  }
});

describe('Browser permissions', () => {
  for (const name of BROWSERS) {
    it(`${name}: notifications are blocked by default, with no prompt`, async (t) => {
      const ctx = await launch(name, (m) => t.skip(m));
      if (!ctx) return;
      try {
        const s = await notificationState(await securePage(ctx));
        // Chromium's --disable-notifications and Firefox's dom.webnotifications.enabled = false
        // remove the Notification API, so the page has nothing to ask with. Otherwise a request
        // must end at once as denied: 'pending' would mean the browser is showing its prompt.
        if (s.permission === 'unavailable') expect(s.request).toBe('unavailable');
        else {
          expect(s.permission).toBe('denied');
          expect(s.request).toBe('denied');
        }
        // The headless shell (bundled Chromium, headless) does not read profile settings.
        if (name !== 'chromium' && s.query !== 'unsupported') expect(s.query).toBe('denied');
      } finally {
        await ctx.close();
      }
    }, 120_000);

    it(`${name}: Allow grants notifications, Ask leaves the browser's prompt`, async (t) => {
      // Bundled Chromium runs headless as the headless shell, which always denies notifications.
      if (name !== 'chromium') {
        const allow = await launch(name, (m) => t.skip(m), { notifications: 'allow' });
        if (!allow) return;
        try {
          const s = await notificationState(await securePage(allow));
          expect(s.permission).toBe('granted');
        } finally {
          await allow.close();
        }
      }
      if (name === 'firefox') return; // headless Firefox reports Ask as denied
      const ask = await launch(name, (m) => t.skip(m), { notifications: 'ask' });
      if (!ask) return;
      try {
        const page = await securePage(ask);
        expect(
          await page.evaluate(() =>
            navigator.permissions
              .query({ name: 'notifications' as PermissionName })
              .then((s) => s.state),
          ),
        ).toBe('prompt');
      } finally {
        await ask.close();
      }
    }, 120_000);
  }
});

describe('SARAL_DEBUG_PORT test hook (K07)', () => {
  it('browsers launched at the same time each get their own debug port', async () => {
    const before = process.env['SARAL_DEBUG_PORT'];
    process.env['SARAL_DEBUG_PORT'] = '9481';
    const contexts: BrowserContext[] = [];
    try {
      const dirs = await Promise.all([0, 1].map(() => mkdtemp(join(tmpdir(), 'saral-port-'))));
      contexts.push(
        ...(await Promise.all(
          dirs.map((d) =>
            launchPersistent({ userDataDir: d, browser: 'chromium', headless: true }),
          ),
        )),
      );
      const ports = await Promise.all(
        [9481, 9482].map((p) =>
          fetch(`http://127.0.0.1:${p}/json/version`).then(
            (r) => r.ok,
            () => false,
          ),
        ),
      );
      expect(ports).toEqual([true, true]);
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
      if (before === undefined) delete process.env['SARAL_DEBUG_PORT'];
      else process.env['SARAL_DEBUG_PORT'] = before;
    }
  }, 120_000);
});
