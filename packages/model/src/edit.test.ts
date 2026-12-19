import { describe, expect, it } from 'vitest';
import { ensureConnect, insertStep, insertTopLevel, newStepId, setStepOption } from './edit';
import type { Step } from './schemas/step';
import type { TestCase } from './schemas/testCase';

const lead = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
const view = { ...lead, mode: 'view' } as const;
const action = (id: string): Step => ({
  id,
  type: 'ui.action',
  target: { kind: 'sfButton', name: 'SaveEdit' },
  interaction: 'click',
  flags: {
    leaveField: false,
    pressEnter: false,
    typeSlowly: false,
    clearBeforeSet: false,
    expectSaveError: false,
  },
  waits: { before: 'auto', after: 'auto', timeoutMs: 30000, pollMs: 100, waitForRefresh: false },
  options: {
    screenshot: 'onFailure',
    continueOnFail: false,
    retries: 'inherit',
    disabled: false,
    scrollIntoView: true,
    highlight: false,
  },
});
const base = (): TestCase => ({
  id: 't_x',
  name: 'x',
  tags: [],
  steps: [
    { id: 's_c1', type: 'ui.connect', connection: 'A' } as Step,
    {
      id: 's_o1',
      type: 'ui.pageContext',
      connection: 'A',
      page: lead,
      steps: [action('s_a1'), action('s_a2')],
    },
  ],
});
const opts = { pageContext: lead, connection: 'A' };

describe('insertStep', () => {
  it('appends to the last matching Page Context when nothing is selected', () => {
    const r = insertStep(base(), action('s_n'), opts);
    expect(r.wrapped).toBe(false);
    expect(r.pageStep.id).toBe('s_o1');
    expect((r.test.steps[1] as { steps: Step[] }).steps.map((s) => s.id)).toEqual([
      's_a1',
      's_a2',
      's_n',
    ]);
  });
  it('inserts after the selected step', () => {
    const r = insertStep(base(), action('s_n'), { ...opts, selectedId: 's_a1' });
    expect((r.test.steps[1] as { steps: Step[] }).steps.map((s) => s.id)).toEqual([
      's_a1',
      's_n',
      's_a2',
    ]);
  });
  it('appends as child when a matching container is selected', () => {
    const r = insertStep(base(), action('s_n'), { ...opts, selectedId: 's_o1' });
    expect(r.pageStep.steps.at(-1)?.id).toBe('s_n');
  });
  it('wraps in a new Page Context for a different page, after the current one', () => {
    const r = insertStep(base(), action('s_n'), {
      pageContext: view,
      connection: 'A',
      selectedId: 's_a1',
    });
    expect(r.wrapped).toBe(true);
    expect(r.test.steps.map((s) => s.type)).toEqual([
      'ui.connect',
      'ui.pageContext',
      'ui.pageContext',
    ]);
    expect(r.pageStep.page.mode).toBe('view');
  });
  it('wraps after a non-UI selected step', () => {
    const r = insertStep(base(), action('s_n'), { ...opts, selectedId: 's_c1' });
    expect(r.test.steps[1]?.type).toBe('ui.pageContext');
    expect(r.test.steps[1]?.id).not.toBe('s_o1');
  });
  it('does not mutate the input', () => {
    const t = base();
    insertStep(t, action('s_n'), opts);
    expect(JSON.stringify(t)).toBe(JSON.stringify(base()));
  });
  it('makes unique ids', () => {
    let n = 0;
    const seq = [0x00c1 / 0x1000000, 0.5];
    expect(newStepId({ ...base(), steps: [{ ...action('s_00c1') }] }, () => seq[n++] ?? 0)).toBe(
      's_800000',
    );
  });
});

describe('ensureConnect', () => {
  it('adds a ui.connect at the top once', () => {
    const empty: TestCase = { id: 't', name: 't', tags: [], steps: [] };
    const r = ensureConnect(empty, 'A');
    expect(r.added).toBe(true);
    expect(r.test.steps[0]).toMatchObject({ type: 'ui.connect', connection: 'A' });
    const again = ensureConnect(r.test, 'A');
    expect(again.added).toBe(false);
    expect(again.test.steps).toHaveLength(1);
    expect(ensureConnect(base(), 'A').added).toBe(false);
    expect(ensureConnect(base(), 'B').test.steps.map((s) => s.type)).toEqual([
      'ui.connect',
      'ui.connect',
      'ui.pageContext',
    ]);
  });
});

describe('insertTopLevel', () => {
  const nav = (id: string): Step => ({ id, type: 'ui.connect', connection: 'Z' }) as Step;
  it('appends without a selection', () => {
    expect(insertTopLevel(base(), nav('s_n')).test.steps.at(-1)?.id).toBe('s_n');
  });
  it('goes after the Page Context that holds the selection', () => {
    const r = insertTopLevel(base(), nav('s_n'), 's_a1');
    expect(r.test.steps.map((s) => s.id)).toEqual(['s_c1', 's_o1', 's_n']);
  });
  it('goes right after a selected top-level step', () => {
    const r = insertTopLevel(base(), nav('s_n'), 's_c1');
    expect(r.test.steps.map((s) => s.id)).toEqual(['s_c1', 's_n', 's_o1']);
  });
});

describe('setStepOption', () => {
  it('merges options of a nested step', () => {
    const t = setStepOption(base(), 's_a2', { saveTo: 'LastRecordId' });
    const on = t.steps[1] as { steps: Step[] };
    expect((on.steps[1] as { options: { saveTo?: string } }).options.saveTo).toBe('LastRecordId');
    expect(() => setStepOption(base(), 'nope', {})).toThrow(/not found/);
  });
});
