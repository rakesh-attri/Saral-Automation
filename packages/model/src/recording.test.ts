import { describe, expect, it } from 'vitest';
import { TestCaseSchema, seedRecording, skippedSteps, testFromStep, type TestCase } from './index';

const empty: TestCase = { id: 't_1', name: 'T', tags: [], steps: [] };

describe('seedRecording', () => {
  it('adds Connect, Go To app and Go To start page once', () => {
    const t = seedRecording(empty, 'Dev', {
      app: 'standard__LightningSales',
      startPage: { object: 'Lead', kind: 'list' },
    });
    expect(t.steps.map((s) => (s.type === 'ui.navigate' ? s.to.kind : s.type))).toEqual([
      'ui.connect',
      'app',
      'list',
    ]);
    expect(seedRecording(empty, 'Dev').steps.map((s) => s.type)).toEqual(['ui.connect']);
    expect(() =>
      seedRecording(empty, 'Dev', { startPage: { object: 'Lead x', kind: 'new' } }),
    ).toThrow();
  });
});

describe('testFromStep', () => {
  const test = TestCaseSchema.parse({
    id: 't_1',
    name: 'T',
    steps: [
      { id: 's_c', type: 'ui.connect', connection: 'Dev' },
      { id: 's_n', type: 'ui.navigate', connection: 'Dev', to: { kind: 'new', object: 'Lead' } },
      {
        id: 's_p',
        type: 'ui.pageContext',
        connection: 'Dev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps: [
          { id: 's_1', type: 'sleep', ms: 1 },
          { id: 's_2', type: 'sleep', ms: 2 },
          { id: 's_3', type: 'sleep', ms: 3 },
        ],
      },
      { id: 's_z', type: 'sleep', ms: 9 },
    ],
  });

  it('keeps UI Connect, the last Go To, the containers on the path and the steps from the chosen one', () => {
    const t = testFromStep(test, 's_2');
    expect(t.steps.map((s) => s.id)).toEqual(['s_c', 's_n', 's_p', 's_z']);
    const pcAt = t.steps[2];
    expect(pcAt && 'steps' in pcAt ? pcAt.steps.map((s) => s.id) : []).toEqual(['s_2', 's_3']);
    expect(testFromStep(test, 's_z').steps.map((s) => s.id)).toEqual(['s_c', 's_n', 's_z']);
    // In the Recorder's browser: no Go To, the run starts on the page as it is.
    const stay = testFromStep(test, 's_2', { stayOnPage: true });
    expect(stay.steps.map((s) => s.id)).toEqual(['s_c', 's_p', 's_z']);
    expect(skippedSteps(test, stay).map((s) => s.id)).toEqual(['s_n', 's_1']);
    expect(testFromStep(test, 's_n').steps.map((s) => s.id)).toEqual(['s_c', 's_n', 's_p', 's_z']);
    expect(() => testFromStep(test, 's_x')).toThrow(/not in test/);
  });
});
