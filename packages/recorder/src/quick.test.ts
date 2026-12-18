import { describe, expect, it } from 'vitest';
import type { FieldMeta, PageContext } from '@saral/model';
import { MENU_LABEL } from './host';
import { defaultInteraction, type DraftStep } from './interpret';
import { badgeText, quickOffer, targetTitle } from './quick';
import { QuickAddRequestSchema, isQuickAction } from './capture';

const page: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null };
const statusField = {
  apiName: 'Status',
  label: 'Lead Status',
  dataType: 'picklist',
  createable: true,
  updateable: true,
} as FieldMeta;

const draft = (over: Partial<DraftStep>): DraftStep => ({
  action: 'setValue',
  pageContext: page,
  subContext: [],
  frame: null,
  target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
  field: statusField,
  picklistValues: ['Open - Not Contacted', 'Working - Contacted'],
  valueType: 'picklist',
  interaction: 'set',
  value: 'Open - Not Contacted',
  locatorCandidates: [],
  row: null,
  poCandidates: [],
  poName: '',
  ...over,
});

describe('Quick add', () => {
  it('offers Set, Assert and Click for a picklist field, with its values', () => {
    const o = quickOffer(draft({}), 'q1');
    expect(o).toEqual({
      id: 'q1',
      title: 'Lead Status',
      interactions: ['set', 'assert', 'click'],
      interaction: 'set',
      input: 'picklist',
      options: ['Open - Not Contacted', 'Working - Contacted'],
      value: 'Open - Not Contacted',
      current: 'Open - Not Contacted',
    });
  });

  it('Assert value… starts on Assert with the current value', () => {
    const o = quickOffer(draft({ action: 'addAssertion', interaction: 'assert' }), 'q2');
    expect(o?.interaction).toBe('assert');
    expect(o?.current).toBe('Open - Not Contacted');
  });

  it('a button only offers Click; a multi-select field offers Select', () => {
    const b = quickOffer(
      draft({ action: 'setValue', target: { kind: 'sfButton', name: 'SaveEdit' }, field: null }),
      'q3',
    );
    expect(b?.interactions).toEqual(['click']);
    expect(b?.interaction).toBe('click');
    expect(b?.title).toBe('SaveEdit');
    const list = quickOffer(draft({ valueType: 'list', picklistValues: [] }), 'q4');
    expect(list?.interactions[0]).toBe('select');
    expect(list?.input).toBe('text');
  });

  it('unknown elements and table rows go to the step card', () => {
    expect(quickOffer(draft({ target: { kind: 'unknown', description: 'div' } }), 'x')).toBeNull();
    expect(
      quickOffer(
        draft({ row: { where: [{ column: 'Name', op: 'equals', value: 'A' }] } as never }),
        'x',
      ),
    ).toBeNull();
  });

  it('badge text and titles', () => {
    expect(badgeText(draft({}))).toBe('Lead Status · Set');
    expect(badgeText(draft({ interaction: 'assert' }))).toBe('Lead Status · Assert');
    expect(targetTitle({ kind: 'sfField', object: 'Lead', field: 'LastName', section: null })).toBe(
      'LastName',
    );
    expect(targetTitle({ kind: 'sfListView', object: 'Lead' })).toBe('Lead list view');
  });

  it('menu actions map to interactions', () => {
    const t = { kind: 'sfField', object: 'Lead', field: 'Status', section: null } as const;
    expect(defaultInteraction(t, statusField, page, 'setValue')).toBe('set');
    expect(defaultInteraction(t, statusField, page, 'clickElement')).toBe('click');
    expect(defaultInteraction(t, statusField, page, 'addAssertion')).toBe('assert');
    // Set value… on a view page still sets (the user asked for it).
    expect(defaultInteraction(t, statusField, { ...page, mode: 'view' }, 'setValue')).toBe('set');
    expect(isQuickAction('setValue')).toBe(true);
    expect(isQuickAction('addStep')).toBe(false);
  });

  it('menu labels and request validation', () => {
    expect(MENU_LABEL.addStep).toBe('Open in Recorder');
    expect(MENU_LABEL.addAssertion).toBe('Assert value…');
    expect(
      QuickAddRequestSchema.safeParse({ id: 'q', interaction: 'set', value: 'x', more: false })
        .success,
    ).toBe(true);
    expect(
      QuickAddRequestSchema.safeParse({ id: 'q', interaction: 'hover', value: 'x', more: false })
        .success,
    ).toBe(false);
  });
});
