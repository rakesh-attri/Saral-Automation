import { UiActionStepSchema } from '@saral/model';
import type { DraftStep } from '@saral/recorder';
import { describe, expect, it } from 'vitest';
import {
  editsFromDraft,
  fieldDropStep,
  interactionsFor,
  isEditable,
  stepFromEdits,
} from './builder';

const page = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
const draft = (over: Partial<DraftStep> = {}): DraftStep => ({
  action: 'addStep',
  pageContext: page,
  subContext: [],
  frame: null,
  target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
  field: null,
  picklistValues: ['Open'],
  valueType: 'picklist',
  interaction: 'set',
  value: 'Open',
  locatorCandidates: [],
  row: null,
  poCandidates: [],
  poName: '',
  ...over,
});

describe('Builder draft → ui.action', () => {
  it('filters interactions by target and editability', () => {
    expect(interactionsFor(draft().target, 'picklist', true)).toEqual(
      expect.arrayContaining(['set', 'selectByPosition', 'clear', 'assert']),
    );
    expect(interactionsFor(draft().target, 'text', false)).not.toContain('set');
    expect(interactionsFor(draft().target, 'list', true)).toContain('select');
    const btn = interactionsFor({ kind: 'sfButton', name: 'SaveEdit' }, 'text', true);
    expect(btn[0]).toBe('click');
    expect(btn).not.toContain('set');
  });

  it('knows view mode is read-only', () => {
    expect(isEditable(draft())).toBe(true);
    expect(isEditable(draft({ pageContext: { ...page, mode: 'view' } }))).toBe(false);
  });

  it('produces a minimal, schema-valid, selector-free step', () => {
    const e = editsFromDraft(draft());
    expect(e).not.toBeNull();
    if (!e) return;
    const s = UiActionStepSchema.parse(stepFromEdits({ ...e, value: '{status}' }));
    expect(s.value).toEqual({ type: 'picklist', expr: '{status}' });
    expect(JSON.stringify(stepFromEdits(e))).not.toMatch(/xpath|css=|locator\(/i);
    expect(stepFromEdits(e)).not.toHaveProperty('options');
  });

  it('maps assertions, waits and options', () => {
    const e = editsFromDraft(draft({ interaction: 'assert', action: 'addAssertion' }));
    if (!e) throw new Error('no edits');
    expect(e.expected).toBe('Open');
    const s = UiActionStepSchema.parse(
      stepFromEdits({
        ...e,
        flags: { ...e.flags, leaveField: true },
        waits: { ...e.waits, after: 'sleep', sleepMs: 500 },
        options: { ...e.options, saveTo: 'st', screenshot: 'always', tags: 'a, b' },
      }),
    );
    expect(s.assertion).toEqual({ op: 'equals', expected: 'Open', saveTo: 'st' });
    expect(s.flags.leaveField).toBe(true);
    expect(s.waits.afterCustom).toEqual({ kind: 'sleep', ms: 500 });
    expect(s.options.tags).toEqual(['a', 'b']);
    expect(s.options.saveTo).toBeUndefined();
  });

  it('has no edits for unknown targets', () => {
    expect(editsFromDraft(draft({ target: { kind: 'unknown', description: 'div' } }))).toBeNull();
  });

  it('keeps the Frame scope the element was captured in', () => {
    const e = editsFromDraft(draft({ frame: { url: '/setup/x/home' } }));
    if (!e) throw new Error('no edits');
    expect(UiActionStepSchema.parse(stepFromEdits(e)).frame).toEqual({ url: '/setup/x/home' });
    expect(stepFromEdits({ ...e, frame: null })).not.toHaveProperty('frame');
    expect(() =>
      UiActionStepSchema.parse({ ...stepFromEdits(e), frame: { url: 'https://x/a' } }),
    ).toThrow();
  });

  it('writes ignore case and locale on asserts only when set', () => {
    const e = editsFromDraft(draft({ interaction: 'assert', action: 'addAssertion' }));
    if (!e) throw new Error('no edits');
    const plain = UiActionStepSchema.parse(stepFromEdits({ ...e, assertOp: 'greaterThan' }));
    expect(plain.assertion).toEqual({ op: 'greaterThan', expected: 'Open' });
    const s = UiActionStepSchema.parse(
      stepFromEdits({
        ...e,
        assertOp: 'greaterOrEqual',
        expected: '1.234,5',
        assertIgnoreCase: true,
        assertLocale: ' de-DE ',
      }),
    );
    expect(s.assertion).toEqual({
      op: 'greaterOrEqual',
      expected: '1.234,5',
      ignoreCase: true,
      locale: 'de-DE',
    });
  });
});

describe('Field drop', () => {
  it('creates a semantic set step (read for read-only fields)', () => {
    const d = { object: 'Lead', field: 'Company', valueType: 'text' } as const;
    const s = UiActionStepSchema.parse(fieldDropStep(d, 's_f1'));
    expect(s).toMatchObject({
      target: { kind: 'sfField', object: 'Lead', field: 'Company', section: null },
      interaction: 'set',
      value: { type: 'text', expr: '' },
    });
    expect(JSON.stringify(s)).not.toMatch(/xpath|css=|selector/i);
    expect(UiActionStepSchema.parse(fieldDropStep(d, 's_f2', false)).interaction).toBe('read');
  });
});

describe('Row Scope drafts', () => {
  it('writes row, menu item and table asserts', () => {
    const d = draft({
      target: { kind: 'sfListView', object: 'Lead' },
      interaction: 'rowAction',
      row: { where: [{ column: 'Name', op: 'equals', value: 'Ann' }], paginate: true },
    });
    const e = editsFromDraft(d);
    if (!e) throw new Error('no edits');
    expect(interactionsFor(d.target, 'text', false)).toContain('rowAction');
    const step = UiActionStepSchema.parse(stepFromEdits({ ...e, menuItem: 'Edit' }));
    expect(step.row?.where?.[0]?.value).toBe('Ann');
    expect(step.menuItem).toBe('Edit');
    const t = UiActionStepSchema.parse(
      stepFromEdits({
        ...e,
        interaction: 'assertTable',
        attribute: 'column',
        column: 'Company',
        expected: 'Acme',
      }),
    );
    expect(t.row).toBeUndefined();
    expect(t.column).toBe('Company');
    expect(t.assertion).toEqual({ op: 'equals', expected: 'Acme' });
  });
});
