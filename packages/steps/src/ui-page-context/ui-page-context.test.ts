import { describe, expect, it } from 'vitest';
import type { PageContext } from '@saral/model';
import { RECORD_URL, urlMatches } from './execute';

const rec = (mode: PageContext['mode'], object = 'Lead'): PageContext => ({
  kind: 'sfRecord',
  object,
  mode,
  recordType: null,
});
const u = (p: string) => `https://x.lightning.force.com${p}`;

describe('urlMatches', () => {
  it('matches record pages by object and mode', () => {
    expect(urlMatches(rec('new'), u('/lightning/o/Lead/new?count=1'), false)).toBe(true);
    expect(urlMatches(rec('new'), u('/lightning/o/Lead/list'), true)).toBe(true);
    expect(urlMatches(rec('new'), u('/lightning/o/Lead/list'), false)).toBe(false);
    expect(urlMatches(rec('view'), u('/lightning/r/Lead/00Q000000000001AAA/view'), false)).toBe(
      true,
    );
    expect(urlMatches(rec('view'), u('/lightning/r/00Q000000000001AAA/view'), false)).toBe(true);
    expect(urlMatches(rec('view'), u('/lightning/r/Account/001000000000001AAA/view'), false)).toBe(
      false,
    );
    expect(urlMatches(rec('edit'), u('/lightning/r/Lead/00Q000000000001AAA/view'), false)).toBe(
      true,
    );
  });
  it('matches other page kinds', () => {
    expect(
      urlMatches(
        { kind: 'sfList', object: 'Lead', recordType: null },
        u('/lightning/o/Lead/list'),
        false,
      ),
    ).toBe(true);
    expect(urlMatches({ kind: 'sfHome', recordType: null }, u('/lightning/page/home'), false)).toBe(
      true,
    );
    expect(urlMatches({ kind: 'vf', page: 'Foo', recordType: null }, u('/apex/Foo'), false)).toBe(
      true,
    );
    expect(
      urlMatches({ kind: 'vf', page: 'Foo', recordType: null }, u('/apex/FooBar'), false),
    ).toBe(false);
    expect(
      urlMatches(
        { kind: 'community', recordType: null },
        'https://site.my.site.com/s/login',
        false,
      ),
    ).toBe(true);
    expect(urlMatches({ kind: 'pageObject', recordType: null }, u('/anything'), false)).toBeNull();
  });
  it('extracts record ids', () => {
    expect(RECORD_URL.exec('/lightning/r/Lead/00Q000000000001AAA/view')?.[2]).toBe(
      '00Q000000000001AAA',
    );
  });
});
