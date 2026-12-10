import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UiNavigateStepSchema, type PageContext } from '@saral/model';
import {
  runInPage,
  startBrowser,
  startSite,
  type TestBrowser,
  type TestSite,
} from '../browser-test-util';
import { pageTarget, urlDiffers } from '../ui-page-context/execute';
import { describe as describeStep } from './schema';

const LEAD = '00Q000000000001AAA';
const OTHER = '00Q000000000002AAA';
const recordPage = (id: string) => `/lightning/r/Lead/${id}/view`;

let site: TestSite;
let b: TestBrowser;
beforeAll(async () => {
  [site, b] = await Promise.all([startSite(), startBrowser()]);
}, 120_000);
afterAll(async () => {
  await Promise.all([b?.browser.close(), site?.close()]);
}, 60_000);

const nav = (id: string, to: object) => ({ id, type: 'ui.navigate', connection: 'Local', to });
const path = () => new URL(b.page.url()).pathname;
const gotos = (logs: string[]) => logs.filter((l) => l.startsWith('goto ')).length;

describe('Navigate history (refresh / back / forward)', () => {
  it('validates and describes the targets', () => {
    for (const kind of ['refresh', 'back', 'forward'] as const) {
      const s = UiNavigateStepSchema.parse({
        id: 's_1',
        type: 'ui.navigate',
        connection: 'A',
        to: { kind },
      });
      expect(s.to.kind).toBe(kind);
    }
    expect(
      describeStep(
        UiNavigateStepSchema.parse({
          id: 's_1',
          type: 'ui.navigate',
          connection: 'A',
          to: { kind: 'refresh' },
        }),
      ),
    ).toBe('Navigate to refresh page');
    expect(() =>
      UiNavigateStepSchema.parse({
        id: 's_1',
        type: 'ui.navigate',
        connection: 'A',
        to: { kind: 'back', url: '/x' },
      }),
    ).toThrow();
  });

  it('open a record, open the list, go back → the record page is showing; forward and refresh', async () => {
    const r = await runInPage(b.page, [
      nav('s_1', { kind: 'url', url: `${site.origin}${recordPage(LEAD)}` }),
      nav('s_2', { kind: 'list', object: 'Lead' }),
      nav('s_3', { kind: 'back' }),
      {
        id: 's_4',
        type: 'ui.pageContext',
        connection: 'Local',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'view' },
        steps: [],
      },
      nav('s_5', { kind: 'forward' }),
      nav('s_6', { kind: 'refresh' }),
    ]);
    expect(r.steps.map((s) => `${s.id}:${s.status}`)).toEqual([
      's_1:passed',
      's_2:passed',
      's_3:passed',
      's_4:passed',
      's_5:passed',
      's_6:passed',
    ]);
    expect(new URL(String(r.steps[2]?.output)).pathname).toBe(recordPage(LEAD));
    expect(new URL(String(r.steps[4]?.output)).pathname).toBe('/lightning/o/Lead/list');
    expect(path()).toBe('/lightning/o/Lead/list');
    // refresh reloads the list from the server.
    expect(site.hits.get('/lightning/o/Lead/list')).toBeGreaterThanOrEqual(2);
    expect(r.steps[5]?.logs).toContain('reload');
  });
});

describe('Page Context navigate', () => {
  const pageStep = (id: string, navigate: string | undefined, recordId?: string) => ({
    id,
    type: 'ui.pageContext',
    connection: 'Local',
    ...(navigate ? { navigate } : {}),
    page: {
      kind: 'sfRecord',
      object: 'Lead',
      mode: 'view',
      ...(recordId ? { recordId } : {}),
    },
    steps: [],
  });

  it('ifUrlDiffers on the record already open → no navigation; on another page → navigates', async () => {
    await b.page.goto(`${site.origin}${recordPage(LEAD)}`);
    const r = await runInPage(b.page, [
      { id: 's_0', type: 'setValues', values: [{ name: 'leadId', expr: LEAD }] },
      pageStep('s_1', 'ifUrlDiffers', '{leadId}'),
      nav('s_2', { kind: 'objectHome', object: 'Lead' }),
      pageStep('s_3', 'ifUrlDiffers', '{leadId}'),
    ]);
    expect(r.status).toBe('passed');
    expect(gotos(r.steps[1]?.logs ?? [])).toBe(0);
    expect(gotos(r.steps[3]?.logs ?? [])).toBe(1);
    expect(path()).toBe(recordPage(LEAD));
  });

  it('ifUrlDiffers opens the right record when another record is showing; always navigates every time', async () => {
    await b.page.goto(`${site.origin}${recordPage(OTHER)}`);
    const r = await runInPage(b.page, [
      pageStep('s_1', 'ifUrlDiffers', LEAD),
      pageStep('s_2', 'always', LEAD),
      pageStep('s_3', 'never'),
    ]);
    expect(r.status).toBe('passed');
    expect(r.steps.map((s) => gotos(s.logs))).toEqual([1, 1, 0]);
    expect(path()).toBe(recordPage(LEAD));
  });

  it('uses {RecordId} by default, and says what is missing', async () => {
    await b.page.goto(`${site.origin}/lightning/page/home`);
    const r = await runInPage(b.page, [pageStep('s_1', 'ifUrlDiffers')]);
    expect(r.steps[0]?.error?.message).toMatch(
      /Page Context navigate cannot open Lead · view: no record id; set page.recordId/,
    );
  });

  it('maps page contexts to navigation targets', () => {
    const p = (x: Partial<PageContext>): PageContext => ({
      kind: 'sfRecord',
      recordType: null,
      ...x,
    });
    expect(pageTarget(p({ object: 'Lead', mode: 'new' }), null)).toEqual({
      kind: 'new',
      object: 'Lead',
      recordType: null,
    });
    expect(pageTarget(p({ object: 'Lead', mode: 'edit' }), LEAD)).toEqual({
      kind: 'record',
      object: 'Lead',
      recordId: LEAD,
      mode: 'edit',
    });
    expect(pageTarget(p({ kind: 'sfList', object: 'Lead' }), null)).toEqual({
      kind: 'list',
      object: 'Lead',
    });
    expect(pageTarget(p({ kind: 'sfHome' }), null)).toEqual({
      kind: 'url',
      url: '/lightning/page/home',
    });
    expect(pageTarget(p({ kind: 'vf', page: 'Foo' }), null)).toEqual({
      kind: 'url',
      url: '/apex/Foo',
    });
    expect(() => pageTarget(p({ kind: 'community' }), null)).toThrow(/add a UI Navigate step/);
    expect(() => pageTarget(p({ object: 'Lead', mode: 'clone' }), null)).toThrow(/clone/);
  });

  it('compares record ids in 15- and 18-character form', () => {
    const view: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null };
    const url = `https://x.lightning.force.com${recordPage(LEAD)}`;
    expect(urlDiffers(view, url, false, LEAD.slice(0, 15))).toBe(false);
    expect(urlDiffers(view, url, false, OTHER)).toBe(true);
    expect(urlDiffers(view, url, false, null)).toBe(false);
    expect(
      urlDiffers(view, 'https://x.lightning.force.com/lightning/o/Lead/list', false, null),
    ).toBe(true);
  });
});
