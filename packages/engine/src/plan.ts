import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, posix, relative, sep } from 'node:path';
import {
  parseYaml,
  ProxyProfileSchema,
  TestPlanSchema,
  type BrowserName,
  type BrowserOptions,
  type Grid,
  type PlanFolder,
  type PlanSettings,
  type Project,
  type Sla,
  type TestPlan,
} from '@saral/model';
import type { SecretStore } from '@saral/metadata';
import type { LaunchExtras } from './browser';
import { loadProject, loadTestCase } from './project';
import type { CycleSummary, RunReport, TestResult } from './result';
import { runTests, type RunItem, type RunSetRequest } from './runset';

/** Run settings given on the command line (or by Studio's Run target); they win over the rest. */
export interface RunConfigInput {
  environment?: string | undefined;
  browser?: BrowserName | undefined;
  headless?: boolean | undefined;
  workers?: number | undefined;
  retries?: number | undefined;
  tags?: { include: string[]; exclude: string[] } | undefined;
  watchdogMs?: number | undefined;
  cycles?: number | undefined;
}

export interface RunConfig {
  environment: string | null;
  browser: BrowserName;
  headless: boolean;
  workers: number;
  retries: number | undefined;
  tags: { include: string[]; exclude: string[] };
  watchdogMs: number | undefined;
  cycles: number;
}

const BROWSERS = ['chromium', 'chrome', 'edge', 'firefox'] as const;
const csv = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** `SARAL_TAGS="smoke,!slow"`: include smoke, exclude slow. */
export function parseTags(v: string | undefined): { include: string[]; exclude: string[] } {
  const all = csv(v);
  return {
    include: all.filter((t) => !t.startsWith('!')),
    exclude: all.filter((t) => t.startsWith('!')).map((t) => t.slice(1)),
  };
}

function intEnv(env: NodeJS.ProcessEnv, key: string): number | undefined {
  const v = env[key]?.trim();
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${key}="${v}": expected a whole number`);
  return n;
}

/**
 * Config precedence: CLI flags, then `SARAL_*` env vars (`SARAL_ENV`, `SARAL_BROWSER`,
 * `SARAL_HEADLESS`, `SARAL_WORKERS`, `SARAL_RETRIES`, `SARAL_TAGS`, `SARAL_WATCHDOG_MS`,
 * `SARAL_CYCLES`), then the plan, then `saral.project.yaml`.
 */
export function resolveRunConfig(
  cli: RunConfigInput,
  plan: TestPlan | null,
  project: Project,
  env: NodeJS.ProcessEnv = process.env,
): RunConfig {
  const envBrowser = env['SARAL_BROWSER']?.trim();
  if (envBrowser && !(BROWSERS as readonly string[]).includes(envBrowser))
    throw new Error(`SARAL_BROWSER="${envBrowser}": use one of ${BROWSERS.join(', ')}`);
  const envHeadless = env['SARAL_HEADLESS']?.trim();
  const envTags = env['SARAL_TAGS'] ? parseTags(env['SARAL_TAGS']) : undefined;
  return {
    environment:
      cli.environment ??
      (env['SARAL_ENV']?.trim() || undefined) ??
      plan?.environment ??
      project.defaultEnvironment ??
      null,
    browser:
      cli.browser ??
      (envBrowser as BrowserName | undefined) ??
      plan?.browser ??
      project.browser.name,
    headless:
      cli.headless ??
      (envHeadless ? /^(1|true|yes)$/i.test(envHeadless) : undefined) ??
      plan?.headless ??
      project.browser.headless,
    workers: cli.workers ?? intEnv(env, 'SARAL_WORKERS') ?? plan?.workers ?? 1,
    retries: cli.retries ?? intEnv(env, 'SARAL_RETRIES') ?? plan?.retries,
    tags: cli.tags ??
      envTags ?? { include: plan?.tags.include ?? [], exclude: plan?.tags.exclude ?? [] },
    watchdogMs: cli.watchdogMs ?? intEnv(env, 'SARAL_WATCHDOG_MS') ?? plan?.watchdog?.idleMs,
    cycles: cli.cycles ?? intEnv(env, 'SARAL_CYCLES') ?? plan?.cycles.count ?? 0,
  };
}

/** Every test file under `tests/`, project-relative with `/`. */
export async function listTests(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) await walk(abs);
      else if (/\.test\.ya?ml$/.test(e.name)) out.push(relative(root, abs).split(sep).join('/'));
    }
  };
  await walk(join(root, 'tests'));
  return out.sort();
}

/** Test files a path or glob names; a folder (`tests/lead`) means every test under it. */
export function matchTests(all: string[], pattern: string): string[] {
  const p = pattern.replace(/\\/g, '/').replace(/\/$/, '');
  if (/[*?[{]/.test(p)) return all.filter((t) => posix.matchesGlob(t, p));
  return all.filter((t) => t === p || t.startsWith(`${p}/`));
}

/** Plans under `plans/`: `<name>.plan.yaml`. */
export async function loadPlan(root: string, name: string): Promise<TestPlan> {
  const rel = /\.plan\.ya?ml$/.test(name) ? name : `plans/${name}.plan.yaml`;
  const text = await readFile(join(root, rel), 'utf8').catch(() => {
    throw new Error(`Test plan not found: ${rel}`);
  });
  return parseYaml(text, TestPlanSchema, rel);
}

interface Scope {
  path: string;
  settings: PlanSettings;
}

/**
 * Turns a plan into run items: the plan's `include` (root folder) and its Plan Folders, each
 * with setup and teardown tests, filtered by tags. Settings: CLI (`config`) > Test Instance >
 * Plan Folder (nearest first) > plan.
 */
export async function resolvePlan(
  root: string,
  plan: TestPlan,
  config: Pick<RunConfig, 'tags'> & Partial<Pick<RunConfig, 'environment' | 'browser' | 'retries'>>,
  cliOverrides: { environment?: boolean; browser?: boolean; retries?: boolean } = {},
): Promise<RunItem[]> {
  const all = await listTests(root);
  const tagsOf = new Map<string, string[]>();
  const tags = async (t: string) => {
    if (!tagsOf.has(t))
      tagsOf.set(t, (await loadTestCase(join(root, t), root).catch(() => null))?.tags ?? []);
    return tagsOf.get(t) ?? [];
  };
  const wanted = async (t: string) => {
    const tg = await tags(t);
    if (config.tags.exclude.some((x) => tg.includes(x))) return false;
    return config.tags.include.length === 0 || config.tags.include.some((x) => tg.includes(x));
  };
  const slaFor = (tg: string[], s: PlanSettings): Sla | undefined =>
    s.sla ?? tg.map((t) => plan.tagDefinitions[t]?.sla).find((x) => x !== undefined) ?? plan.sla;
  const items: RunItem[] = [];
  const settle = (s: PlanSettings): Partial<RunItem> => ({
    ...(cliOverrides.environment
      ? { environment: config.environment ?? null }
      : s.environment
        ? { environment: s.environment }
        : {}),
    ...(cliOverrides.browser && config.browser
      ? { browserName: config.browser }
      : s.browser
        ? { browserName: s.browser }
        : {}),
    ...(cliOverrides.retries && config.retries !== undefined
      ? { retries: config.retries }
      : s.retries !== undefined
        ? { retries: s.retries }
        : {}),
  });
  const hooks = (list: string[], phase: 'setup' | 'teardown', scope: Scope) =>
    list.flatMap((p) =>
      (matchTests(all, p).length ? matchTests(all, p) : [p]).map((test): RunItem => ({
        test,
        phase,
        group: scope.path,
        ...settle(scope.settings),
      })),
    );
  const addFolder = async (
    scope: Scope,
    tests: PlanFolder['tests'],
    setup: string[],
    teardown: string[],
  ) => {
    const mine: RunItem[] = [];
    for (const entry of tests) {
      const inst = typeof entry === 'string' ? { test: entry } : entry;
      const settings = { ...scope.settings, ...inst.settings };
      const matched = matchTests(all, inst.test);
      for (const test of matched) {
        if (!(await wanted(test))) continue;
        const tg = await tags(test);
        const sla = slaFor(tg, settings);
        mine.push({
          test,
          phase: 'test',
          group: scope.path,
          ...settle(settings),
          ...(inst.name ? { instance: inst.name } : {}),
          ...('rows' in inst && inst.rows ? { rowFilter: inst.rows } : {}),
          ...(tg.length ? { tags: tg } : {}),
          ...(sla ? { sla } : {}),
        });
      }
    }
    if (mine.length === 0) return;
    items.push(...hooks(setup, 'setup', scope), ...mine, ...hooks(teardown, 'teardown', scope));
  };
  const rootSettings: PlanSettings = {
    ...(plan.environment ? { environment: plan.environment } : {}),
    ...(plan.browser ? { browser: plan.browser } : {}),
    ...(plan.retries !== undefined ? { retries: plan.retries } : {}),
  };
  const rootTests = plan.include.filter(Boolean);
  const excluded = new Set(plan.exclude.flatMap((p) => matchTests(all, p)));
  const keep = (t: string) => !excluded.has(t);
  if (rootTests.length)
    await addFolder(
      { path: '', settings: rootSettings },
      // Once each: a test matched by a pattern and also listed by path runs once (B14).
      [...new Set(rootTests.flatMap((p) => matchTests(all, p).filter(keep)))],
      plan.setup,
      plan.teardown,
    );
  const walk = async (f: PlanFolder, parent: Scope) => {
    const scope: Scope = {
      path: parent.path ? `${parent.path}/${f.name}` : f.name,
      settings: { ...parent.settings, ...f.settings },
    };
    const tests: PlanFolder['tests'] = f.tests.flatMap((e): PlanFolder['tests'] =>
      typeof e === 'string' ? matchTests(all, e).filter(keep) : keep(e.test) ? [e] : [],
    );
    await addFolder(scope, tests, f.setup, f.teardown);
    for (const sub of f.folders) await walk(sub, scope);
  };
  for (const f of plan.folders) await walk(f, { path: '', settings: rootSettings });
  // Plan-level setup / teardown around folders when there is no root include.
  if (!rootTests.length && (plan.setup.length || plan.teardown.length)) {
    const scope = { path: '', settings: rootSettings };
    items.unshift(...hooks(plan.setup, 'setup', scope));
    items.push(...hooks(plan.teardown, 'teardown', scope));
  }
  return items;
}

/** Cloud and grid endpoints for remote browsers. */
export async function resolveGrid(
  grid: Grid,
  browser: BrowserName,
  secrets: SecretStore,
): Promise<NonNullable<LaunchExtras['remote']>> {
  const secret = async (key: string) =>
    grid.secretRef ? ((await secrets.get(grid.secretRef, key)) ?? undefined) : undefined;
  const user = await secret('username');
  const key = await secret('access_key');
  const token = await secret('token');
  const browserName = browser === 'firefox' ? 'pw-firefox' : browser === 'edge' ? 'edge' : 'chrome';
  switch (grid.kind) {
    case 'playwright':
    case 'selenium': {
      if (!grid.url) throw new Error(`Remote grid (${grid.kind}) needs \`url\``);
      return {
        protocol: grid.kind === 'playwright' ? 'playwright' : 'cdp',
        endpoint: grid.url,
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      };
    }
    case 'browserstack': {
      if (!user || !key) throw new Error('BrowserStack needs `username` and `access_key` secrets');
      const caps = {
        browser: browserName,
        'browserstack.username': user,
        'browserstack.accessKey': key,
        ...grid.capabilities,
      };
      const base = grid.url ?? 'wss://cdp.browserstack.com/playwright';
      return {
        protocol: 'playwright',
        endpoint: `${base}?caps=${encodeURIComponent(JSON.stringify(caps))}`,
      };
    }
    case 'lambdatest': {
      if (!user || !key) throw new Error('LambdaTest needs `username` and `access_key` secrets');
      const caps = {
        browserName:
          browser === 'firefox' ? 'pw-firefox' : browser === 'edge' ? 'MicrosoftEdge' : 'Chrome',
        browserVersion: 'latest',
        'LT:Options': { user, accessKey: key, ...grid.capabilities },
      };
      const base = grid.url ?? 'wss://cdp.lambdatest.com/playwright';
      return {
        protocol: 'playwright',
        endpoint: `${base}?capabilities=${encodeURIComponent(JSON.stringify(caps))}`,
      };
    }
    case 'saucelabs': {
      if (!grid.url) throw new Error("Sauce Labs needs `url` (your region's Playwright endpoint)");
      if (!user || !key) throw new Error('Sauce Labs needs `username` and `access_key` secrets');
      return {
        protocol: 'playwright',
        endpoint: grid.url,
        headers: { Authorization: `Basic ${Buffer.from(`${user}:${key}`).toString('base64')}` },
      };
    }
  }
}

/** Proxy profile → Playwright proxy settings (PAC: Chromium `--proxy-pac-url`). */
export async function resolveProxy(
  root: string,
  name: string,
  secrets: SecretStore,
): Promise<Pick<LaunchExtras, 'proxy' | 'args'>> {
  const rel = `proxies/${name}.yaml`;
  const text = await readFile(join(root, rel), 'utf8').catch(() => {
    throw new Error(`Proxy profile not found: ${rel}`);
  });
  const p = parseYaml(text, ProxyProfileSchema, rel);
  if (p.kind === 'pac') return { args: [`--proxy-pac-url=${p.pacUrl}`] };
  const username = p.secretRef ? await secrets.get(p.secretRef, 'username') : null;
  const password = p.secretRef ? await secrets.get(p.secretRef, 'password') : null;
  return {
    proxy: {
      server: p.server,
      ...(p.bypass.length ? { bypass: p.bypass.join(',') } : {}),
      ...(username ? { username } : {}),
      ...(password ? { password } : {}),
    },
  };
}

/** Browser options + proxy + grid for a run (plan wins over the project). */
export async function resolveLaunch(
  root: string,
  opts: {
    project: Project;
    plan?: TestPlan | null;
    browser: BrowserName;
    secrets: SecretStore;
    proxy?: string | undefined;
  },
): Promise<LaunchExtras | undefined> {
  const o: BrowserOptions | undefined = opts.plan?.browserOptions ?? opts.project.browser.options;
  const proxyName = opts.proxy ?? opts.plan?.proxy ?? opts.project.proxy;
  const grid = opts.plan?.grid ?? opts.project.grid;
  const proxy = proxyName ? await resolveProxy(root, proxyName, opts.secrets) : {};
  const x: LaunchExtras = {
    ...(o?.args.length || proxy.args ? { args: [...(o?.args ?? []), ...(proxy.args ?? [])] } : {}),
    ...(o && Object.keys(o.prefs).length ? { prefs: o.prefs } : {}),
    ...(o?.viewport ? { viewport: o.viewport } : {}),
    ...(o?.slowMoMs ? { slowMoMs: o.slowMoMs } : {}),
    ...(proxy.proxy ? { proxy: proxy.proxy } : {}),
    ...(grid ? { remote: await resolveGrid(grid, opts.browser, opts.secrets) } : {}),
    ...(opts.project.browser.permissions ? { permissions: opts.project.browser.permissions } : {}),
  };
  return Object.keys(x).length ? x : undefined;
}

export interface PlanRunRequest extends Omit<
  RunSetRequest,
  'tests' | 'items' | 'title' | 'environment' | 'outDir'
> {
  plan: TestPlan;
  config: RunConfig;
  /** Which settings came from the CLI (they win over folder / instance settings). */
  cliOverrides?: { environment?: boolean; browser?: boolean; retries?: boolean };
  outDir?: string;
  /** Rerun choice for Test Cycles (default: the plan's). */
  rerun?: 'failed' | 'failedAndSkipped';
  onCycle?: (cycle: number, items: number) => void;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/**
 * Runs a Test Plan: the first pass, then up to `config.cycles` Test Cycles over the tests that
 * failed (or failed and did not run). Writes each cycle into `cycle-<n>/` and the Consolidated
 * report (`run.json`, every test's last result plus `cycles`) into the plan run folder.
 */
export async function runPlan(req: PlanRunRequest): Promise<RunReport> {
  const outDir =
    req.outDir ?? join(req.projectRoot, 'results', 'plans', `${req.plan.name}-${stamp()}`);
  await mkdir(outDir, { recursive: true });
  const items = await resolvePlan(req.projectRoot, req.plan, req.config, req.cliOverrides ?? {});
  if (items.filter((i) => i.phase === 'test').length === 0)
    throw new Error(`Test plan "${req.plan.name}" selects no tests`);
  const rerun = req.rerun ?? req.plan.cycles.rerun;
  const base: Omit<RunSetRequest, 'items' | 'tests' | 'outDir' | 'title'> = {
    ...req,
    environment: req.config.environment,
    browserName: req.config.browser,
    headless: req.config.headless,
    workers: req.config.workers,
    planEvidence: req.plan.evidence,
    ...(req.config.watchdogMs ? { watchdogMs: req.config.watchdogMs } : {}),
  };
  const last = new Map<number, TestResult>();
  const history = new Map<number, string[]>();
  const cycles: CycleSummary[] = [];
  let todo = items.map((_, i) => i);
  let first: RunReport | null = null;
  for (let cycle = 1; cycle <= 1 + req.config.cycles && todo.length; cycle++) {
    req.onCycle?.(cycle, todo.length);
    const runItems = withHooks(items, todo);
    const r = await runTests({
      ...base,
      tests: [],
      items: runItems.map((i) => items[i] as RunItem),
      title: cycle === 1 ? `Plan ${req.plan.name}` : `Plan ${req.plan.name} · cycle ${cycle}`,
      outDir: join(outDir, `cycle-${cycle}`),
    });
    first ??= r;
    r.tests.forEach((t, k) => {
      const i = runItems[k] as number;
      last.set(i, t);
      history.set(i, [...(history.get(i) ?? []), outcome(t)]);
    });
    cycles.push({
      cycle,
      runId: r.runId,
      outDir: r.outDir,
      tests: r.tests.filter((t) => t.phase === 'test').map((t) => t.instance ?? t.testId),
      totals: r.totals,
    });
    if (r.status === 'stopped') break;
    todo = items
      .map((it, i) => ({ it, i }))
      .filter(({ it, i }) => {
        if (it.phase !== 'test') return false;
        const t = last.get(i);
        if (!t) return false;
        const notRun = t.stopped && t.steps.length === 0;
        return rerun === 'failedAndSkipped'
          ? t.status === 'failed'
          : t.status === 'failed' && !notRun;
      })
      .map(({ i }) => i);
  }
  const tests = items
    .map((_, i) => {
      const t = last.get(i);
      const h = history.get(i) ?? [];
      return t && h.length > 1 ? { ...t, cycleHistory: h } : t;
    })
    .filter((t): t is TestResult => !!t);
  const counted = tests.filter((t) => t.phase === 'test');
  const passed = counted.filter((t) => t.status === 'passed' && !t.stopped).length;
  const notRun = counted.filter((t) => t.stopped && t.steps.length === 0).length;
  const report: RunReport = {
    ...(first as RunReport),
    runId: `${req.plan.name}-${stamp()}`,
    title: `Plan ${req.plan.name}`,
    durationMs: cycles.length ? Date.now() - new Date((first as RunReport).startedAt).getTime() : 0,
    status:
      first?.status === 'stopped' ? 'stopped' : passed === counted.length ? 'passed' : 'failed',
    totals: { tests: counted.length, passed, failed: counted.length - passed - notRun, notRun },
    tests,
    outDir,
    plan: req.plan.name,
    cycles,
    tagDefinitions: Object.fromEntries(
      Object.entries(req.plan.tagDefinitions).map(([k, v]) => [
        k,
        {
          ...(v.owner ? { owner: v.owner } : {}),
          ...(v.area ? { area: v.area } : {}),
          ...(v.description ? { description: v.description } : {}),
        },
      ]),
    ),
  };
  await writeFile(join(outDir, 'run.json'), JSON.stringify(report, null, 2));
  return report;
}

const outcome = (t: TestResult) => (t.stopped && t.steps.length === 0 ? 'notRun' : t.status);

/** Item indexes to run in a cycle: the chosen tests plus their groups' setup and teardown. */
function withHooks(items: RunItem[], tests: number[]): number[] {
  const groups = new Set(tests.map((i) => items[i]?.group ?? ''));
  const set = new Set(tests);
  return items
    .map((it, i) => ({ it, i }))
    .filter(({ it, i }) => set.has(i) || (it.phase !== 'test' && groups.has(it.group ?? '')))
    .map(({ i }) => i);
}

/** Loads the project file of a project root (CLI, Studio). */
export const loadProjectFile = (root: string): Promise<Project> => loadProject(root);
