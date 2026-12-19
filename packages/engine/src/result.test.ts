import { describe, expect, it } from 'vitest';
import { failureSummary, type StepResult } from './result';

const step = (over: Partial<StepResult>): StepResult => ({
  id: 's_1',
  type: 'ui.action',
  label: 'Click Save',
  status: 'passed',
  startedAt: '',
  durationMs: 1,
  attempts: 1,
  screenshots: [],
  logs: [],
  children: [],
  ...over,
});

describe('Failure summary (M12a-5)', () => {
  it('names the failing step inside its containers, with its screenshot', () => {
    const f = failureSummary({
      status: 'failed',
      steps: [
        step({
          id: 's_pc',
          type: 'ui.pageContext',
          status: 'failed',
          error: { name: 'ChildStepFailed', message: 'A child step failed' },
          children: [
            step({ id: 's_ok' }),
            step({
              status: 'failed',
              error: { name: 'Error', message: 'Save failed: Company' },
              screenshots: ['/r/a.png', '/r/b.png'],
            }),
          ],
        }),
      ],
    });
    expect(f).toEqual({
      kind: 'step',
      text: 'Step "Click Save" failed: Save failed: Company',
      stepId: 's_1',
      label: 'Click Save',
      message: 'Save failed: Company',
      screenshot: '/r/b.png',
    });
  });

  it('outside any step: browser closed, time out or an engine error, said plainly', () => {
    expect(
      failureSummary({
        status: 'failed',
        steps: [],
        error: { name: 'Error', message: 'browserContext.newPage: Browser has been closed' },
      }),
    ).toMatchObject({ kind: 'browserClosed', text: expect.stringMatching(/^The browser closed/) });
    expect(
      failureSummary({
        status: 'failed',
        steps: [],
        error: { name: 'Watchdog', message: 'Stopped by watchdog: no progress for 60000 ms' },
      }),
    ).toMatchObject({ kind: 'timeout' });
    expect(
      failureSummary({
        status: 'failed',
        steps: [],
        error: { name: 'Error', message: 'Environment "uat" not found' },
      }),
    ).toEqual({
      kind: 'engine',
      text: 'Saral could not run the test: Environment "uat" not found',
      message: 'Environment "uat" not found',
    });
    expect(failureSummary({ status: 'passed', steps: [] })).toBeUndefined();
  });
});
