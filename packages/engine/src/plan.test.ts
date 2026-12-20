import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemorySecretStore } from '@saral/metadata';
import { ProjectSchema, TestPlanSchema, type Step } from '@saral/model';
import {
  ExecutorRegistry,
  mergeShards,
  parseTags,
  resolveGrid,
  resolvePlan,
  resolveRunConfig,
  runPlan,
  runTests,
  slaOf,
  type StepExecutor,
} from './index';

let active = 0;
let peak = 0;
const fails = new Map<string, number>();
function registry() {
  const leaf = (type: Step['type'], fn: (step: Step) => Promise<void>): StepExecutor => ({
    type,
    schema: z.any(),
    async execute(step) {
      await fn(step);
      return {};
    },
  });
  return new ExecutorRegistry()
    .register(
      leaf('sleep', async (s) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, (s as { ms: number }).ms));
        active--;
      }),
    )
    .register(
      // `fail` with message "flaky:<key>:<n>" fails the first n times for that key.
      leaf('fail', async (s) => {
        const m = String((s as { message: string }).message);
        const [, key, n] = /^flaky:(\w+):(\d+)$/.exec(m) ?? [];
        if (key) {
          const seen = fails.get(key) ?? 0;
          fails.set(key, seen + 1);
          if (seen < Number(n)) throw new Error(`flaky ${key}`);
          return;
        }
        throw new Error(m);
      }),
    );
}

async function project(
  tests: Record<string, { steps: unknown[]; tags?: string[]; data?: unknown; evidence?: unknown }>,
) {
  const root = await mkdtemp(join(tmpdir(), 'saral-plan-'));
  await writeFile(join(root, 'saral.project.yaml'), 'version: 1\nname: P\n');
  for (const [rel, t] of Object.entries(tests)) {
    const abs = join(root, rel);
    await mkdir(join(abs, '..'), { recursive: true });
    const id = `t_${rel.replace(/\W/g, '').toLowerCase()}`;
    await writeFile(
      abs,
      JSON.stringify({
        id,
        name: id,
        steps: t.steps,
        tags: t.tags ?? [],
        ...(t.data ? { data: t.data } : {}),
        ...(t.evidence ? { evidence: t.evidence } : {}),
      }),
    );
  }
  return root;
}
const sleep = (id: string, ms = 40) => ({ id, type: 'sleep', ms });
const fail = (id: string, message: string) => ({ id, type: 'fail', message });
const base = { registry: registry(), secrets: new MemorySecretStore(), sessions: false as const };

describe('resolveRunConfig (CLI > env > plan > project)', () => {
  const project = ProjectSchema.parse({ name: 'P', version: 1, defaultEnvironment: 'dev' });
  const plan = TestPlanSchema.parse({
    name: 'p',
    include: ['tests'],
    environment: 'qa',
    workers: 3,
    retries: 1,
  });
  it('takes each setting from the first layer that has it', () => {
    expect(resolveRunConfig({}, null, project, {})).toMatchObject({
      environment: 'dev',
      workers: 1,
      browser: 'chromium',
    });
    expect(resolveRunConfig({}, plan, project, {})).toMatchObject({
      environment: 'qa',
      workers: 3,
      retries: 1,
    });
    const env = {
      SARAL_ENV: 'uat',
      SARAL_WORKERS: '2',
      SARAL_TAGS: 'smoke,!slow',
      SARAL_HEADLESS: 'true',
    };
    expect(resolveRunConfig({}, plan, project, env)).toMatchObject({
      environment: 'uat',
      workers: 2,
      headless: true,
      tags: { include: ['smoke'], exclude: ['slow'] },
    });
    expect(resolveRunConfig({ environment: 'prod', workers: 4 }, plan, project, env)).toMatchObject(
      {
        environment: 'prod',
        workers: 4,
      },
    );
    expect(() => resolveRunConfig({}, null, project, { SARAL_WORKERS: 'x' })).toThrow(
      /SARAL_WORKERS/,
    );
    expect(parseTags('a, !b')).toEqual({ include: ['a'], exclude: ['b'] });
  });
});

describe('resolvePlan', () => {
  it('folders, instances, tags, setup / teardown and settings by nearest scope', async () => {
    const root = await project({
      'tests/lead/A.test.yaml': { steps: [], tags: ['smoke'] },
      'tests/lead/B.test.yaml': { steps: [], tags: ['slow'] },
      'tests/acct/C.test.yaml': { steps: [], tags: ['smoke'] },
      'tests/setup/Login.test.yaml': { steps: [] },
    });
    const plan = TestPlanSchema.parse({
      name: 'p',
      browser: 'chrome',
      tagDefinitions: { smoke: { owner: 'QA', sla: { maxMs: 5 } } },
      folders: [
        {
          name: 'Leads',
          settings: { browser: 'firefox', retries: 2 },
          setup: ['tests/setup/Login.test.yaml'],
          tests: ['tests/lead'],
          folders: [
            {
              name: 'Acct',
              tests: [
                {
                  test: 'tests/acct/C.test.yaml',
                  name: 'C in IN',
                  rows: '{x} == 1',
                  settings: { environment: 'qa' },
                },
              ],
            },
          ],
        },
      ],
    });
    const items = await resolvePlan(root, plan, { tags: { include: [], exclude: ['slow'] } });
    expect(items.map((i) => [i.phase, i.test, i.group])).toEqual([
      ['setup', 'tests/setup/Login.test.yaml', 'Leads'],
      ['test', 'tests/lead/A.test.yaml', 'Leads'],
      ['test', 'tests/acct/C.test.yaml', 'Leads/Acct'],
    ]);
    expect(items[1]).toMatchObject({ browserName: 'firefox', retries: 2, sla: { maxMs: 5 } });
    expect(items[2]).toMatchObject({
      instance: 'C in IN',
      environment: 'qa',
      browserName: 'firefox',
      rowFilter: '{x} == 1',
    });
    const cli = await resolvePlan(
      root,
      plan,
      { tags: { include: ['smoke'], exclude: [] }, browser: 'edge' },
      { browser: true },
    );
    expect(cli.filter((i) => i.phase === 'test').every((i) => i.browserName === 'edge')).toBe(true);
  });
});

describe('runTests (M11 scheduling)', () => {
  it('B14: a test matched by a pattern and by its own path runs once', async () => {
    const root = await project({
      'tests/a/A.test.yaml': { steps: [] },
      'tests/b/B.test.yaml': { steps: [] },
    });
    const plan = TestPlanSchema.parse({
      name: 'p',
      include: ['tests/**/*.test.yaml', 'tests/a/A.test.yaml', 'tests/b'],
    });
    const items = await resolvePlan(root, plan, { tags: { include: [], exclude: [] } });
    expect(items.map((i) => i.test)).toEqual(['tests/a/A.test.yaml', 'tests/b/B.test.yaml']);
  });

  it('runs N tests at a time with workers', async () => {
    const tests = Object.fromEntries(
      [1, 2, 3, 4].map((n) => [`tests/T${n}.test.yaml`, { steps: [sleep(`s_${n}`, 80)] }]),
    );
    const root = await project(tests);
    peak = 0;
    const r = await runTests({
      ...base,
      projectRoot: root,
      tests: Object.keys(tests),
      title: 't',
      environment: null,
      workers: 2,
    });
    expect(r.status).toBe('passed');
    expect(peak).toBe(2);
    expect(new Set(r.tests.map((t) => t.worker))).toEqual(new Set([1, 2]));
    expect(r.workers).toBe(2);
  });

  it('retries a failed test and records attempts', async () => {
    const root = await project({ 'tests/F.test.yaml': { steps: [fail('s_1', 'flaky:retry:1')] } });
    const r = await runTests({
      ...base,
      projectRoot: root,
      tests: ['tests/F.test.yaml'],
      title: 't',
      environment: null,
      retries: 2,
    });
    expect(r.status).toBe('passed');
    expect(r.tests[0]?.attempts).toBe(2);
  });

  it('a failed setup skips its group; teardown still runs; SLA flags', async () => {
    const root = await project({
      'tests/S.test.yaml': { steps: [fail('s_1', 'no login')] },
      'tests/A.test.yaml': { steps: [] },
      'tests/Z.test.yaml': { steps: [] },
    });
    const r = await runTests({
      ...base,
      projectRoot: root,
      tests: [],
      title: 't',
      environment: null,
      items: [
        { test: 'tests/S.test.yaml', phase: 'setup', group: 'g' },
        { test: 'tests/A.test.yaml', group: 'g' },
        { test: 'tests/Z.test.yaml', phase: 'teardown', group: 'g' },
      ],
    });
    expect(r.tests.map((t) => t.status)).toEqual(['failed', 'failed', 'passed']);
    expect(r.tests[1]?.error?.name).toBe('SetupFailed');
    expect(r.totals).toEqual({ tests: 1, passed: 0, failed: 0, notRun: 1 });
    expect(slaOf({ expectedMs: 10, maxMs: 20 }, 15)).toEqual({
      expectedMs: 10,
      maxMs: 20,
      slow: true,
      breached: false,
    });
  });

  it('watchdog ends a test with no progress', async () => {
    const root = await project({ 'tests/W.test.yaml': { steps: [sleep('s_1', 400)] } });
    const r = await runTests({
      ...base,
      projectRoot: root,
      tests: ['tests/W.test.yaml'],
      title: 't',
      environment: null,
      watchdogMs: 100,
    });
    expect(r.tests[0]?.error?.message).toMatch(/watchdog/);
  });

  it('shares data rows across workers and merges them back in order', async () => {
    const root = await project({
      'tests/D.test.yaml': { steps: [sleep('s_1', 30)], data: { file: 'data/rows.csv' } },
    });
    await mkdir(join(root, 'data'));
    await writeFile(join(root, 'data', 'rows.csv'), 'n\n1\n2\n3\n4\n5\n');
    peak = 0;
    const r = await runTests({
      ...base,
      projectRoot: root,
      tests: ['tests/D.test.yaml'],
      title: 't',
      environment: null,
      workers: 2,
    });
    expect(r.tests[0]?.rows?.map((x) => x.index)).toEqual([1, 2, 3, 4, 5]);
    expect(r.tests[0]?.status).toBe('passed');
    expect(peak).toBe(2);
    expect(() => mergeShards([])).toThrow();
  });
});

describe('runPlan (Test Cycles)', () => {
  it('reruns failed tests and writes a consolidated report', async () => {
    fails.clear();
    const root = await project({
      'tests/Ok.test.yaml': { steps: [] },
      'tests/Flaky.test.yaml': { steps: [fail('s_1', 'flaky:cycle:1')] },
    });
    const plan = TestPlanSchema.parse({ name: 'reg', include: ['tests'], cycles: { count: 2 } });
    const config = resolveRunConfig({}, plan, ProjectSchema.parse({ name: 'P', version: 1 }), {});
    const r = await runPlan({ ...base, projectRoot: root, plan, config });
    expect(r.status).toBe('passed');
    expect(r.cycles?.map((c) => c.tests.length)).toEqual([2, 1]);
    const flaky = r.tests.find((t) => t.file?.includes('Flaky'));
    expect(flaky?.cycleHistory).toEqual(['failed', 'passed']);
  });

  it("passes the plan's Evidence; a test's own Evidence wins (M12a-6)", async () => {
    const root = await project({
      'tests/Plain.test.yaml': { steps: [] },
      'tests/Own.test.yaml': { steps: [], evidence: { video: 'off' } },
    });
    const plan = TestPlanSchema.parse({
      name: 'ev',
      include: ['tests'],
      evidence: { video: 'always', trace: 'off' },
    });
    const config = resolveRunConfig({}, plan, ProjectSchema.parse({ name: 'P', version: 1 }), {});
    const r = await runPlan({ ...base, projectRoot: root, plan, config });
    const by = (n: string) => r.tests.find((t) => t.file?.includes(n))?.evidence;
    expect(by('Plain')?.video).toEqual({ value: 'always', source: 'plan' });
    expect(by('Own')?.video).toEqual({ value: 'off', source: 'test' });
    expect(by('Own')?.trace).toEqual({ value: 'off', source: 'plan' });
  });
});

describe('resolveGrid', () => {
  it('builds cloud endpoints from secrets', async () => {
    const s = new MemorySecretStore();
    await s.set('bs', 'username', 'u');
    await s.set('bs', 'access_key', 'k');
    const bs = await resolveGrid(
      { kind: 'browserstack', secretRef: 'bs', capabilities: {} },
      'chrome',
      s,
    );
    expect(bs.endpoint).toMatch(/^wss:\/\/cdp\.browserstack\.com\/playwright\?caps=/);
    expect(decodeURIComponent(bs.endpoint)).toContain('"browserstack.accessKey":"k"');
    await expect(resolveGrid({ kind: 'selenium', capabilities: {} }, 'chrome', s)).rejects.toThrow(
      /url/,
    );
  });
});
