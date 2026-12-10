import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve as resolvePath } from 'node:path';
import { defaultSecretStore, type MetadataService, type SecretStore } from '@saral/metadata';
import {
  applyOverride,
  type BrowserName,
  type Connection,
  type ConnectionOverride,
  type TestCase,
  type VariableScope,
} from '@saral/model';
import { browserFromEnv, type LoggedInBrowser } from './browser';
import { RunContext, type RunEvent, type RunSettings } from './context';
import type { ExprFunction } from './expr';
import {
  findProjectRoot,
  loadConnection,
  loadEnvironment,
  loadProject,
  loadTestCase,
} from './project';
import type { ExecutorRegistry } from './registry';
import type { TestResult } from './result';
import { runSteps } from './runner';
import { VariableStore } from './variables';

export interface RunOptions {
  registry: ExecutorRegistry;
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
  /** Leave launched browsers open (debugging). */
  keepBrowserOpen?: boolean;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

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
  const settings: RunSettings = {
    autoRetries: opts.autoRetries ?? 0,
    retryDelayMs: opts.retryDelayMs ?? 1000,
    headless: opts.headless ?? opts.browserHeadless ?? false,
    browser: opts.browserName ?? browserFromEnv() ?? opts.projectBrowser ?? 'chromium',
    outDir,
    actionTimeoutMs: opts.actionTimeoutMs ?? 30_000,
    ...(opts.onError ? { onError: opts.onError } : {}),
    ...(opts.userDataDir ? { userDataDir: opts.userDataDir } : {}),
  };
  const vars = new VariableStore(opts.variables ?? {});
  for (const [k, v] of Object.entries(test.parameters ?? {}))
    if (vars.get(k) === undefined) vars.set(k, v, 'test');
  const ctx = new RunContext({
    test,
    environment: opts.environment ?? null,
    testPath: opts.file ? relative(opts.projectRoot, opts.file).replace(/\\/g, '/') : null,
    registry: opts.registry,
    secrets: opts.secrets ?? defaultSecretStore(),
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
  });
  const started = new Date();
  let out: Awaited<ReturnType<typeof runSteps>> = { results: [], failed: false };
  let error: TestResult['error'];
  try {
    await ctx.resolvePasswords();
    out = await runSteps(test.steps, ctx);
  } catch (e) {
    const err = e as Error;
    error = { name: err.name, message: ctx.redact(err.message) };
  } finally {
    if (!opts.keepBrowserOpen) await ctx.close();
  }
  const result: TestResult = {
    testId: test.id,
    name: test.name,
    file: opts.file ?? null,
    environment: opts.environment ?? null,
    status: out.failed || error ? 'failed' : 'passed',
    startedAt: started.toISOString(),
    durationMs: Date.now() - started.getTime(),
    steps: out.results,
    variables: ctx.redactValue(ctx.vars.scope('test')),
    ...(error ? { error } : {}),
    outDir,
  };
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
  const test = await loadTestCase(file, root);
  const variables = { ...opts.variables, env: { ...env?.variables, ...opts.variables?.env } };
  return runTestCase(test, {
    ...opts,
    projectRoot: root,
    environment: envName,
    file,
    connectionAliases: env?.connections ?? {},
    connectionOverrides: env?.overrides ?? {},
    browserHeadless: project.browser.headless,
    projectBrowser: project.browser.name,
    variables,
  });
}
