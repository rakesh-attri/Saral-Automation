import { describe, expect, it } from 'vitest';
import { redact } from '@saral/metadata';
import { frontdoorUrl } from './browser';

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
