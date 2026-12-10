import { describe, expect, it } from 'vitest';
import { UiNavigateStepSchema, type PageContext } from '@saral/model';
import { pageTarget, urlDiffers } from '../ui-page-context/execute';
import { describe as describeStep } from './schema';

const LEAD = '00Q000000000001AAA';
const OTHER = '00Q000000000002AAA';
const recordPage = (id: string) => `/lightning/r/Lead/${id}/view`;

describe('Navigate history and Page Context navigate (no browser)', () => {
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
