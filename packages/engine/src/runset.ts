import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { platform, release } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import type { BrowserName } from '@saral/model';
import { browserFromEnv } from './browser';
import type { RunEvent } from './context';
import type { PauseInfo, RunControl } from './debug';
import { loadProject } from './project';
import type { RecorderRefusal, RunReport, TestResult } from './result';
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

/**
 * Runs tests one after another through the Engine. Tests of one folder share the `folder` scope,
 * all tests share the `run` scope. Stop ends the running test and skips the rest. Writes
 * `run.json` (the RunReport) into the run folder; reporters render it.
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
  const run = new Map<string, unknown>();
  const folders = new Map<string, Map<string, unknown>>();
  const started = new Date();
  const results: TestResult[] = [];
  const control = req.control;
  if (control) {
    const before = control.onPause;
    control.onPause = (info) => {
      before?.(info);
      req.onEvent?.({ kind: 'paused', info });
    };
  }
  for (const [index, rel] of req.tests.entries()) {
    const file = resolvePath(req.projectRoot, rel);
    if (control?.stopped) {
      results.push(notRun(rel, file, environment, browser, outDir));
      continue;
    }
    req.onEvent?.({ kind: 'testStart', index, file: rel });
    const folderKey = dirname(rel);
    let folder = folders.get(folderKey);
    if (!folder) folders.set(folderKey, (folder = new Map()));
    let r: TestResult;
    try {
      r = await runTest(file, environment, {
        ...req,
        projectRoot: req.projectRoot,
        browserName: browser,
        headless,
        outDir: join(outDir, `${String(index + 1).padStart(2, '0')}-${safe(rel)}`),
        shared: { run, folder },
        ...(control ? { control } : {}),
        onEvent: (event) => req.onEvent?.({ kind: 'step', index, event }),
      });
    } catch (e) {
      // The test could not load (bad YAML, missing environment): reported, the run goes on.
      r = {
        ...notRun(rel, file, environment, browser, outDir),
        stopped: false,
        error: { name: (e as Error).name, message: (e as Error).message },
      };
    }
    results.push(r);
    req.onEvent?.({ kind: 'testEnd', index, result: r });
  }
  const passed = results.filter((t) => t.status === 'passed' && !t.stopped).length;
  const notRunCount = results.filter((t) => t.stopped && t.steps.length === 0).length;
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
    status: control?.stopped ? 'stopped' : passed === results.length ? 'passed' : 'failed',
    totals: {
      tests: results.length,
      passed,
      failed: results.length - passed - notRunCount,
      notRun: notRunCount,
    },
    tests: results,
    host: { os: `${platform()} ${release()}`, node: process.version, saral: '0.0.0' },
    recorderRefusals: Object.fromEntries(
      req.tests.filter((t) => refusals[t]).map((t) => [t, refusals[t] ?? 0]),
    ),
    outDir,
  };
  await writeFile(join(outDir, 'run.json'), JSON.stringify(report, null, 2));
  req.onEvent?.({ kind: 'runEnd', report });
  return report;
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
