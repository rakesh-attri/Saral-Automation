import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemorySecretStore } from '@saral/metadata';
import { createProject, saveFile } from '@saral/model/node';
import type { RunEventDto } from '../shared/ipc';
import { createDocumentStore } from './documents';
import { createPlan, readPlan, savePlan } from './plans';
import { createRunHost } from './runs';

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function project() {
  const dir = await mkdtemp(join(tmpdir(), 'saral-plans-'));
  temps.push(dir);
  await createProject(dir, 'Plans');
  await saveFile(dir, 'tests/a/Pass.test.yaml', 'test', {
    id: 't_pass',
    name: 'Pass',
    tags: ['smoke'],
    steps: [{ id: 's_p1', type: 'setValues', values: [{ name: 'A', expr: '1' }] }],
  });
  await saveFile(dir, 'tests/a/Fail.test.yaml', 'test', {
    id: 't_fail',
    name: 'Fail',
    steps: [{ id: 's_f1', type: 'fail', message: 'nope' }],
  });
  return dir;
}

describe('Plan editor files', () => {
  it('creates, reads and saves a plan; refuses invalid plans and other files', async () => {
    const root = await project();
    const rel = await createPlan(root, 'nightly');
    expect(rel).toBe('plans/nightly.plan.yaml');
    await expect(createPlan(root, 'nightly')).rejects.toThrow(/already exists/);
    await expect(createPlan(root, '../x')).rejects.toThrow(/Plan name/);
    const d = await readPlan(root, rel);
    expect(d.plan?.include).toEqual(['tests/**/*.test.yaml']);
    expect(d.plan?.workers).toBe(1);

    const saved = await savePlan(root, rel, {
      ...d.plan,
      include: [],
      workers: 2,
      folders: [
        {
          name: 'Leads',
          tests: [{ test: 'tests/a/Pass.test.yaml', name: 'Pass IN', rows: "{row.C} == 'IN'" }],
          settings: { retries: 1, sla: { maxMs: 5000 } },
        },
      ],
      cycles: { count: 1, rerun: 'failedAndSkipped' },
      tagDefinitions: { smoke: { owner: 'QA', area: 'Sales' } },
    });
    expect(saved.error).toBeNull();
    expect(saved.plan?.folders[0]?.settings?.sla?.maxMs).toBe(5000);
    const text = await readFile(join(root, rel), 'utf8');
    expect(text).toContain('workers: 2');
    expect(text).toContain('Pass IN');

    // Validated with TestPlanSchema: nothing written.
    await expect(
      savePlan(root, rel, { name: 'nightly', workers: 0, include: ['x'] }),
    ).rejects.toThrow(/not valid/);
    await expect(savePlan(root, rel, { name: 'nightly' })).rejects.toThrow(/include/);
    expect(await readFile(join(root, rel), 'utf8')).toBe(text);
    await expect(readPlan(root, 'tests/a/Pass.test.yaml')).rejects.toThrow(/Not a test plan/);
    await expect(readPlan(root, '../plans/x.plan.yaml')).rejects.toThrow(/Not a test plan/);
  });

  it('reports a plan that does not validate with its source', async () => {
    const root = await project();
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir(join(root, 'plans'), { recursive: true });
    await writeFile(join(root, 'plans', 'bad.plan.yaml'), 'name: bad\nworkers: zero\n');
    const d = await readPlan(root, 'plans/bad.plan.yaml');
    expect(d.plan).toBeNull();
    expect(d.error).toBeTruthy();
    expect(d.source).toContain('workers: zero');
  });
});

describe('Run plan', () => {
  it('runs a plan with a Test Cycle, streams cycle events and writes the Consolidated report', async () => {
    const root = await project();
    await saveFile(root, 'plans/ci.plan.yaml', 'plan', {
      name: 'ci',
      folders: [{ name: 'All', tests: ['tests/a/Pass.test.yaml', 'tests/a/Fail.test.yaml'] }],
      cycles: { count: 1 },
    });
    const events: RunEventDto[] = [];
    const h = createRunHost({
      secrets: new MemorySecretStore(),
      docs: createDocumentStore({ emit: () => undefined }),
      emit: (e) => events.push(e),
      env: {},
    });
    const info = await h.startPlan(root, { plan: 'plans/ci.plan.yaml', environment: null });
    expect(info.plan).toBe('plans/ci.plan.yaml');
    expect(info.tests).toEqual(['tests/a/Pass.test.yaml', 'tests/a/Fail.test.yaml']);
    expect(info.labels).toEqual(['All · tests/a/Pass.test.yaml', 'All · tests/a/Fail.test.yaml']);
    const report = await h.wait(info.runId);
    expect(report?.status).toBe('failed');
    expect(report?.cycles?.length).toBe(2);
    expect(events).toContainEqual({ runId: info.runId, kind: 'cycle', cycle: 2, tests: 1 });
    // Cycle 2's rerun of Fail gets a new row after the first pass.
    const starts = events.filter((e) => e.kind === 'testStart');
    expect(starts.map((e) => e.kind === 'testStart' && [e.index, e.file, e.label])).toEqual([
      [0, 'tests/a/Pass.test.yaml', undefined],
      [1, 'tests/a/Fail.test.yaml', undefined],
      [2, 'tests/a/Fail.test.yaml', 'tests/a/Fail.test.yaml · cycle 2'],
    ]);
    const end = events.find((e) => e.kind === 'end');
    expect(end?.kind === 'end' && end.cycles).toBe(2);
    expect(end?.kind === 'end' && Object.keys(end.reports).sort()).toEqual([
      'csv',
      'html',
      'json',
      'junit',
    ]);
    expect(end?.kind === 'end' && end.summary.outDir).toContain(join('results', 'plans'));

    await expect(
      h.startPlan(root, { plan: 'tests/a/Pass.test.yaml', environment: null }),
    ).rejects.toThrow(/Not a test plan/);
  });

  it('Run target picks override the plan; Stop ends the run', async () => {
    const root = await project();
    await saveFile(root, 'environments/qa.yaml', 'environment', { name: 'qa', connections: {} });
    await saveFile(root, 'tests/a/Slow.test.yaml', 'test', {
      id: 't_slow',
      name: 'Slow',
      steps: [
        { id: 's_s1', type: 'sleep', ms: 1500 },
        { id: 's_s2', type: 'sleep', ms: 1500 },
      ],
    });
    await saveFile(root, 'plans/slow.plan.yaml', 'plan', {
      name: 'slow',
      include: ['tests/a/Slow.test.yaml'],
    });
    const events: RunEventDto[] = [];
    const h = createRunHost({
      secrets: new MemorySecretStore(),
      docs: createDocumentStore({ emit: () => undefined }),
      emit: (e) => events.push(e),
      env: {},
    });
    const info = await h.startPlan(root, { plan: 'plans/slow.plan.yaml', environment: 'qa' });
    await new Promise((r) => setTimeout(r, 300));
    await h.stop(info.runId);
    const report = await h.wait(info.runId);
    expect(report?.status).toBe('stopped');
    expect(report?.environment).toBe('qa');
  }, 20_000);
});
