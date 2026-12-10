import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox } from 'playwright';
import { describe, expect, it } from 'vitest';
import { redact } from '@saral/metadata';
import { browserEngine, frontdoorUrl, launchPersistent, profileName } from './browser';

const session = {
  instanceUrl: 'https://acme.my.salesforce.com',
  accessToken: '00D!AQ.tok',
  apiVersion: '62.0',
};

describe('frontdoorUrl', () => {
  it('builds frontdoor with sid and Lightning home retURL', () => {
    const u = new URL(frontdoorUrl(session));
    expect(u.origin + u.pathname).toBe('https://acme.my.salesforce.com/secur/frontdoor.jsp');
    expect(u.searchParams.get('sid')).toBe('00D!AQ.tok');
    expect(u.searchParams.get('retURL')).toBe('/lightning/page/home');
  });
  it('never leaks the sid once redacted', () => {
    expect(redact(frontdoorUrl(session), [session.accessToken])).not.toContain('AQ.tok');
  });
});

describe('browsers', () => {
  it('maps names to Playwright browser types and channels', () => {
    expect(browserEngine('chromium')).toEqual({ type: chromium });
    expect(browserEngine('chrome')).toEqual({ type: chromium, channel: 'chrome' });
    expect(browserEngine('edge')).toEqual({ type: chromium, channel: 'msedge' });
    expect(browserEngine('firefox')).toEqual({ type: firefox });
    expect(browserEngine()).toEqual({ type: chromium });
  });

  it('keeps one profile folder per browser', () => {
    expect(profileName('AdminDev')).toBe('AdminDev');
    expect(profileName('AdminDev', 'chromium')).toBe('AdminDev');
    expect(profileName('AdminDev', 'firefox')).toBe('AdminDev.firefox');
    expect(profileName('AdminDev', 'edge')).toBe('AdminDev.edge');
  });

  // Real launches, headless. A browser that is not installed on this machine is reported, not failed.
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
