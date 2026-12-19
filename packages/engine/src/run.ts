import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve as resolvePath } from 'node:path';
import {
  defaultSecretStore,
  type Connected,
  type MetadataService,
  type SecretStore,
} from '@saral/metadata';
import {
  applyOverride,
  evidenceValues,
  resolveEvidence,
  type BrowserName,
  type Evidence,
  type ResolvedEvidence,
  type Connection,
  type ConnectionOverride,
  type TestCase,
  type VariableScope,
  testFromStep,
  skippedSteps,
  storedVariables,
} from '@saral/model';
import { browserFromEnv, type LaunchExtras, type LoggedInBrowser } from './browser';
import { runCall } from './call';
import { RunContext, SessionPool, type RunEvent, type RunSettings } from './context';
import { loadRows, type DataRow } from './data';
import { evaluate, truthy, type ExprFunction } from './expr';
import {
  findProjectRoot,
  loadConnection,
  loadEnvironment,
  loadProject,
  loadTestCase,
} from './project';
import type { ExecutorRegistry } from './registry';
import { failureSummary, type RowResult, type StepResult, type TestResult } from './result';
import { groupResult, runSteps, skippedResult, toError, type StepsOutcome } from './runner';
import { VariableStore, type SharedScopes } from './variables';
import type { RunControl } from './debug';
import { SessionStore } from './sessions';

export interface RunOptions {
  registry: ExecutorRegistry;
  /** Run from step: earlier steps are left out (top-level UI Connect steps still run). */
  fromStepId?: string | undefined;
  /**
   * Run from here in the Saral Recorder's browser: no UI Navigate is kept before the step; the run
   * starts on the page as the user left it.
   */
  fromStepStayOnPage?: boolean | undefined;
  /** Variables (lower-case name → the step that sets them) of steps Run from step left out. */
  skippedVariables?: Record<string, string>;
  /** Default: the folder above the test holding `saral.project.yaml`. */
  projectRoot?: string;
  /** Default: `SARAL_SECRET_*` env vars, then the OS keychain. */
  secrets?: SecretStore;
  /** Connection definitions by name, overriding `connections/*.yaml` (CI, e2e). */
  connections?: Record<string, Connection>;
  /** Default: project browser setting. */
  headless?: boolean;
  /** Browser to launch. Default: project browser setting (`chromium`). */
  browserName?: BrowserName;
  /** Results folder. Default `<project>/results/<timestamp>-<testId>`. */
  outDir?: string;
  autoRetries?: number;
  retryDelayMs?: number;
  /** After a failed step, for tests whose `onError` is `inherit`. Default `skip`. */
  onError?: 'skip' | 'continue';
  actionTimeoutMs?: number;
  userDataDir?: string;
  /** Extra variables per scope (plan/reusable values from callers). */
  variables?: Partial<Record<VariableScope, Record<string, unknown>>>;
  functions?: Record<string, ExprFunction>;
  onEvent?: (e: RunEvent) => void;
  /** Reuse an open browser (Builder); it is not closed after the run. */
  browser?: { connection: string; browser: LoggedInBrowser };
  /** Override metadata loading (Builder shares its open cache; tests use fakes). */
  openMetadata?: (connection: string) => Promise<MetadataService>;
  /** Override API sessions (unit tests with a fake connection). */
  openApi?: (connection: string) => Promise<Connected>;
  /** Leave launched browsers open (debugging). */
  keepBrowserOpen?: boolean;
  /** Browsers and API sessions to use (and leave open): data rows, embedding callers. */
  pool?: SessionPool;
  /** Stop and debug control (Studio Run view). */
  control?: RunControl;
  /**
   * Run options Evidence (this run only): wins over the test's, plan's and project's Evidence.
   * Unset fields inherit; defaults: screenshots on failure, video off, trace on failure.
   */
  evidence?: Evidence;
  /** The plan's Evidence (plan runs). */
  planEvidence?: Evidence | undefined;
  /** The project's Evidence (default: read from `saral.project.yaml` by `runTest`). */
  projectEvidence?: Evidence | undefined;
  /** Session reuse: saved browser sessions (default: on, in `.saral/sessions`); `false` = off. */
  sessions?: SessionStore | false;
  /** Run and folder scopes shared with the other tests of the run. */
  shared?: SharedScopes;
  /** Browser options, proxy, remote grid. */
  launch?: LaunchExtras;
  /** Parallel workers: run only the data rows `i` with `i % count === index` (0-based). */
  rowShard?: { index: number; count: number };
  /** Test Instance row filter, combined with the data source's own filter. */
  rowFilter?: string;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** The Evidence a test runs with: run options > test > plan > project > defaults. */
export function testEvidence(test: TestCase, opts: RunOptions): ResolvedEvidence {
  return resolveEvidence({
    run: opts.evidence,
    test: test.evidence,
    plan: opts.planEvidence,
    project: opts.projectEvidence,
  });
}

/** Runs an already-loaded test case. */
export async function runTestCase(
  test: TestCase,
  opts: RunOptions & {
    projectRoot: string;
    environment?: string | null;
    file?: string | null;
    connectionAliases?: Record<string, string>;
    /** Environment overrides by connection name. */
    connectionOverrides?: Record<string, ConnectionOverride>;
    browserHeadless?: boolean;
    /** Project browser (used when `browserName` is not given). */
    projectBrowser?: BrowserName;
  },
): Promise<TestResult> {
  const outDir = opts.outDir ?? join(opts.projectRoot, 'results', `${stamp()}-${test.id}`);
  await mkdir(outDir, { recursive: true });
  const evidence = testEvidence(test, opts);
  const ev = evidenceValues(evidence);
  const settings: RunSettings = {
    autoRetries: opts.autoRetries ?? 0,
    retryDelayMs: opts.retryDelayMs ?? 1000,
    headless: opts.headless ?? opts.browserHeadless ?? false,
    browser: opts.browserName ?? browserFromEnv() ?? opts.projectBrowser ?? 'chromium',
    outDir,
    actionTimeoutMs: opts.actionTimeoutMs ?? 30_000,
    ...(opts.onError ? { onError: opts.onError } : {}),
    ...(opts.userDataDir ? { userDataDir: opts.userDataDir } : {}),
    trace: ev.trace,
    video: ev.video,
    screenshots: ev.screenshots,
    screenshotArea: ev.screenshotArea,
    ...(opts.launch ? { launch: opts.launch } : {}),
  };
  const secrets = opts.secrets ?? defaultSecretStore();
  // Session reuse is off for an embedding browser (Saral Recorder) and when asked.
  if (opts.sessions !== false && !opts.browser)
    settings.sessions = opts.sessions ?? new SessionStore(opts.projectRoot, secrets);
  const vars = new VariableStore(opts.variables ?? {}, opts.shared ?? {});
  for (const [k, v] of Object.entries(test.parameters ?? {}))
    if (vars.get(k) === undefined) vars.set(k, v, 'test');
  const ctx = new RunContext({
    test,
    environment: opts.environment ?? null,
    testPath: opts.file ? relative(opts.projectRoot, opts.file).replace(/\\/g, '/') : null,
    registry: opts.registry,
    secrets,
    projectRoot: opts.projectRoot,
    settings,
    variables: vars,
    connectionAliases: opts.connectionAliases ?? {},
    resolveConnection: async (name) =>
      applyOverride(
        opts.connections?.[name] ?? (await loadConnection(opts.projectRoot, name)),
        opts.connectionOverrides?.[name],
      ),
    runSteps,
    ...(opts.functions ? { functions: opts.functions } : {}),
    ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
    ...(opts.browser ? { browser: opts.browser } : {}),
    ...(opts.openMetadata ? { openMetadata: opts.openMetadata } : {}),
    ...(opts.openApi ? { openApi: opts.openApi } : {}),
    ...(opts.pool ? { pool: opts.pool } : {}),
    ...(opts.control ? { control: opts.control } : {}),
    ...(opts.skippedVariables ? { skippedVariables: opts.skippedVariables } : {}),
  });
  const started = new Date();
  let traces: string[];
  const steps: StepResult[] = [];
  let failed = false;
  let error: TestResult['error'];
  try {
    await ctx.resolvePasswords();
    const out = await runWithSetup(test, ctx);
    steps.push(...out.results);
    failed = out.failed;
  } catch (e) {
    error = toError(e, ctx);
    delete error.stack;
  } finally {
    if ((test.cleanup ?? 'auto') === 'auto') await ctx.cleanup.run(ctx);
    const bad = failed || !!error;
    const trace = settings.trace ?? 'off';
    traces = await ctx.finishTrace(
      trace === 'always' || (trace === 'onFailure' && bad),
      !!opts.pool,
    );
    if (!opts.keepBrowserOpen) await ctx.close();
  }
  const stopped = opts.control?.stopped ?? false;
  for (const e of ctx.cleanup.seen) ctx.recordIds.add(e.id);
  const videos = opts.pool
    ? []
    : await keepVideos(outDir, settings.video ?? 'off', failed || !!error);
  const result: TestResult = {
    testId: test.id,
    name: test.name,
    file: opts.file ?? null,
    environment: opts.environment ?? null,
    status: failed || error ? 'failed' : 'passed',
    startedAt: started.toISOString(),
    durationMs: Date.now() - started.getTime(),
    steps,
    variables: ctx.redactValue(ctx.vars.scope('test')),
    ...(error ? { error } : {}),
    outDir,
    browser: settings.browser ?? 'chromium',
    recordIds: [...ctx.recordIds],
    ...(traces.length ? { traces } : {}),
    ...(videos.length ? { videos } : {}),
    evidence,
    ...(stopped ? { stopped: true } : {}),
  };
  const failure = failureSummary(result);
  if (failure) result.failure = failure;
  await writeFile(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
  return result;
}

/** Video files under `dir` (recursively); deleted unless kept (`always`, or `onFailure` + failed). */
async function keepVideos(
  dir: string,
  mode: 'off' | 'onFailure' | 'always',
  failed: boolean,
): Promise<string[]> {
  if (mode === 'off') return [];
  const found: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.webm')) found.push(p);
    }
  };
  await walk(dir);
  if (mode === 'always' || failed) return found;
  for (const f of found) await rm(f, { force: true });
  return [];
}

/**
 * Setup tests, the test's steps, then teardown tests (always). A failed setup skips the steps.
 * Setup and teardown run as Call Tests sharing the session; each shows as one result.
 */
async function runWithSetup(test: TestCase, ctx: RunContext): Promise<StepsOutcome> {
  const results: StepResult[] = [];
  let failed = false;
  const call = async (path: string, kind: 'setup' | 'teardown') => {
    const startedAt = new Date();
    try {
      const out = await runCall(ctx, { test: path, inputs: {}, session: 'shared' });
      results.push(
        groupResult(
          `${kind}:${path}`,
          kind,
          `${kind === 'setup' ? 'Setup' : 'Teardown'} · ${path}`,
          startedAt,
          out,
        ),
      );
      if (out.failed) failed = true;
    } catch (e) {
      results.push(
        groupResult(
          `${kind}:${path}`,
          kind,
          `${kind === 'setup' ? 'Setup' : 'Teardown'} · ${path}`,
          startedAt,
          { results: [], failed: true },
          toError(e, ctx),
        ),
      );
      failed = true;
    }
  };
  for (const p of test.setup ?? []) {
    if (failed) break;
    await call(p, 'setup');
  }
  if (failed) {
    for (const step of test.steps)
      results.push(skippedResult(step, 'Not run: a setup test failed', ctx));
  } else {
    const out = await runSteps(test.steps, ctx);
    results.push(...out.results);
    failed = out.failed;
  }
  for (const p of test.teardown ?? []) await call(p, 'teardown');
  return { results, failed };
}

/**
 * Data-driven run: loads the Data source rows (after the row filter) and runs the test once per
 * row, with the row's columns as test variables plus `DataRow` / `DataRowNumber`. With
 * `session: shared` all rows use one pool of browsers. One result: a step result per row, plus
 * `rows`.
 */
export async function runDataDriven(
  test: TestCase,
  opts: Parameters<typeof runTestCase>[1],
): Promise<TestResult> {
  const data = test.data;
  if (!data) return runTestCase(test, opts);
  const outDir = opts.outDir ?? join(opts.projectRoot, 'results', `${stamp()}-${test.id}`);
  await mkdir(outDir, { recursive: true });
  const started = new Date();
  const envVars = { ...opts.variables?.env, ...opts.variables?.plan };
  const rows = await loadRows(
    opts.projectRoot,
    data,
    data.filter || opts.rowFilter
      ? (row: DataRow) =>
          [data.filter, opts.rowFilter].every(
            (f) =>
              !f ||
              truthy(
                evaluate(f, {
                  lookup: (n) => {
                    const key = Object.keys(row).find((k) => k.toLowerCase() === n.toLowerCase());
                    return key !== undefined ? row[key] : envVars[n];
                  },
                  testName: test.name,
                  environment: opts.environment ?? null,
                  testPath: null,
                  now: () => new Date(),
                  env: process.env,
                  ...(opts.functions ? { functions: opts.functions } : {}),
                }),
              ),
          )
      : undefined,
  );
  const shard = opts.rowShard;
  const numbered = rows
    .map((row, i) => ({ row, n: i + 1 }))
    .filter((r) => !shard || (r.n - 1) % shard.count === shard.index);
  const shared = data.session === 'shared' ? (opts.pool ?? new SessionPool()) : null;
  const unStop = shared && !opts.pool ? opts.control?.onStop(() => shared.close()) : undefined;
  const rowResults: RowResult[] = [];
  const rowRecordIds: string[] = [];
  const steps: StepResult[] = [];
  try {
    for (const { row, n } of numbered) {
      if (opts.control?.stopped) break;
      opts.onEvent?.({ kind: 'log', message: `data row ${n} of ${rows.length}` });
      const r = await runTestCase(test, {
        ...opts,
        outDir: join(outDir, `row-${n}`),
        variables: {
          ...opts.variables,
          test: { ...opts.variables?.test, ...row, DataRow: row, DataRowNumber: n },
        },
        ...(shared ? { pool: shared } : {}),
      });
      const rowStart = new Date(r.startedAt);
      const label = `Row ${n} · ${Object.entries(row)
        .slice(0, 3)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ')}`;
      steps.push(
        groupResult(
          `row:${n}`,
          'dataRow',
          label,
          rowStart,
          {
            results: r.steps,
            failed: r.status === 'failed',
          },
          r.error,
        ),
      );
      rowRecordIds.push(...(r.recordIds ?? []));
      const masked = r.variables['DataRow'];
      rowResults.push({
        index: n,
        values: (masked && typeof masked === 'object' ? masked : row) as Record<string, unknown>,
        status: r.status,
        durationMs: r.durationMs,
        ...(r.error ? { error: r.error } : {}),
        variables: r.variables,
        recordIds: r.recordIds ?? [],
        ...(r.traces ? { traces: r.traces } : {}),
      });
    }
  } finally {
    unStop?.();
    if (shared && !opts.pool && !opts.keepBrowserOpen) await shared.close(!opts.openMetadata);
  }
  const anyFailed = rowResults.some((r) => r.status === 'failed');
  const evidence = testEvidence(test, opts);
  const videos = await keepVideos(outDir, evidence.video.value, anyFailed);
  const result: TestResult = {
    testId: test.id,
    name: test.name,
    file: opts.file ?? null,
    environment: opts.environment ?? null,
    status: rowResults.some((r) => r.status === 'failed') ? 'failed' : 'passed',
    startedAt: started.toISOString(),
    durationMs: Date.now() - started.getTime(),
    steps,
    variables: {},
    outDir,
    browser: opts.browserName ?? browserFromEnv() ?? opts.projectBrowser ?? 'chromium',
    recordIds: [...new Set(rowRecordIds)],
    ...(videos.length ? { videos } : {}),
    evidence,
    ...(opts.control?.stopped ? { stopped: true } : {}),
    rows: rowResults,
    ...(rows.length === 0 && !shard
      ? { error: { name: 'NoDataRows', message: `${data.file}: no rows to run` } }
      : {}),
  };
  if (rows.length === 0 && !shard) result.status = 'failed';
  await writeFile(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
  return result;
}

/**
 * Loads `<test>.test.yaml`, the environment and its connections, and runs the test.
 * Returns a structured result per step (screenshots in `<outDir>/screenshots`).
 */
export async function runTest(
  testPath: string,
  environment: string | null,
  opts: RunOptions,
): Promise<TestResult> {
  const file = resolvePath(testPath);
  const root = opts.projectRoot ?? (await findProjectRoot(dirname(file)));
  const project = await loadProject(root);
  const envName = environment ?? project.defaultEnvironment ?? null;
  const env = envName ? await loadEnvironment(root, envName) : null;
  const loaded = await loadTestCase(file, root);
  const test = opts.fromStepId
    ? testFromStep(loaded, opts.fromStepId, { stayOnPage: !!opts.fromStepStayOnPage })
    : loaded;
  // Variables only skipped steps set: unset in this run, with a message saying why when used.
  const skippedVariables: Record<string, string> = {};
  if (test !== loaded)
    for (const s of skippedSteps(loaded, test))
      for (const n of storedVariables(s))
        skippedVariables[n.toLowerCase()] ??=
          (opts.registry.has(s.type)
            ? opts.registry.get(s.type).describe?.(s as never)
            : undefined) ?? `${s.type} ${s.id}`;
  const variables = { ...opts.variables, env: { ...env?.variables, ...opts.variables?.env } };
  return runDataDriven(test, {
    ...opts,
    projectRoot: root,
    environment: envName,
    file,
    connectionAliases: env?.connections ?? {},
    connectionOverrides: env?.overrides ?? {},
    browserHeadless: project.browser.headless,
    projectBrowser: project.browser.name,
    projectEvidence: opts.projectEvidence ?? project.evidence,
    variables,
    ...(Object.keys(skippedVariables).length ? { skippedVariables } : {}),
  });
}
