import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemorySecretStore } from '@saral/metadata';
import { createProject, saveFile } from '@saral/model/node';
import type { RunEventDto } from '../shared/ipc';
import { createDocumentStore } from './documents';
import { createRunHost } from './runs';

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const sv = (id: string, name: string, expr: string, scope = 'test') => ({
  id,
  type: 'setValues',
  values: [{ name, expr, scope }],
});

async function project() {
  const dir = await mkdtemp(join(tmpdir(), 'saral-runs-'));
  temps.push(dir);
  await createProject(dir, 'Runs');
  await saveFile(dir, 'tests/a/Pass.test.yaml', 'test', {
    id: 't_pass',
    name: 'Pass',
    steps: [sv('s_p1', 'Shared', 'from-pass', 'run'), sv('s_p2', 'B', 'old')],
  });
  await saveFile(dir, 'tests/a/Fail.test.yaml', 'test', {
    id: 't_fail',
    name: 'Fail',
    steps: [sv('s_f0', 'Seen', '{Shared}'), { id: 's_f1', type: 'fail', message: 'nope' }],
  });
  return dir;
}

function host(extra: Partial<Parameters<typeof createRunHost>[0]> = {}) {
  const events: RunEventDto[] = [];
  const opened: string[] = [];
  const docs = createDocumentStore({ emit: () => undefined });
  const h = createRunHost({
    secrets: new MemorySecretStore(),
    docs,
    emit: (e) => events.push(e),
    openPath: async (p) => void opened.push(p),
    ...extra,
  });
  return { h, events, opened, docs };
}

const base = { environment: null, debug: false, breakpoints: [], pauseOnFailure: false };

describe('run host: Run test from the Docked Recorder (M12a-1)', () => {
  it("runs in the Recorder's browser by default with recording muted; Fresh browser does not", async () => {
    const root = await project();
    const muted: boolean[] = [];
    let mutedNow = false;
    let mutes = 0;
    const whileRunning = async <T>(fn: () => Promise<T>): Promise<T> => {
      mutes++;
      mutedNow = true;
      try {
        return await fn();
      } finally {
        mutedNow = false;
      }
    };
    const { h, events } = host({
      recorderBrowser: () => ({
        root,
        connection: 'AdminDev',
        // The Recorder's open browser; these steps never touch the page.
        browser: { context: { on: () => undefined }, page: { on: () => undefined } } as never,
        whileRunning,
      }),
      emit: (e) => {
        if (e.kind === 'step') muted.push(mutedNow);
        events.push(e);
      },
    });
    const tests = ['tests/a/Pass.test.yaml'];
    const info = await h.start(root, { ...base, tests, title: 'Pass', inRecorder: true });
    expect(info.inRecorder).toBe('AdminDev');
    expect((await h.wait(info.runId))?.totals.passed).toBe(1);
    expect(mutes).toBe(1);
    expect(muted.length).toBeGreaterThan(0);
    expect(muted.every(Boolean)).toBe(true);

    const fresh = await h.start(root, { ...base, tests, title: 'Pass', inRecorder: false });
    expect(fresh.inRecorder).toBeUndefined();
    await h.wait(fresh.runId);
    expect(mutes).toBe(1);
  });
});

describe('run host: Run from here (M12a-1b)', () => {
  it('runs the step and the ones after it; a variable only skipped steps set says so', async () => {
    const root = await project();
    await saveFile(root, 'tests/a/Vars.test.yaml', 'test', {
      id: 't_vars',
      name: 'Vars',
      steps: [
        sv('s_v1', 'Greeting', 'hi'),
        sv('s_v2', 'Other', 'x'),
        sv('s_v3', 'Reply', '{Greeting} back'),
      ],
    });
    const { h } = host();
    const ok = await h.start(root, {
      ...base,
      tests: ['tests/a/Vars.test.yaml'],
      title: 'from s_v2',
      fromStepId: 's_v2',
    });
    const r = await h.wait(ok.runId);
    const t = r?.tests[0];
    expect(t?.status).toBe('failed');
    expect(t?.variables['Other']).toBe('x');
    expect(t?.variables['Greeting']).toBeUndefined();
    expect(JSON.stringify(t)).toContain(
      'Variable \\"Greeting\\" is not set: Run from here skipped',
    );

    // From the first step nothing is skipped: the same test passes.
    const all = await h.start(root, {
      ...base,
      tests: ['tests/a/Vars.test.yaml'],
      title: 'from s_v1',
      fromStepId: 's_v1',
    });
    expect((await h.wait(all.runId))?.tests[0]?.variables['Reply']).toBe('hi back');
  });
});

describe('run host (Run view)', () => {
  it('runs a folder, streams events, writes the reports; Rerun failed, history, compare, consolidate', async () => {
    const root = await project();
    const { h, events, opened } = host();
    const tests = await h.testsIn(root, 'tests');
    expect(tests).toEqual(['tests/a/Fail.test.yaml', 'tests/a/Pass.test.yaml']);
    // Pass first so the run scope reaches Fail.
    const info = await h.start(root, { ...base, tests: [...tests].reverse(), title: 'tests/' });
    const report = await h.wait(info.runId);
    expect(report?.totals).toEqual({ tests: 2, passed: 1, failed: 1, notRun: 0 });
    expect(report?.tests[1]?.variables['Seen']).toBe('from-pass');
    const kinds = events.map((e) => e.kind);
    expect(kinds).toContain('testStart');
    expect(kinds).toContain('step');
    const end = events.find((e) => e.kind === 'end');
    expect(end && 'reports' in end && Object.keys(end.reports).sort()).toEqual([
      'csv',
      'html',
      'json',
      'junit',
    ]);
    const html = await readFile(join(report?.outDir ?? '', 'report.html'), 'utf8');
    expect(html).toContain('nope');

    const again = await h.rerunFailed(info.runId);
    expect(again.tests).toEqual(['tests/a/Fail.test.yaml']);
    await h.wait(again.runId);
    const history = await h.history(root);
    expect(history).toHaveLength(2);
    const [newer, older] = history;
    const rows = await h.compare(root, older?.outDir ?? '', newer?.outDir ?? '');
    expect(rows.map((r) => [r.key, r.change])).toEqual([
      ['tests/a/Pass.test.yaml', 'removed'],
      ['tests/a/Fail.test.yaml', 'same'],
    ]);
    const merged = await h.consolidate(
      root,
      history.map((r) => r.outDir),
    );
    expect(merged.consolidated).toBe(true);
    expect(merged.totals.tests).toBe(2);
    await h.openReport(root, merged.outDir, 'html');
    expect(opened[0]).toMatch(/report\.html$/);
    await expect(h.screenshot(root, join(root, 'tests', 'a', 'Pass.test.yaml'))).rejects.toThrow(
      /results/,
    );
    await expect(h.start(root, { ...base, tests: [], title: 'x' })).rejects.toThrow(/Nothing/);
  });

  it('debug: breakpoint, variables, edit and continue, stop', async () => {
    const root = await project();
    const { h, events, docs } = host();
    const info = await h.start(root, {
      ...base,
      debug: true,
      breakpoints: ['s_p2'],
      tests: ['tests/a/Pass.test.yaml', 'tests/a/Fail.test.yaml'],
      title: 'debug',
    });
    await expect.poll(() => h.variables(info.runId)).not.toBeNull();
    expect(events.find((e) => e.kind === 'paused')).toMatchObject({
      info: { stepId: 's_p2', reason: 'breakpoint' },
    });
    expect(h.variables(info.runId)).toContainEqual({
      name: 'Shared',
      scope: 'run',
      value: 'from-pass',
    });
    // Edit the paused step in the open test (unsaved), then apply it to the run.
    await docs.open(root, 'tests/a/Pass.test.yaml');
    await docs.apply(root, 'tests/a/Pass.test.yaml', {
      kind: 'replace',
      id: 's_p2',
      step: sv('s_p2', 'B', 'edited'),
    });
    await docs.apply(root, 'tests/a/Pass.test.yaml', {
      kind: 'replace',
      id: 's_p1',
      step: sv('s_p1', 'Shared', 'changed', 'run'),
    });
    const r = await h.applyEdits(info.runId);
    expect(r.applied).toEqual(['s_p2']);
    expect(r.refused[0]).toMatchObject({
      stepId: 's_p1',
      reason: expect.stringMatching(/already ran/),
    });
    h.setVariable(info.runId, 'Extra', 'x');
    h.debug(info.runId, { kind: 'stepOver' });
    await expect.poll(() => h.variables(info.runId)?.length ?? 0).toBeGreaterThan(0);
    await h.stop(info.runId);
    const report = await h.wait(info.runId);
    expect(report?.status).toBe('stopped');
    expect(report?.tests[0]?.variables).toMatchObject({ B: 'edited', Extra: 'x' });
    expect(report?.tests[1]?.stopped).toBe(true);
    expect(report?.tests[1]?.steps[0]?.note).toBe('Not run: the run was stopped');
  });

  it('step back re-runs the test and pauses at the step before', async () => {
    const root = await project();
    const { h, events } = host();
    const info = await h.start(root, {
      ...base,
      debug: true,
      breakpoints: ['s_p2'],
      tests: ['tests/a/Pass.test.yaml'],
      title: 'debug',
    });
    await expect.poll(() => h.variables(info.runId)).not.toBeNull();
    const back = await h.stepBack(info.runId);
    expect(back.title).toBe('Step back · tests/a/Pass.test.yaml');
    await expect.poll(() => h.variables(back.runId)).not.toBeNull();
    expect(
      events.filter((e) => e.runId === back.runId && e.kind === 'paused').at(-1),
    ).toMatchObject({
      info: { stepId: 's_p1', reason: 'runTo' },
    });
    expect((await h.wait(info.runId))?.status).toBe('stopped');
    await h.stop(back.runId);
    await h.wait(back.runId);
  });
});

describe('run host: Evidence (M12a-6)', () => {
  const recorder = (root: string) => ({
    root,
    connection: 'AdminDev',
    browser: { context: { on: () => undefined }, page: { on: () => undefined } } as never,
  });

  it('runs with the test and project Evidence; run options win; nothing hard-coded', async () => {
    const root = await project();
    await saveFile(root, 'saral.project.yaml', 'project', {
      name: 'Runs',
      version: 1,
      evidence: { trace: 'off', screenshots: 'never' },
    });
    await saveFile(root, 'tests/a/Ev.test.yaml', 'test', {
      id: 't_ev',
      name: 'Ev',
      evidence: { screenshots: 'always' },
      steps: [sv('s_e1', 'X', '1')],
    });
    const { h } = host();
    const tests = ['tests/a/Ev.test.yaml'];
    const info = await h.start(root, { ...base, tests, title: 'Ev' });
    const ev = (await h.wait(info.runId))?.tests[0]?.evidence;
    expect(ev?.screenshots).toEqual({ value: 'always', source: 'test' });
    expect(ev?.trace).toEqual({ value: 'off', source: 'project' });
    expect(ev?.video).toEqual({ value: 'off', source: 'default' });
    const run = await h.start(root, {
      ...base,
      tests,
      title: 'Ev',
      evidence: { trace: 'always', screenshots: 'onFailure' },
    });
    const ev2 = (await h.wait(run.runId))?.tests[0]?.evidence;
    expect(ev2?.trace).toEqual({ value: 'always', source: 'run' });
    expect(ev2?.screenshots).toEqual({ value: 'onFailure', source: 'run' });
  });

  it("Run test from the Recorder: no trace in the Recorder's browser; video opens a fresh one", async () => {
    const root = await project();
    const { h } = host({ recorderBrowser: () => recorder(root) });
    const tests = ['tests/a/Pass.test.yaml'];
    const inRec = await h.start(root, { ...base, tests, title: 'Pass', inRecorder: true });
    expect(inRec.inRecorder).toBe('AdminDev');
    const ev = (await h.wait(inRec.runId))?.tests[0]?.evidence;
    expect(ev?.trace).toEqual({ value: 'off', source: 'run' });
    expect(ev?.video).toEqual({ value: 'off', source: 'run' });

    const withVideo = await h.start(root, {
      ...base,
      tests,
      title: 'Pass',
      inRecorder: true,
      evidence: { video: 'onFailure' },
    });
    expect(withVideo.inRecorder).toBeUndefined();
    expect(withVideo.freshForVideo).toBe(true);
    // Debug stays in the Recorder's browser (video off there).
    const debug = await h.start(root, {
      ...base,
      tests,
      title: 'Pass',
      debug: true,
      evidence: { video: 'always' },
    });
    expect(debug.inRecorder).toBe('AdminDev');
    await h.wait(debug.runId);
  });

  it('video and Open folder only reach files under results/', async () => {
    const root = await project();
    const { h, opened } = host({ mediaUrl: (p) => `saral-media://v/${p.length}` });
    const info = await h.start(root, { ...base, tests: ['tests/a/Pass.test.yaml'], title: 'P' });
    const report = await h.wait(info.runId);
    const dir = report?.outDir ?? '';
    expect(await h.openFolder(root, dir)).toBe(dir);
    expect(opened).toContain(dir);
    expect(await h.openFolder(root, join(dir, 'run.json'))).toBe(dir);
    await expect(h.openFolder(root, join(root, 'tests'))).rejects.toThrow(/results/);
    await expect(h.video(root, join(dir, 'run.json'))).rejects.toThrow('Not a video');
    await expect(h.video(root, join(root, 'x.webm'))).rejects.toThrow(/results/);
  });
});
