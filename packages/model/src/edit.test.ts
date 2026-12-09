import { describe, expect, it } from 'vitest';
import { insertStep, newStepId } from './edit';
import type { Step } from './schemas/step';
import type { TestCase } from './schemas/testCase';

const lead = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
const view = { ...lead, mode: 'view' } as const;
const action = (id: string): Step => ({
  id,
  type: 'ui.action',
  target: { kind: 'sfButton', name: 'SaveEdit' },
  interaction: 'click',
  flags: { tabOff: false, pressEnter: false, typeSlowly: false, clearBeforeSet: false },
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
      type: 'ui.onScreen',
      connection: 'A',
      page: lead,
      steps: [action('s_a1'), action('s_a2')],
    },
  ],
});
const opts = { pageContext: lead, connection: 'A' };

describe('insertStep', () => {
  it('appends to the last matching On-Screen when nothing is selected', () => {
    const r = insertStep(base(), action('s_n'), opts);
    expect(r.wrapped).toBe(false);
    expect(r.onScreen.id).toBe('s_o1');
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
    expect(r.onScreen.steps.at(-1)?.id).toBe('s_n');
  });
  it('wraps in a new On-Screen for a different page, after the current one', () => {
    const r = insertStep(base(), action('s_n'), {
      pageContext: view,
      connection: 'A',
      selectedId: 's_a1',
    });
    expect(r.wrapped).toBe(true);
    expect(r.test.steps.map((s) => s.type)).toEqual(['ui.connect', 'ui.onScreen', 'ui.onScreen']);
    expect(r.onScreen.page.mode).toBe('view');
  });
  it('wraps after a non-UI selected step', () => {
    const r = insertStep(base(), action('s_n'), { ...opts, selectedId: 's_c1' });
    expect(r.test.steps[1]?.type).toBe('ui.onScreen');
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
