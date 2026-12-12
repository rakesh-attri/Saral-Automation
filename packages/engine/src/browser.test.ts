import { chromium, firefox } from 'playwright';
import { describe, expect, it } from 'vitest';
import { redact } from '@saral/metadata';
import { browserEngine, browserFromEnv, frontdoorUrl, profileName } from './browser';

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

  it('SARAL_BROWSER overrides the default browser; unknown names fail', () => {
    expect(browserFromEnv({})).toBeUndefined();
    expect(browserFromEnv({ SARAL_BROWSER: 'firefox' })).toBe('firefox');
    expect(() => browserFromEnv({ SARAL_BROWSER: 'safari' })).toThrow(/SARAL_BROWSER="safari"/);
  });

  it('keeps one profile folder per browser', () => {
    expect(profileName('AdminDev')).toBe('AdminDev');
    expect(profileName('AdminDev', 'chromium')).toBe('AdminDev');
    expect(profileName('AdminDev', 'firefox')).toBe('AdminDev.firefox');
    expect(profileName('AdminDev', 'edge')).toBe('AdminDev.edge');
  });
});
