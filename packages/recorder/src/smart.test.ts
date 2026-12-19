import { promoteLocator } from '@saral/model';
import { describe, expect, it } from 'vitest';
import { RawCaptureSchema } from './capture';
import { classify } from './interpret';
import { suggestVariable } from './quick';
import { isUnstable, smartCandidates, smartElementName, smartName, smartScopeOf } from './smart';

const cap = (over: Record<string, unknown>) =>
  RawCaptureSchema.parse({
    action: 'clickElement',
    url: 'https://x.lightning.force.com/lightning/n/Saral_M10_LWC',
    frameUrl: 'https://x.lightning.force.com/lightning/n/Saral_M10_LWC',
    tag: 'button',
    attrs: {},
    text: '',
    path: [],
    hosts: [],
    selectionName: null,
    fieldName: null,
    label: null,
    subField: null,
    value: null,
    button: null,
    relatedList: null,
    modal: null,
    inTableRow: false,
    ...over,
  });

describe('Smart locator candidates (M12a-5)', () => {
  it('ranks role + name, stable data / aria attributes, then the own text', () => {
    const c = cap({
      text: 'Add task',
      attrs: { class: 'slds-button add', 'data-id': 'addTask', 'data-aura-rendered-by': '12:0' },
      control: { role: 'button', name: 'Add task' },
      container: { kind: 'card', label: 'Saral Tasks' },
      customHost: 'c-saral-row-table',
    });
    expect(smartCandidates(c)).toEqual([
      { kind: 'role', role: 'button', name: 'Add task' },
      { kind: 'attr', name: 'data-id', value: 'addTask' },
      { kind: 'text', value: 'Add task' },
    ]);
    expect(smartScopeOf(c)).toEqual({ kind: 'card', label: 'Saral Tasks' });
  });

  it('an input: its accessible name and label, never the value typed in it', () => {
    const c = cap({
      tag: 'input',
      value: 'Call back',
      attrs: { 'aria-label': 'Task note', class: 'note slds-input' },
      label: 'Task note',
      control: { role: 'textbox', name: 'Task note' },
    });
    expect(smartCandidates(c)).toEqual([
      { kind: 'role', role: 'textbox', name: 'Task note' },
      { kind: 'label', value: 'Task note' },
      { kind: 'attr', name: 'aria-label', value: 'Task note' },
    ]);
  });

  it('never record ids, generated ids, numbers or values of the record on the page', () => {
    expect(isUnstable('00Qg700000aXENdEAO', [])).toBe(true);
    expect(isUnstable('input-1234', [])).toBe(true);
    expect(isUnstable('12,500.00', [])).toBe(true);
    expect(isUnstable('Ada Lovelace', ['Ada Lovelace'])).toBe(true);
    expect(isUnstable('Add task', ['Ada Lovelace'])).toBe(false);
    // A link named after the record: nothing stable is left, so no Smart locator.
    const c = cap({
      tag: 'a',
      text: 'Ada Lovelace',
      attrs: {
        href: '/lightning/r/Lead/00Qg700000aXENdEAO/view',
        'data-recordid': '00Qg700000aXENdEAO',
      },
      control: { role: 'link', name: 'Ada Lovelace' },
      recordValues: ['Ada Lovelace'],
    });
    expect(smartCandidates(c)).toEqual([]);
  });

  it('a container named after the record falls back to the custom component', () => {
    const c = cap({
      container: { kind: 'card', label: 'Ada Lovelace' },
      customHost: 'c-lead-notes',
      recordValues: ['Ada Lovelace'],
    });
    expect(smartScopeOf(c)).toEqual({ kind: 'component', label: 'c-lead-notes' });
  });

  it('auto names and suggested page-object element names', () => {
    const page = { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null } as const;
    const c = cap({});
    expect(
      smartName(
        c,
        { kind: 'card', label: 'Saral Tasks' },
        [{ kind: 'role', role: 'button', name: 'Add task' }],
        page,
      ),
    ).toBe('Saral Tasks card · Add task');
    expect(smartName(c, undefined, [{ kind: 'text', value: 'Print' }], page)).toBe(
      'Lead page · Print',
    );
    // Visualforce on a Lightning tab: the page is named after the Visualforce page.
    expect(
      smartName(
        cap({ frameUrl: 'https://x.vf.force.com/apex/SaralM10Page?sfdc.tabName=01r' }),
        undefined,
        [{ kind: 'label', value: 'Reference' }],
        { kind: 'sfApp', recordType: null },
      ),
    ).toBe('SaralM10Page page · Reference');
    expect(smartElementName('Saral Tasks card · Add task', 'button')).toBe('addTaskButton');
    expect(smartElementName('Saral Tasks card · Task note', 'textbox')).toBe('taskNoteInput');
    expect(smartElementName('Lead page · Print', null)).toBe('print');
  });
});

describe('Variable suggestion and Update locator (M12a-5)', () => {
  it('suggests the variable holding the value, never system variables', () => {
    const vars = [
      { name: 'LastRecordId', value: 'Snag 1' },
      { name: 'LeadName', value: 'Snag 1 ' },
      { name: 'Count', value: 42 },
    ];
    expect(suggestVariable('Snag 1', vars)).toBe('LeadName');
    expect(suggestVariable('42', vars)).toBe('Count');
    // Too short to mean anything.
    expect(suggestVariable('4', [{ name: 'N', value: 4 }])).toBeNull();
    expect(suggestVariable('x', vars)).toBeNull();
    expect(suggestVariable('Other', vars)).toBeNull();
  });

  it('promotes the locator that matched to the front', () => {
    expect(promoteLocator(['a', 'b', 'c'], 2)).toEqual(['c', 'a', 'b']);
    expect(promoteLocator(['a', 'b'], 0)).toEqual(['a', 'b']);
    expect(promoteLocator(['a'], 5)).toEqual(['a']);
  });
});

describe('Salesforce control or Smart locator (M12a-5)', () => {
  it('a labelled input on a Lightning page is a control; on a Visualforce page it is left to tier 3', () => {
    const c = cap({ tag: 'input', control: { role: 'textbox', name: 'Reference' } });
    expect(classify(c, { kind: 'sfApp', recordType: null })).toEqual({
      kind: 'sfControl',
      role: 'textbox',
      name: 'Reference',
    });
    expect(classify(c, { kind: 'vf', page: 'SaralM10Page', recordType: null }).kind).toBe(
      'unknown',
    );
    // Visualforce on a Lightning tab: the top page is Lightning, the element is in a frame.
    const inFrame = cap({
      tag: 'input',
      control: { role: 'textbox', name: 'Reference' },
      frameUrl: 'https://x.vf.force.com/apex/SaralM10Page',
    });
    expect(classify(inFrame, { kind: 'sfApp', recordType: null }).kind).toBe('unknown');
  });
});
