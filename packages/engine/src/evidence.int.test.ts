import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemorySecretStore } from '@saral/metadata';
import { TestCaseSchema, type Evidence, type Step } from '@saral/model';
import { ExecutorRegistry, runTestCase, type StepExecutor } from './index';

/**
 * Screenshot precedence on a real page (M12a-6): an explicit step Behaviour (Never / Always /
 * Before & after) wins over Run options; Inherit steps take Run options first.
 */
let browser: Browser;
let context: BrowserContext;
let page: Page;
let root = '';

beforeAll(async () => {
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
}, 60_000);
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.setContent('<h1>Evidence</h1>');
  root = await mkdtemp(join(tmpdir(), 'saral-evidence-'));
});
afterEach(async () => {
  await context?.close();
  await rm(root, { recursive: true, force: true });
});

/** A leaf step that passes, or fails when its id starts with `s_x`. */
const leaf: StepExecutor = {
  type: 'setValues',
  schema: z.any(),
  async execute(step: Step) {
    if (step.id.startsWith('s_x')) throw new Error(`planned failure ${step.id}`);
    return {};
  },
};

const step = (id: string, screenshot: string) => ({
  id,
  type: 'setValues',
  values: [{ name: 'X', expr: '1' }],
  options: { screenshot, continueOnFail: true },
});

async function run(steps: unknown[], evidence: Evidence) {
  const test = TestCaseSchema.parse({ id: 't_ev', name: 'Evidence', steps });
  const result = await runTestCase(test, {
    registry: new ExecutorRegistry().register(leaf),
    projectRoot: root,
    secrets: new MemorySecretStore(),
    sessions: false,
    // The page the steps screenshot (an embedding browser, left open by the run).
    browser: { connection: 'Web', browser: { context, page } },
    evidence,
  });
  return Object.fromEntries(result.steps.map((s) => [s.id, s.screenshots.length]));
}

describe('screenshot precedence (M12a-6)', () => {
  it('Run options Never: explicit Always / Before & after still screenshot, Inherit does not', async () => {
    const shots = await run(
      [
        step('s_always', 'always'),
        step('s_ba', 'beforeAfter'),
        step('s_inherit', 'inherit'),
        step('s_xinherit', 'inherit'),
      ],
      { screenshots: 'never' },
    );
    expect(shots).toEqual({ s_always: 1, s_ba: 2, s_inherit: 0, s_xinherit: 0 });
  });

  it('Run options Always: explicit Never stays off, Inherit takes the Run option', async () => {
    const shots = await run(
      [step('s_never', 'never'), step('s_xnever', 'never'), step('s_inherit', 'inherit')],
      { screenshots: 'always' },
    );
    expect(shots).toEqual({ s_never: 0, s_xnever: 0, s_inherit: 1 });
  });

  it('Run options win over the test for Inherit steps; no Run option: the test decides', async () => {
    const steps = [step('s_inherit', 'inherit'), step('s_xinherit', 'inherit')];
    // The test says Always; Run options say On failure → only the failed step.
    const withRun = TestCaseSchema.parse({
      id: 't_ev2',
      name: 'Evidence 2',
      evidence: { screenshots: 'always' },
      steps,
    });
    const opts = {
      registry: new ExecutorRegistry().register(leaf),
      projectRoot: root,
      secrets: new MemorySecretStore(),
      sessions: false as const,
      browser: { connection: 'Web', browser: { context, page } },
    };
    const a = await runTestCase(withRun, { ...opts, evidence: { screenshots: 'onFailure' } });
    expect(a.steps.map((s) => s.screenshots.length)).toEqual([0, 1]);
    const b = await runTestCase(withRun, opts);
    expect(b.steps.map((s) => s.screenshots.length)).toEqual([1, 1]);
  });
});
