import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { platform, release } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import type { BrowserName } from '@saral/model';
import { browserFromEnv } from './browser';
import type { RunEvent } from './context';
import type { PauseInfo, RunControl } from './debug';
import { loadProject, loadTestCase } from './project';
import { SessionPool } from './context';
import { failureSummary, type RecorderRefusal, type RunReport, type TestResult } from './result';
import { runTest, type RunOptions } from './run';

/** Events of a run of several tests (Run view progress). */
export type RunSetEvent =
  | { kind: 'testStart'; index: number; file: string }
  | { kind: 'testEnd'; index: number; result: TestResult }
  | { kind: 'step'; index: number; event: RunEvent }
  | { kind: 'paused'; info: PauseInfo | null }
  | { kind: 'runEnd'; report: RunReport };

export interface RunSetRequest extends Omit<
  RunOptions,
  'onEvent' | 'outDir' | 'shared' | 'control'
> {
  projectRoot: string;
  /** Test files, project-relative (`tests/lead/CreateLead.test.yaml`). */
  tests: string[];
  title: string;
  environment: string | null;
  control?: RunControl;
  onEvent?: (e: RunSetEvent) => void;
  /** Default `<project>/results/runs/<runId>`. */
  outDir?: string;
  /** Tests with their own settings (plans); replaces `tests` when given. */
  items?: RunItem[];
  /** Parallel workers (default 1). */
  workers?: number;
  /** Retry override: runs a failed test again up to this many times (default 0). */
  retries?: number;
  /** Watchdog: end a test that sends no step event for this long. */
  watchdogMs?: number;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** The field a refusal message names first (the aimed or reached field label). */
export function refusalField(reason: string): string | undefined {
  return /"([^"]+)"/.exec(reason)?.[1];
}

/** Appends a Recorder refusal to `.saral/recorder-log.jsonl` (one JSON object per line). */
export async function logRecorderRefusal(
  projectRoot: string,
  test: string,
  reason: string,
): Promise<RecorderRefusal> {
  const field = refusalField(reason);
  const entry: RecorderRefusal = {
    at: new Date().toISOString(),
    test,
    reason,
    ...(field ? { field } : {}),
  };
  await mkdir(join(projectRoot, '.saral'), { recursive: true });
  await appendFile(join(projectRoot, '.saral', 'recorder-log.jsonl'), `${JSON.stringify(entry)}\n`);
  return entry;
}

/** Recorder refusals per test file, from `.saral/recorder-log.jsonl`. */
export async function recorderRefusals(projectRoot: string): Promise<Record<string, number>> {
  const text = await readFile(join(projectRoot, '.saral', 'recorder-log.jsonl'), 'utf8').catch(
    () => '',
  );
  const out: Record<string, number> = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as RecorderRefusal;
      out[r.test] = (out[r.test] ?? 0) + 1;
    } catch {
      // a torn line from a crash: skip it
    }
  }
  return out;
}

/** One entry of a run: a test with its own settings (Test Instance in a plan). */
export interface RunItem {
  /** Test file, project-relative. */
  test: string;
  /** Test Instance label (plans). */
  instance?: string;
  /** Plan Folder path (`Leads/Smoke`); setup and teardown run per group. */
  group?: string;
  phase?: 'setup' | 'test' | 'teardown';
  environment?: string | null;
  browserName?: BrowserName;
  retries?: number;
  rowFilter?: string;
  tags?: string[];
  sla?: { expectedMs?: number | undefined; maxMs?: number | undefined };
}

/**
 * Runs tests through the Engine, `workers` at a time (default 1, one after another). Each test
 * opens its own browser context; with several workers a data-driven test's rows are shared out
 * across them. Items of a group run after that group's setup tests and before its teardown
 * tests (a failed setup skips the group). Tests of one folder share the `folder` scope, all
 * tests share the `run` scope. Stop ends the running tests and skips the rest. Writes `run.json`
 * (the RunReport) into the run folder; reporters render it.
 */
export async function runTests(req: RunSetRequest): Promise<RunReport> {
  const runId = `${stamp()}`;
  const outDir = req.outDir ?? join(req.projectRoot, 'results', 'runs', runId);
  await mkdir(outDir, { recursive: true });
  const project = await loadProject(req.projectRoot);
  const browser: BrowserName =
    req.browserName ?? browserFromEnv() ?? project.browser.name ?? 'chromium';
  const headless = req.headless ?? project.browser.headless ?? false;
  const environment = req.environment ?? project.defaultEnvironment ?? null;
  const workers = Math.max(1, Math.min(req.workers ?? 1, 64));
  const run = new Map<string, unknown>();
  const folders = new Map<string, Map<string, unknown>>();
  const started = new Date();
  const items: RunItem[] = req.items ?? req.tests.map((test) => ({ test }));
  const results: TestResult[] = new Array<TestResult>(items.length);
  const control = req.control;
  if (control) {
    const before = control.onPause;
    control.onPause = (info) => {
      before?.(info);
      req.onEvent?.({ kind: 'paused', info });
    };
  }

  const runItem = async (index: number, worker: number): Promise<TestResult> => {
    const item = items[index] as RunItem;
    const rel = item.test;
    const file = resolvePath(req.projectRoot, rel);
    const env = item.environment !== undefined ? item.environment : environment;
    const itemBrowser = item.browserName ?? browser;
    if (control?.stopped) return notRun(rel, file, env, itemBrowser, outDir);
    req.onEvent?.({ kind: 'testStart', index, file: rel });
    const folderKey = dirname(rel);
    let folder = folders.get(folderKey);
    if (!folder) folders.set(folderKey, (folder = new Map()));
    const retries = item.retries ?? req.retries ?? 0;
    const shards = workers > 1 ? await dataShards(file, req.projectRoot, workers) : 1;
    let r: TestResult = notRun(rel, file, env, itemBrowser, outDir);
    let attempts = 0;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (control?.stopped) break;
      attempts++;
      const base = join(
        outDir,
        `${String(index + 1).padStart(2, '0')}-${safe(item.instance ?? rel)}${attempt ? `-retry${attempt}` : ''}`,
      );
      const once = (shard?: { index: number; count: number }) =>
        runWatched(req.watchdogMs, (pool, ping) =>
          runTest(file, env, {
            ...req,
            projectRoot: req.projectRoot,
            browserName: itemBrowser,
            headless,
            outDir: shard ? join(base, `worker-${shard.index + 1}`) : base,
            shared: { run, folder },
            ...(control ? { control } : {}),
            ...(pool ? { pool } : {}),
            ...(shard ? { rowShard: shard } : {}),
            ...(item.rowFilter ? { rowFilter: item.rowFilter } : {}),
            onEvent: (event) => {
              ping();
              req.onEvent?.({ kind: 'step', index, event });
            },
          }),
        ).catch((e: unknown): TestResult => ({
          // The test could not load (bad YAML, missing environment): reported, the run goes on.
          ...notRun(rel, file, env, itemBrowser, outDir),
          stopped: false,
          error: { name: (e as Error).name, message: (e as Error).message },
        }));
      r =
        shards > 1
          ? mergeShards(
              await Promise.all(
                Array.from({ length: shards }, (_, i) => once({ index: i, count: shards })),
              ),
            )
          : await once();
      // Tests that could not load, merged shards: the failure summary too (M12a-5).
      if (!r.failure) {
        const failure = failureSummary(r);
        if (failure) r = { ...r, failure };
      }
      if (r.status === 'passed' || r.stopped) break;
    }
    r = {
      ...r,
      attempts,
      worker,
      phase: item.phase ?? 'test',
      ...(item.instance ? { instance: item.instance } : {}),
      ...(item.group ? { folder: item.group } : {}),
      ...(item.tags?.length ? { tags: item.tags } : {}),
      ...(item.sla ? { sla: slaOf(item.sla, r.durationMs) } : {}),
    };
    req.onEvent?.({ kind: 'testEnd', index, result: r });
    return r;
  };

  // Groups in first-seen order: setup (one by one), tests (N workers), teardown (always).
  const groups = [...new Set(items.map((i) => i.group ?? ''))];
  for (const g of groups) {
    const idx = (phase: RunItem['phase']) =>
      items
        .map((it, i) => ({ it, i }))
        .filter(({ it }) => (it.group ?? '') === g && (it.phase ?? 'test') === phase)
        .map(({ i }) => i);
    let setupFailed: TestResult | undefined;
    for (const i of idx('setup')) {
      results[i] = await runItem(i, 1);
      if (results[i]?.status === 'failed') setupFailed ??= results[i];
    }
    const tests = idx('test');
    if (setupFailed) {
      for (const i of tests) {
        const it = items[i] as RunItem;
        const file = resolvePath(req.projectRoot, it.test);
        results[i] = {
          ...notRun(it.test, file, environment, it.browserName ?? browser, outDir),
          phase: 'test',
          ...(it.group ? { folder: it.group } : {}),
          error: { name: 'SetupFailed', message: `Setup test ${setupFailed.testId} failed` },
        };
      }
    } else {
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(workers, tests.length) }, async (_, w) => {
          while (next < tests.length) {
            const i = tests[next++] as number;
            results[i] = await runItem(i, w + 1);
          }
        }),
      );
    }
    for (const i of idx('teardown')) results[i] = await runItem(i, 1);
  }

  const counted = results.filter((t) => (t.phase ?? 'test') === 'test');
  const passed = counted.filter((t) => t.status === 'passed' && !t.stopped).length;
  const notRunCount = counted.filter((t) => t.stopped && t.steps.length === 0).length;
  const failedHooks = results.some((t) => t.phase !== 'test' && t.phase && t.status === 'failed');
  const refusals = await recorderRefusals(req.projectRoot);
  const report: RunReport = {
    runId,
    title: req.title,
    projectRoot: req.projectRoot,
    startedAt: started.toISOString(),
    durationMs: Date.now() - started.getTime(),
    environment,
    browser,
    headless,
    status: control?.stopped
      ? 'stopped'
      : passed === counted.length && !failedHooks
        ? 'passed'
        : 'failed',
    totals: {
      tests: counted.length,
      passed,
      failed: counted.length - passed - notRunCount,
      notRun: notRunCount,
    },
    tests: results,
    host: { os: `${platform()} ${release()}`, node: process.version, saral: '0.0.0' },
    recorderRefusals: Object.fromEntries(
      items
        .map((t) => t.test)
        .filter((t) => refusals[t])
        .map((t) => [t, refusals[t] ?? 0]),
    ),
    outDir,
    workers,
  };
  await writeFile(join(outDir, 'run.json'), JSON.stringify(report, null, 2));
  req.onEvent?.({ kind: 'runEnd', report });
  return report;
}

/** SLA verdict: `slow` over the expected time, `breached` over the maximum. */
export function slaOf(
  sla: { expectedMs?: number | undefined; maxMs?: number | undefined },
  durationMs: number,
): NonNullable<TestResult['sla']> {
  return {
    ...(sla.expectedMs !== undefined ? { expectedMs: sla.expectedMs } : {}),
    ...(sla.maxMs !== undefined ? { maxMs: sla.maxMs } : {}),
    slow: sla.expectedMs !== undefined && durationMs > sla.expectedMs,
    breached: sla.maxMs !== undefined && durationMs > sla.maxMs,
  };
}

/** How many workers share a data-driven test's rows (1 = not data-driven / shared session). */
async function dataShards(file: string, root: string, workers: number): Promise<number> {
  const test = await loadTestCase(file, root).catch(() => null);
  if (!test?.data) return 1;
  return workers;
}

/** One TestResult from the row shards of a data-driven test (rows back in order). */
export function mergeShards(parts: TestResult[]): TestResult {
  const [first] = parts;
  if (!first) throw new Error('mergeShards: no parts');
  const rows = parts.flatMap((p) => p.rows ?? []).sort((a, b) => a.index - b.index);
  const byRow = new Map(parts.flatMap((p) => p.steps).map((s) => [s.id, s]));
  const steps = rows.map((r) => byRow.get(`row:${r.index}`)).filter((s) => s !== undefined);
  const failed = parts.some((p) => p.status === 'failed');
  const startedAt = parts.map((p) => p.startedAt).sort()[0] ?? first.startedAt;
  const error = parts.find((p) => p.error)?.error;
  return {
    ...first,
    status: failed || rows.length === 0 ? 'failed' : 'passed',
    startedAt,
    durationMs: Math.max(...parts.map((p) => p.durationMs)),
    steps,
    rows,
    outDir: dirname(first.outDir),
    recordIds: [...new Set(parts.flatMap((p) => p.recordIds ?? []))],
    ...(rows.length === 0
      ? { error: { name: 'NoDataRows', message: 'no rows to run' } }
      : error
        ? { error }
        : {}),
    ...(parts.some((p) => p.stopped) ? { stopped: true } : {}),
  };
}

/**
 * Watchdog: when `idleMs` is set the test gets its own browser pool and is ended (browsers
 * closed, result failed) if it sends no step event for `idleMs`.
 */
export async function runWatched(
  idleMs: number | undefined,
  fn: (pool: SessionPool | undefined, ping: () => void) => Promise<TestResult>,
): Promise<TestResult> {
  if (!idleMs) return fn(undefined, () => undefined);
  const pool = new SessionPool();
  let timer: NodeJS.Timeout | undefined;
  let fired = false;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fired = true;
      void pool.close();
    }, idleMs);
  };
  arm();
  try {
    const r = await fn(pool, arm);
    return fired
      ? {
          ...r,
          status: 'failed',
          error: { name: 'Watchdog', message: `Stopped by watchdog: no progress for ${idleMs} ms` },
        }
      : r;
  } catch (e) {
    if (fired) throw new Error(`Stopped by watchdog: no progress for ${idleMs} ms`, { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
    await pool.close().catch(() => undefined);
  }
}

const safe = (rel: string) =>
  rel
    .replace(/^tests[\\/]/, '')
    .replace(/\.test\.yaml$/, '')
    .replace(/[^\w.-]+/g, '_');

function notRun(
  rel: string,
  file: string,
  environment: string | null,
  browser: string,
  outDir: string,
): TestResult {
  return {
    testId: rel,
    name: rel.replace(/^.*[\\/]/, '').replace(/\.test\.yaml$/, ''),
    file,
    environment,
    status: 'failed',
    startedAt: new Date().toISOString(),
    durationMs: 0,
    steps: [],
    variables: {},
    outDir,
    browser,
    stopped: true,
  };
}
