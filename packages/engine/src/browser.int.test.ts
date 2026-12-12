import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { launchPersistent } from './browser';

// Integration: real headless launches. A browser that is not installed on this machine is reported, not failed.
describe('browser launches', () => {
  for (const name of ['chromium', 'chrome', 'edge', 'firefox'] as const) {
    it(`launches ${name} headless with a persistent profile`, async (t) => {
      const dir = await mkdtemp(join(tmpdir(), `saral-${name}-`));
      let ctx: Awaited<ReturnType<typeof launchPersistent>>;
      try {
        ctx = await launchPersistent({ userDataDir: dir, browser: name, headless: true });
      } catch (e) {
        if (/is not installed/.test((e as Error).message)) return t.skip((e as Error).message);
        throw e;
      }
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
