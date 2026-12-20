import { describe, expect, it } from 'vitest';
import { parseUrl, proposeNavigation, recordIdVariable, type NavState } from './index';

const ORIGIN = 'https://unit.lightning.test';

describe('navigation proposals', () => {
  const U = (p: string) => `${ORIGIN}${p}`;
  const at = (p: string): NavState => ({
    ...proposeNavigation(U(p), { prev: null, causedByAction: false, vars: {} }).state,
  });
  const go = (p: string, prev: NavState | null, extra = {}) =>
    proposeNavigation(U(p), { prev, causedByAction: false, vars: {}, newId: () => 'n1', ...extra })
      .proposal;

  it('maps Lightning URLs to semantic navigate targets', () => {
    const home = at('/lightning/page/home');
    expect(go('/lightning/o/Lead/list?filterName=Recent', home)).toMatchObject({
      kind: 'navigate',
      to: { kind: 'list', object: 'Lead', filter: 'Recent' },
      label: 'Navigate · Lead · List (Recent)',
    });
    expect(go('/lightning/o/Lead/home', home)?.to).toEqual({ kind: 'objectHome', object: 'Lead' });
    expect(
      go('/lightning/o/Lead/new?recordTypeId=012000000000ABC', home, {
        recordTypes: [{ id: '012000000000ABCAAA', name: 'Partner' }],
      })?.to,
    ).toEqual({ kind: 'new', object: 'Lead', recordType: 'Partner' });
    const rec = go('/lightning/r/Lead/00Q000000000001AAA/view', home);
    expect(rec?.to).toEqual({
      kind: 'record',
      object: 'Lead',
      recordId: '00Q000000000001AAA',
      mode: 'view',
    });
    expect(rec?.hardCodedId).toBe(true);
    expect(go('/lightning/page/home', at('/lightning/o/Lead/list'))).toMatchObject({
      kind: 'pageContext',
      page: { kind: 'sfHome' },
    });
    expect(go('/lightning/setup/SetupOneHome/home', home)).toBeNull();
  });

  it('uses a variable for known record ids', () => {
    const vars = {
      RecordId: '00Q000000000001AAA',
      LastRecordId: '00Q000000000001AAA',
      leadId: '00Q000000000001',
    };
    expect(recordIdVariable('00Q000000000001AAA', vars)).toBe('leadId');
    expect(
      recordIdVariable('00Q000000000001AAA', {
        RecordId: '00Q000000000001AAA',
        LastRecordId: '00Q000000000001AAA',
      }),
    ).toBe('LastRecordId');
    const p = go('/lightning/r/Lead/00Q000000000001AAA/edit', at('/lightning/o/Lead/list'), {
      vars: { LastRecordId: '00Q000000000001AAA' },
    });
    expect(p?.to).toMatchObject({ kind: 'record', recordId: '{LastRecordId}', mode: 'edit' });
    expect(p?.hardCodedId).toBeUndefined();
  });

  it('proposes Page Context after a recorded action, nothing for the same page', () => {
    const list = at('/lightning/o/Lead/list?filterName=Recent');
    const p = go('/lightning/o/Lead/new?count=1&backgroundContext=x', list, {
      causedByAction: true,
    });
    expect(p).toMatchObject({
      kind: 'pageContext',
      page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
    });
    expect(p?.to).toEqual({ kind: 'new', object: 'Lead', recordType: null });
    expect(p?.label).toBe('Page context · Lead · New');
    expect(go('/lightning/o/Lead/list?filterName=AllOpenLeads', list)).toBeNull();
    const view = at('/lightning/r/Lead/00Q000000000001AAA/view');
    expect(go('/lightning/r/Lead/00Q000000000001AAA/view?tab=related', view)).toBeNull();
    expect(go('/lightning/r/Lead/00Q000000000002AAA/view', view)).not.toBeNull();
  });

  it('records no page step for the landing page of an app just opened', () => {
    const list = { ...at('/lightning/o/Lead/list'), app: 'Sales' };
    // Go To app (replayed or run) or the user reopening the same app: the landing page is skipped.
    expect(go('/lightning/page/home', list, { appOpened: true, causedByAction: true })).toBeNull();
    expect(
      go('/lightning/page/home', list, { appOpened: true, app: { name: 'Sales', label: 'Sales' } }),
    ).toBeNull();
    expect(go('/lightning/o/Lead/home', list, { appOpened: true })).toBeNull();
    // Still on the app URL itself: nothing either.
    expect(go('/lightning/app/standard__LightningSales', list, { appOpened: true })).toBeNull();
    // The user opened another app: Go To app, not a Page Context for its home page.
    const p = go('/lightning/page/home', list, {
      appOpened: true,
      app: { name: 'Service', label: 'Service' },
    });
    expect(p).toMatchObject({ kind: 'navigate', to: { kind: 'app', app: 'Service' } });
    const fresh = at('/lightning/page/home');
    expect(
      go('/lightning/page/home', fresh, {
        appOpened: true,
        app: { name: 'Sales', label: 'Sales' },
      }),
    ).toMatchObject({ kind: 'navigate', to: { kind: 'app', app: 'Sales' } });
    // Without an app open, going home is still a page change.
    expect(go('/lightning/page/home', list)).toMatchObject({ kind: 'pageContext' });
  });

  it('B09: proposes Navigate to a custom Lightning tab, also from one tab to another', () => {
    const rec = at('/lightning/r/Account/001000000000001AAA/view');
    const tab = go('/lightning/n/Saral_M10_LWC', rec);
    expect(tab).toMatchObject({
      kind: 'navigate',
      to: { kind: 'url', url: '/lightning/n/Saral_M10_LWC' },
      label: 'Navigate · tab Saral_M10_LWC',
    });
    const onTab = at('/lightning/n/Saral_M10_LWC');
    expect(go('/lightning/n/Saral_M10_LWC', onTab)).toBeNull();
    expect(go('/lightning/n/Other_Tab', onTab)?.to).toEqual({
      kind: 'url',
      url: '/lightning/n/Other_Tab',
    });
    // Other unknown pages still propose nothing.
    expect(go('/lightning/setup/SetupOneHome/home', rec)).toBeNull();
  });

  it('proposes an app switch', () => {
    const prev = { ...at('/lightning/page/home'), app: 'Sales' };
    expect(
      go('/lightning/page/home', prev, { app: { name: 'Service', label: 'Service' } }),
    ).toMatchObject({ kind: 'navigate', to: { kind: 'app', app: 'Service' } });
  });
});

describe('interpreter', () => {
  it('parses page context from URLs', () => {
    expect(parseUrl(`${ORIGIN}/lightning/o/Lead/new?count=1`)).toMatchObject({
      kind: 'sfRecord',
      object: 'Lead',
      mode: 'new',
    });
    expect(parseUrl(`${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/view`)).toMatchObject({
      kind: 'sfRecord',
      mode: 'view',
    });
    expect(parseUrl(`${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/edit`).mode).toBe('edit');
    expect(parseUrl(`${ORIGIN}/lightning/o/Lead/list`).kind).toBe('sfList');
    expect(parseUrl(`${ORIGIN}/lightning/o/Lead/list`, { title: 'New Lead' })).toMatchObject({
      kind: 'sfRecord',
      mode: 'new',
    });
    expect(parseUrl(`${ORIGIN}/apex/MyPage`)).toMatchObject({ kind: 'vf', page: 'MyPage' });
    expect(parseUrl(`${ORIGIN}/partners/s/home`).kind).toBe('community');
  });
});
