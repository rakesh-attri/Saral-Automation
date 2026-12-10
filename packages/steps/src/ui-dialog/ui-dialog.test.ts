import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ExecutorRegistry, type StepExecutor } from '@saral/engine';
import { UiDialogStepSchema } from '@saral/model';
import { runInPage, startBrowser, type TestBrowser } from '../browser-test-util';
import { builtinRegistry } from '../index';
import { describe as describeStep } from './schema';

/** Fixture: buttons that raise a confirm, a prompt and an alert, and write the answer to #out. */
const FIXTURE = `
  <button id="confirm" onclick="document.getElementById('out').textContent = confirm('Delete this record?') ? 'yes' : 'no'">Delete</button>
  <button id="prompt" onclick="document.getElementById('out').textContent = prompt('Reason?') ?? 'cancelled'">Reason</button>
  <button id="alert" onclick="alert('Saved'); document.getElementById('out').textContent = 'after alert'">Alert</button>
  <p id="out"></p>`;

/**
 * `assert` stands in for a click step on the fixture: `actual` names the button to click; the step
 * outputs #out afterwards. (ui.action needs Salesforce metadata to resolve its targets.)
 */
const click: StepExecutor = {
  type: 'assert',
  schema: z.any(),
  async execute(step, ctx) {
    const page = await ctx.requirePage();
    await page.click(`#${(step as { actual: string }).actual}`, { timeout: 5000 });
    return { output: await page.textContent('#out') };
  },
};

/** The built-in steps, with the fixture click in place of the real assert executor. */
function registry() {
  const builtin = builtinRegistry();
  const out = new ExecutorRegistry();
  for (const t of builtin.types()) if (t !== 'assert') out.register(builtin.get(t));
  return out.register(click);
}

const clickStep = (id: string, button: string) => ({
  id,
  type: 'assert',
  actual: button,
  op: 'equals',
});

let b: TestBrowser;
beforeAll(async () => {
  b = await startBrowser();
}, 120_000);
afterAll(async () => {
  await b?.browser.close();
}, 60_000);

async function fresh() {
  await b.page.setContent(FIXTURE);
}

describe('Handle Dialog', () => {
  it('validates and describes the step', () => {
    const s = UiDialogStepSchema.parse({ id: 's_1', type: 'ui.dialog' });
    expect(s.response).toBe('accept');
    expect(describeStep(s)).toBe('Accept the next dialog');
    expect(
      describeStep({ ...s, response: 'dismiss', expectedMessage: 'Delete this record?' }),
    ).toBe('Dismiss the next dialog "Delete this record?"');
  });

  it('the expected message matches → the dialog is accepted', async () => {
    await fresh();
    const r = await runInPage(
      b.page,
      [
        {
          id: 's_1',
          type: 'ui.dialog',
          response: 'accept',
          expectedMessage: 'Delete this record?',
        },
        clickStep('s_2', 'confirm'),
      ],
      registry(),
    );
    expect(r.steps.map((s) => s.status)).toEqual(['passed', 'passed']);
    expect(r.steps[1]?.output).toBe('yes');
    expect(r.steps[1]?.logs).toEqual(['confirm "Delete this record?": accept']);
  });

  it('a mismatch fails the step that raised the dialog, with both texts shown', async () => {
    await fresh();
    const r = await runInPage(
      b.page,
      [
        { id: 's_1', type: 'ui.dialog', response: 'accept', expectedMessage: 'Remove the file?' },
        clickStep('s_2', 'confirm'),
      ],
      registry(),
    );
    expect(r.status).toBe('failed');
    expect(r.steps[1]?.status).toBe('failed');
    expect(r.steps[1]?.error?.message).toBe(
      'Dialog message: expected "Remove the file?" but the confirm said "Delete this record?"',
    );
    // Not accepted: the mismatched dialog is dismissed.
    expect(await b.page.textContent('#out')).toBe('no');
  });

  it('dismisses, types prompt text, and answers alerts', async () => {
    await fresh();
    const r = await runInPage(
      b.page,
      [
        { id: 's_1', type: 'ui.dialog', response: 'dismiss' },
        clickStep('s_2', 'confirm'),
        { id: 's_3', type: 'ui.dialog', promptText: 'Duplicate {Upper("lead")}' },
        clickStep('s_4', 'prompt'),
        { id: 's_5', type: 'ui.dialog', expectedMessage: ' Saved ' },
        clickStep('s_6', 'alert'),
      ],
      registry(),
    );
    expect(r.steps.map((s) => s.status)).toEqual(Array(6).fill('passed'));
    expect(r.steps.map((s) => s.output)).toEqual([
      'dismiss',
      'no',
      'accept',
      'Duplicate LEAD',
      'accept',
      'after alert',
    ]);
  });

  it('needs an open page', async () => {
    const { runSteps } = await import('../test-util');
    const r = await runSteps([{ id: 's_1', type: 'ui.dialog' }]);
    expect(r.steps[0]?.error?.message).toMatch(/No browser is open/);
  });
});
