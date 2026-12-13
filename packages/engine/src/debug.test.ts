import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemorySecretStore } from '@saral/metadata';
import { TestCaseSchema, type Step } from '@saral/model';
import {
  ExecutorRegistry,
  RunControl,
  SessionStore,
  evaluate,
  flattenResults,
  recorderRefusals,
  runTestCase,
  runTests,
  type PauseInfo,
  type StepExecutor,
} from './index';

const order: string[] = [];
function registry() {
  const leaf = (type: Step['type']): StepExecutor => ({
    type,
    schema: z.any(),
    async execute(step, ctx) {
      order.push(step.id);
      if (step.type === 'setValues')
        for (const v of step.values) ctx.setVar(v.name, ctx.value(v.expr), v.scope);
      if (step.type === 'fail') throw new Error(ctx.text(step.message));
      return {};
    },
  });
  return new ExecutorRegistry()
    .register(leaf('setValues'))
    .register(leaf('fail'))
    .register({
      type: 'group',
      schema: z.any(),
      async execute(step, ctx) {
        const { results, failed } = await ctx.runSteps((step as { steps: Step[] }).steps);
        return { children: results, failed };
      },
    })
    .register({
      type: 'finally',
      schema: z.any(),
      async execute(step, ctx) {
        const { results, failed } = await ctx.runSteps((step as { steps: Step[] }).steps);
        return { children: results, failed };
      },
    });
}

const sv = (id: string, expr = `v-${id}`, name = id, scope?: string) => ({
  id,
  type: 'setValues',
  values: [{ name, expr, ...(scope ? { scope } : {}) }],
});

async function run(steps: unknown[], control?: RunControl) {
  order.length = 0;
  const test = TestCaseSchema.parse({ id: 't_dbg', name: 'Debug', steps });
  const root = await mkdtemp(join(tmpdir(), 'saral-debug-'));
  return runTestCase(test, {
    registry: registry(),
    projectRoot: root,
    secrets: new MemorySecretStore(),
    sessions: false,
    ...(control ? { control } : {}),
  });
}

/** Resolves on the next pause. */
const nextPause = (c: RunControl) =>
  new Promise<PauseInfo>((resolve) => {
    c.onPause = (i) => {
      if (i) resolve(i);
    };
  });

describe('RunControl (debugger)', () => {
  it('pauses at a breakpoint, shows variables, then continues', async () => {
    const c = new RunControl({ breakpoints: ['s_b'] });
    const paused = nextPause(c);
    const done = run([sv('s_a', 'one', 'A'), sv('s_b'), sv('s_c')], c);
    const info = await paused;
    expect(info).toMatchObject({ stepId: 's_b', reason: 'breakpoint' });
    expect(order).toEqual(['s_a']);
    expect(c.variables()).toContainEqual({ name: 'A', scope: 'test', value: 'one' });
    c.command({ kind: 'continue' });
    const r = await done;
    expect(r.status).toBe('passed');
    expect(order).toEqual(['s_a', 's_b', 's_c']);
  });

  it('step over runs a group as one step; step into enters it', async () => {
    const steps = [
      sv('s_a'),
      { id: 's_g', type: 'group', name: 'G', steps: [sv('s_g1'), sv('s_g2')] },
      sv('s_c'),
    ];
    const over = new RunControl({ breakpoints: ['s_a'] });
    let p = nextPause(over);
    let done = run(steps, over);
    await p;
    p = nextPause(over);
    over.command({ kind: 'stepOver' });
    expect((await p).stepId).toBe('s_g');
    p = nextPause(over);
    over.command({ kind: 'stepOver' });
    expect((await p).stepId).toBe('s_c');
    expect(order).toEqual(['s_a', 's_g', 's_g1', 's_g2'].filter((x) => x !== 's_g'));
    over.command({ kind: 'continue' });
    await done;

    const into = new RunControl({ breakpoints: ['s_g'] });
    p = nextPause(into);
    done = run(steps, into);
    await p;
    p = nextPause(into);
    into.command({ kind: 'stepInto' });
    expect((await p).stepId).toBe('s_g1');
    into.command({ kind: 'continue' });
    await done;
  });

  it('run to here pauses at the chosen step only', async () => {
    const c = new RunControl({ breakpoints: ['s_a'] });
    let p = nextPause(c);
    const done = run([sv('s_a'), sv('s_b'), sv('s_c')], c);
    await p;
    p = nextPause(c);
    c.command({ kind: 'runTo', stepId: 's_c' });
    expect(await p).toMatchObject({ stepId: 's_c', reason: 'runTo' });
    c.command({ kind: 'continue' });
    await done;
  });

  it('pause on failure stops after the failed step with its error', async () => {
    const c = new RunControl({ pauseOnFailure: true });
    const p = nextPause(c);
    const done = run([{ id: 's_f', type: 'fail', message: 'boom' }, sv('s_b')], c);
    expect(await p).toMatchObject({ stepId: 's_f', reason: 'failure', error: { message: 'boom' } });
    c.command({ kind: 'continue' });
    const r = await done;
    expect(r.status).toBe('failed');
    expect(r.steps[1]?.status).toBe('skipped');
  });

  it('edit and continue: the paused step runs as edited; a step that ran cannot change', async () => {
    const c = new RunControl({ breakpoints: ['s_b'] });
    const p = nextPause(c);
    const steps = [sv('s_a'), sv('s_b', 'old', 'B')];
    const done = run(steps, c);
    await p;
    const edited = {
      id: 's_b',
      type: 'setValues',
      values: [{ name: 'B', expr: 'new', scope: 'test' }],
    } as Step;
    c.patch(edited, steps[1] as Step);
    expect(() => c.patch(sv('s_a', 'x') as Step, steps[0] as Step)).toThrow(/already ran/);
    expect(() => c.patch({ ...edited, type: 'fail' } as Step, steps[1] as Step)).toThrow(
      /id and type/,
    );
    c.command({ kind: 'continue' });
    expect((await done).variables['B']).toBe('new');
  });

  it('stop while paused skips the rest (Finally too) and marks the test stopped', async () => {
    const c = new RunControl({ breakpoints: ['s_b'] });
    const p = nextPause(c);
    const done = run(
      [sv('s_a'), sv('s_b'), { id: 's_fin', type: 'finally', steps: [sv('s_f1')] }],
      c,
    );
    await p;
    await c.stop();
    const r = await done;
    expect(r.stopped).toBe(true);
    expect(r.status).toBe('failed');
    expect(r.steps.map((s) => [s.id, s.status, s.note])).toEqual([
      ['s_a', 'passed', undefined],
      ['s_b', 'skipped', 'Not run: the run was stopped'],
      ['s_fin', 'skipped', 'Not run: the run was stopped'],
    ]);
  });
});

describe('outcome and error functions (F127)', () => {
  it('TestOutcome, TestErrors and LastError see the failed steps; a Finally reads them', async () => {
    const r = await run([
      { id: 's_f', type: 'fail', message: 'first', options: { continueOnFail: true } },
      sv('s_o', '{TestOutcome()}', 'Outcome'),
      sv('s_l', '{LastError()}', 'Last'),
      sv('s_n', '{Count(TestErrors())}', 'N'),
      sv('s_id', '00QgK000004abcDUAQ', 'LeadId'),
    ]);
    expect(r.recordIds).toEqual(['00QgK000004abcDUAQ']);
    expect(r.variables).toMatchObject({ Outcome: 'failed', Last: 'fail: first', N: 1 });
    const env = { lookup: () => undefined, testName: 't', now: () => new Date(), env: {} };
    expect(evaluate('{TestOutcome()}', env)).toBe('passed');
    expect(evaluate('{LastError()}', env)).toBe('');
    expect(evaluate('{BrowserName()}', { ...env, browser: 'firefox' })).toBe('firefox');
  });
});

describe('runTests (several tests)', () => {
  it('shares the run scope with every test and the folder scope within a folder', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-runset-'));
    await writeFile(join(root, 'saral.project.yaml'), 'version: 1\nname: P\n');
    const t = (id: string, steps: unknown[]) =>
      `id: ${id}\nname: ${id}\nsteps: ${JSON.stringify(steps)}\n`;
    await mkdir(join(root, 'tests', 'a'), { recursive: true });
    await mkdir(join(root, 'tests', 'b'), { recursive: true });
    await writeFile(
      join(root, 'tests', 'a', 'One.test.yaml'),
      t('t_one', [sv('s_1', 'r', 'R', 'run'), sv('s_2', 'f', 'F', 'folder')]),
    );
    await writeFile(
      join(root, 'tests', 'a', 'Two.test.yaml'),
      t('t_two', [sv('s_3', '{R}{F}', 'Seen')]),
    );
    await writeFile(
      join(root, 'tests', 'b', 'Three.test.yaml'),
      t('t_three', [sv('s_4', '{R}{IsEmpty(GetEnvironmentVariable("x"))}', 'Seen')]),
    );
    await mkdir(join(root, '.saral'), { recursive: true });
    await writeFile(
      join(root, '.saral', 'recorder-log.jsonl'),
      '{"test":"tests/a/One.test.yaml","reason":"moved","at":"x"}\n{"test":"tests/a/One.test.yaml","reason":"moved","at":"y"}\n',
    );
    const events: string[] = [];
    const report = await runTests({
      projectRoot: root,
      tests: ['tests/a/One.test.yaml', 'tests/a/Two.test.yaml', 'tests/b/Three.test.yaml'],
      title: 'tests',
      environment: null,
      registry: registry(),
      secrets: new MemorySecretStore(),
      sessions: false,
      onEvent: (e) => events.push(e.kind),
    });
    expect(report.status).toBe('passed');
    expect(report.totals).toEqual({ tests: 3, passed: 3, failed: 0, notRun: 0 });
    expect(report.tests[1]?.variables['Seen']).toBe('rf');
    expect(flattenResults(report.tests[2]?.steps ?? [])[0]?.status).toBe('passed');
    expect(report.recorderRefusals).toEqual({ 'tests/a/One.test.yaml': 2 });
    expect(events.filter((e) => e === 'testEnd')).toHaveLength(3);
    expect(JSON.parse(await readFile(join(report.outDir, 'run.json'), 'utf8')).runId).toBe(
      report.runId,
    );
    expect(await recorderRefusals(join(root, 'none'))).toEqual({});
  });
});

describe('SessionStore (Session reuse)', () => {
  it('encrypts the saved session with a keychain key and reads it back', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-sess-'));
    const secrets = new MemorySecretStore();
    const store = new SessionStore(root, secrets);
    const fakeContext = {
      storageState: async () => ({ cookies: [{ name: 'sid', value: 'SECRET-SID' }], origins: [] }),
    } as never;
    expect(await store.load('Admin', 'chromium')).toBeNull();
    await store.save('Admin', 'chromium', 'https://x.my.salesforce.com', fakeContext);
    const raw = await readFile(store.path('Admin', 'chromium'));
    expect(raw.toString('latin1')).not.toContain('SECRET-SID');
    const back = await store.load('Admin', 'chromium');
    expect(back?.instanceUrl).toBe('https://x.my.salesforce.com');
    expect(back?.state.cookies[0]?.value).toBe('SECRET-SID');
    // Another key (another machine / keychain) cannot read it.
    expect(
      await new SessionStore(root, new MemorySecretStore()).load('Admin', 'chromium'),
    ).toBeNull();
    await store.drop('Admin', 'chromium');
    expect(await store.load('Admin', 'chromium')).toBeNull();
  });
});
