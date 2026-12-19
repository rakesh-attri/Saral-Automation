import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemorySecretStore } from '@saral/metadata';
import { TestCaseSchema, type Step } from '@saral/model';
import {
  AssertionFailedError,
  ExecutorRegistry,
  VariableStore,
  assertValue,
  check,
  flattenResults,
  parseLocaleNumber,
  runTestCase,
  withTimeout,
  type StepExecutor,
} from './index';

/** Fake executors keyed on step types, so the runner can be tested without a browser. */
function registry(behaviour: (step: Step, attempt: number) => Promise<unknown>) {
  const attempts = new Map<string, number>();
  const leaf = (type: Step['type']): StepExecutor => ({
    type,
    schema: z.any(),
    async execute(step, ctx) {
      const n = (attempts.get(step.id) ?? 0) + 1;
      attempts.set(step.id, n);
      if (step.type === 'setValues')
        for (const v of step.values) ctx.setVar(v.name, ctx.value(v.expr), v.scope);
      return { output: await behaviour(step, n) };
    },
  });
  const container = (type: Step['type']): StepExecutor => ({
    type,
    schema: z.any(),
    async execute(step, ctx) {
      const { results, failed } = await ctx.runSteps((step as { steps: Step[] }).steps);
      return { children: results, failed };
    },
  });
  return {
    attempts,
    registry: new ExecutorRegistry()
      .register(leaf('setValues'))
      .register(leaf('assert'))
      .register(container('group')),
  };
}

const sv = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'setValues',
  values: [{ name: id, expr: `v-${id}` }],
  ...extra,
});

async function run(
  steps: unknown[],
  behaviour: (s: Step, n: number) => Promise<unknown>,
  opts = {},
) {
  const test = TestCaseSchema.parse({ id: 't_run', name: 'Runner', steps });
  const r = registry(behaviour);
  const root = await mkdtemp(join(tmpdir(), 'saral-runner-'));
  const result = await runTestCase(test, {
    registry: r.registry,
    projectRoot: root,
    secrets: new MemorySecretStore(),
    retryDelayMs: 1,
    ...opts,
  });
  return { result, attempts: r.attempts };
}

describe('runner', () => {
  it('runs with the resolved Evidence: run options > test > plan > project (M12a-6)', async () => {
    const test = TestCaseSchema.parse({
      id: 't_ev',
      name: 'Evidence',
      evidence: { video: 'onFailure', screenshots: 'always' },
      steps: [sv('s_a')],
    });
    const root = await mkdtemp(join(tmpdir(), 'saral-runner-'));
    const base = {
      registry: registry(async () => undefined).registry,
      projectRoot: root,
      secrets: new MemorySecretStore(),
    };
    const plain = await runTestCase(test, {
      ...base,
      planEvidence: { video: 'always', trace: 'always' },
      projectEvidence: { trace: 'off', screenshotArea: 'fullPage' },
    });
    expect(plain.evidence).toEqual({
      screenshots: { value: 'always', source: 'test' },
      screenshotArea: { value: 'fullPage', source: 'project' },
      video: { value: 'onFailure', source: 'test' },
      trace: { value: 'always', source: 'plan' },
    });
    const run = await runTestCase(test, { ...base, evidence: { video: 'off' } });
    expect(run.evidence?.video).toEqual({ value: 'off', source: 'run' });
    expect(run.evidence?.trace).toEqual({ value: 'onFailure', source: 'default' });
  });

  it('runs steps in order, stores outputs and variables', async () => {
    const { result } = await run(
      [sv('s_a'), sv('s_b', { options: { saveTo: 'out' } })],
      async (s) => s.id,
    );
    expect(result.status).toBe('passed');
    expect(result.steps.map((s) => s.status)).toEqual(['passed', 'passed']);
    expect(result.variables).toMatchObject({ s_a: 'v-s_a', s_b: 'v-s_b', out: 's_b' });
    expect(result.steps[1]?.output).toBe('s_b');
  });

  it('stops at the first failure; continueOnFail keeps going but the test fails', async () => {
    const boom = async (s: Step) => {
      if (s.id.startsWith('s_x')) throw new Error(`bad ${s.id}`);
    };
    const stop = await run([sv('s_x1'), sv('s_b')], boom);
    expect(stop.result.status).toBe('failed');
    expect(stop.result.steps.map((s) => s.status)).toEqual(['failed', 'skipped']);
    expect(stop.result.steps[1]?.note).toBe('Not run: an earlier step failed');
    expect(stop.result.steps[0]?.error?.message).toBe('bad s_x1');
    const cont = await run([sv('s_x1', { options: { continueOnFail: true } }), sv('s_b')], boom);
    expect(cont.result.steps.map((s) => s.status)).toEqual(['failed', 'passed']);
    expect(cont.result.status).toBe('failed');
  });

  it('retries per step and from the auto-retry setting', async () => {
    const flaky = async (s: Step, n: number) => {
      if (n < 3) throw new Error(`flaky ${s.id}`);
    };
    const own = await run([sv('s_a', { options: { retries: 2 } })], flaky);
    expect(own.result.steps[0]).toMatchObject({ status: 'passed', attempts: 3 });
    const none = await run([sv('s_a')], flaky);
    expect(none.result.steps[0]).toMatchObject({ status: 'failed', attempts: 1 });
    const auto = await run([sv('s_a')], flaky, { autoRetries: 2 });
    expect(auto.result.steps[0]).toMatchObject({ status: 'passed', attempts: 3 });
  });

  it('times out slow steps', async () => {
    const { result } = await run(
      [sv('s_a', { waits: { timeoutMs: 50 } })],
      () => new Promise((r) => setTimeout(r, 1000)),
    );
    expect(result.steps[0]?.error?.name).toBe('StepTimeoutError');
  });

  it('skips disabled steps and nests container results', async () => {
    const { result } = await run(
      [
        {
          id: 's_g',
          type: 'group',
          name: 'G',
          steps: [sv('s_a'), sv('s_b', { options: { disabled: true } })],
        },
        { id: 's_g2', type: 'group', name: 'G2', steps: [sv('s_x')] },
      ],
      async (s) => {
        if (s.id === 's_x') throw new Error('child failed');
      },
    );
    expect(result.steps[0]?.children.map((c) => c.status)).toEqual(['passed', 'skipped']);
    expect(result.steps[1]?.status).toBe('failed');
    expect(flattenResults(result.steps).map((s) => s.id)).toEqual([
      's_g',
      's_a',
      's_b',
      's_g2',
      's_x',
    ]);
  });

  it('skips a disabled container without running its children', async () => {
    const { result } = await run(
      [{ id: 's_g', type: 'group', name: 'G', disabled: true, steps: [sv('s_a')] }, sv('s_b')],
      async (s) => {
        if (s.id === 's_a') throw new Error('should not run');
      },
    );
    expect(result.status).toBe('passed');
    expect(result.steps.map((s) => s.status)).toEqual(['skipped', 'passed']);
    expect(result.steps[0]?.children).toEqual([]);
  });

  it('evaluates expressions against env and test variables', async () => {
    const { result } = await run(
      [
        {
          id: 's_a',
          type: 'setValues',
          values: [{ name: 'greeting', expr: 'Hi {who} {Upper(who)}' }],
        },
      ],
      async () => undefined,
      { variables: { env: { who: 'ada' } } },
    );
    expect(result.variables['greeting']).toBe('Hi ada ADA');
  });

  it('withTimeout resolves fast work', async () => {
    await expect(withTimeout(Promise.resolve(1), 100)).resolves.toBe(1);
  });
});

describe('variables', () => {
  it('looks up test → reusable → plan → env; case-insensitive fallback', () => {
    const v = new VariableStore({ env: { a: 'env', b: 'env' }, plan: { a: 'plan' } });
    v.set('a', 'test');
    expect(v.get('a')).toBe('test');
    expect(v.get('b')).toBe('env');
    expect(v.get('B')).toBe('env');
    expect(v.scopeOf('a')).toBe('test');
    expect(v.snapshot()).toEqual({ a: 'test', b: 'env' });
    expect(v.get('zzz')).toBeUndefined();
  });
});

describe('compare operators and ignore case', () => {
  it('compares numbers for each operator', () => {
    expect(check('9', 'lessThan', '10')).toBe(true);
    expect(check('10', 'lessThan', '10')).toBe(false);
    expect(check('10', 'lessOrEqual', '10')).toBe(true);
    expect(check('11', 'lessOrEqual', '10')).toBe(false);
    expect(check('10.5', 'greaterThan', '10')).toBe(true);
    expect(check('10', 'greaterThan', '10')).toBe(false);
    expect(check('10', 'greaterOrEqual', '10')).toBe(true);
    expect(check('9', 'greaterOrEqual', '10')).toBe(false);
    expect(check(2, 'lessThan', 10)).toBe(true); // numbers, not text ("2" > "10" as text)
  });
  it('reads numbers in the given locale', () => {
    expect(parseLocaleNumber('1.234,5', 'de-DE')).toBe(1234.5);
    expect(parseLocaleNumber('1,234.5', 'en-US')).toBe(1234.5);
    expect(parseLocaleNumber('1 234,5', 'fr-FR')).toBe(1234.5);
    expect(parseLocaleNumber('EUR 1.234,50', 'de-DE')).toBe(1234.5);
    expect(parseLocaleNumber('$1,200', 'en-US')).toBe(1200);
    expect(parseLocaleNumber('-3,5 %', 'de-DE')).toBe(-3.5);
    expect(parseLocaleNumber('(42)', 'en-US')).toBe(-42);
    expect(parseLocaleNumber('abc', 'en-US')).toBeNaN();
    expect(parseLocaleNumber('', 'en-US')).toBeNaN();
    expect(check('1.234,5', 'greaterThan', '1.000', { locale: 'de-DE' })).toBe(true);
    expect(check('1.234,5', 'equals', '1234.5', { locale: 'de-DE' })).toBe(false); // text op
    expect(check('1.234,5', 'lessOrEqual', '1234,5', { locale: 'de-DE' })).toBe(true);
  });
  it('fails with both values and says which one is not a number', () => {
    expect(() => assertValue('12', 'lessThan', '10', 'Amount')).toThrow(
      'Amount: expected "12" to be less than "10"',
    );
    expect(() => assertValue('n/a', 'greaterThan', '1,5', undefined, { locale: 'de-DE' })).toThrow(
      'expected "n/a" to be greater than "1,5" ("n/a" is not a number in de-DE)',
    );
  });
  it('ignores case for the text operators', () => {
    expect(check('Open', 'equals', 'OPEN')).toBe(false);
    expect(check('Open', 'equals', 'OPEN', { ignoreCase: true })).toBe(true);
    expect(check('Open', 'notEquals', 'open', { ignoreCase: true })).toBe(false);
    expect(check('Hello World', 'contains', 'WORLD', { ignoreCase: true })).toBe(true);
    expect(check('Hello', 'notContains', 'HELL', { ignoreCase: true })).toBe(false);
    expect(check('Hello', 'matches', '^hel', { ignoreCase: true })).toBe(true);
    expect(() => assertValue('a', 'equals', 'B', undefined, { ignoreCase: true })).toThrow(
      'expected "a" to equal "B" (ignoring case)',
    );
  });
  it('legacy test files still load and run the old operators', () => {
    const t = TestCaseSchema.parse({
      id: 't_old',
      name: 'Old',
      steps: [
        { id: 's_1', type: 'assert', actual: 'x', op: 'equals', expected: 'x' },
        { id: 's_2', type: 'assert', actual: '', op: 'empty' },
      ],
    });
    expect(t.steps.map((s) => (s.type === 'assert' ? s.op : null))).toEqual(['equals', 'empty']);
    expect(t.steps[0]).not.toHaveProperty('ignoreCase');
  });
});

describe('test error mode', () => {
  const failing = async (s: Step) => {
    if (s.id === 's_b') throw new Error('boom');
    return s.id;
  };
  const three = () => [sv('s_a'), sv('s_b'), sv('s_c')];

  it('continue: runs every step after a failure and reports the test failed', async () => {
    const test = TestCaseSchema.parse({
      id: 't_c',
      name: 'C',
      onError: 'continue',
      steps: three(),
    });
    const r = registry(failing);
    const result = await runTestCase(test, {
      registry: r.registry,
      projectRoot: await mkdtemp(join(tmpdir(), 'saral-onerror-')),
      secrets: new MemorySecretStore(),
      retryDelayMs: 1,
    });
    expect(result.steps.map((s) => s.status)).toEqual(['passed', 'failed', 'passed']);
    expect(result.status).toBe('failed');
  });

  it('continue also applies inside groups', async () => {
    const test = TestCaseSchema.parse({
      id: 't_g',
      name: 'G',
      onError: 'continue',
      steps: [{ id: 's_g', type: 'group', name: 'G', steps: three() }, sv('s_d')],
    });
    const r = registry(failing);
    const result = await runTestCase(test, {
      registry: r.registry,
      projectRoot: await mkdtemp(join(tmpdir(), 'saral-onerror-')),
      secrets: new MemorySecretStore(),
      retryDelayMs: 1,
    });
    expect(flattenResults(result.steps).map((s) => `${s.id}:${s.status}`)).toEqual([
      's_g:failed',
      's_a:passed',
      's_b:failed',
      's_c:passed',
      's_d:passed',
    ]);
  });

  it('skip stops at the failure; inherit takes the run setting (default skip)', async () => {
    for (const [onError, runSetting, expected] of [
      ['skip', 'continue', ['passed', 'failed', 'skipped']],
      ['inherit', undefined, ['passed', 'failed', 'skipped']],
      ['inherit', 'continue', ['passed', 'failed', 'passed']],
      [undefined, 'continue', ['passed', 'failed', 'passed']],
    ] as const) {
      const test = TestCaseSchema.parse({
        id: 't_s',
        name: 'S',
        ...(onError ? { onError } : {}),
        steps: three(),
      });
      const r = registry(failing);
      const result = await runTestCase(test, {
        registry: r.registry,
        projectRoot: await mkdtemp(join(tmpdir(), 'saral-onerror-')),
        secrets: new MemorySecretStore(),
        retryDelayMs: 1,
        ...(runSetting ? { onError: runSetting } : {}),
      });
      expect(result.steps.map((s) => s.status)).toEqual(expected);
      expect(result.status).toBe('failed');
    }
  });
});

describe('assertions', () => {
  it('compares as trimmed text', () => {
    expect(check(' New ', 'equals', 'New')).toBe(true);
    expect(check(5, 'equals', '5')).toBe(true);
    expect(check('abc', 'contains', 'b')).toBe(true);
    expect(check('abc', 'notContains', 'x')).toBe(true);
    expect(check('abc', 'matches', '^a.c$')).toBe(true);
    expect(check('', 'empty')).toBe(true);
    expect(check('x', 'notEmpty')).toBe(true);
    expect(check('x', 'notEquals', 'y')).toBe(true);
    expect(() => assertValue('Open', 'equals', 'New', 'Status')).toThrow(
      new AssertionFailedError('Status: expected "Open" to equal "New"', 'Open', 'New'),
    );
  });
});

describe('M12a-5: Step timing and Failure summary', () => {
  it('splits a leaf step into wait and action time; the test gets a failure summary', async () => {
    const { result } = await run(
      [sv('s_a'), { id: 's_b', type: 'assert', actual: '{s_a}', op: 'equals', expected: 'no' }],
      async (s) => {
        if (s.type === 'assert')
          throw new AssertionFailedError('Expected "no", got "v-s_a"', 'v-s_a', 'no');
        await new Promise((r) => setTimeout(r, 40));
        return undefined;
      },
    );
    const all = flattenResults(result.steps);
    const a = all.find((s) => s.id === 's_a');
    expect(a?.timing?.actionMs).toBeGreaterThanOrEqual(35);
    expect(a?.timing?.waitMs).toBeGreaterThanOrEqual(0);
    expect(result.failure).toMatchObject({
      kind: 'step',
      stepId: 's_b',
      message: 'Expected "no", got "v-s_a"',
    });
    expect(result.failure?.text).toMatch(/^Step ".+" failed: Expected "no", got "v-s_a"$/);
  });

  it('a step whose browser closed says so plainly and is not retried', async () => {
    const { result, attempts } = await run([sv('s_a', { options: { retries: 2 } })], async () => {
      throw new Error('locator.click: Target page, context or browser has been closed');
    });
    const a = flattenResults(result.steps).find((s) => s.id === 's_a');
    expect(a?.error?.name).toBe('BrowserClosed');
    expect(a?.error?.message).toMatch(/^The browser closed while step ".+" was running$/);
    expect(attempts.get('s_a')).toBe(1);
    expect(result.failure).toMatchObject({ kind: 'browserClosed', stepId: 's_a' });
  });
});
