import { access } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  ReloadModeSchema,
  TestPlanSchema,
  type BrowserName,
  type Connection,
  type Evidence,
} from '@saral/model';
import { openMetadataService, type SecretStore } from '@saral/metadata';
import {
  findProjectRoot,
  listTests,
  loadConnection,
  loadEnvironment,
  loadPlan,
  loadProjectFile,
  matchTests,
  parseTags,
  resolveLaunch,
  resolvePlan,
  resolveRunConfig,
  runPlan,
  runTests,
  validateProjectFiles,
  type RunReport,
} from '@saral/engine';
import { writeReports, type ReportFormat } from '@saral/reporter';
import { builtinRegistry } from '@saral/steps';
import { cliSecretStore, connectionFromEnv } from './secrets';
import { failReason, isFlaky, sendNotifications, summaryText } from './notify';

export const PACKAGE_NAME = '@saral/cli';
export const VERSION = '0.11.0';

/** Exit codes for CI. */
export const EXIT = { passed: 0, failed: 1, usage: 2, infra: 3 } as const;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  env: NodeJS.ProcessEnv;
  cwd: string;
}

const defaultIo = (): Io => ({
  out: (s) => process.stdout.write(`${s}\n`),
  err: (s) => process.stderr.write(`${s}\n`),
  env: process.env,
  cwd: process.cwd(),
});

class UsageError extends Error {}

const HELP = `saral ${VERSION} — SaralAutomation command line

Usage:
  saral run [tests|folders|globs...] [--plan <name>] [options]
  saral list [tests|plans|environments|connections] [--plan <name>] [--tags ...]
  saral validate            (alias: saral lint) check every project file
  saral sync-metadata --connection <name> [--mode changed|all|reconnect]
  saral serve [--port 8787]  start runs over HTTP (POST /runs, bearer SARAL_TRIGGER_TOKEN)

Run options:
  --project <dir>         project folder (default: the one holding the current folder)
  --plan <name>           run plans/<name>.plan.yaml
  --env <name>            environment          (env SARAL_ENV)
  --browser <name>        chromium|chrome|edge|firefox (env SARAL_BROWSER)
  --headless / --headed                         (env SARAL_HEADLESS)
  --workers <n>           parallel workers     (env SARAL_WORKERS)
  --retries <n>           retry override       (env SARAL_RETRIES)
  --cycles <n>            extra Test Cycles over failed tests (env SARAL_CYCLES)
  --rerun failed|failedAndSkipped
  --tags a,b,!c           include a or b, exclude c (env SARAL_TAGS)
  --watchdog <ms>         end a test with no progress (env SARAL_WATCHDOG_MS)
  --report html,junit,json,csv   (default html,junit,json)
  --out <dir>             results folder
  --cache reuse|refresh|reload   Metadata Cache before running (default reuse)
  --cache-dir <dir>       Metadata Cache folder (env SARAL_CACHE_DIR)
  --connection-env <name> build connection <name> from SARAL_SF_* env vars (CI)
  --proxy <name>          proxies/<name>.yaml
  --secret ref:key=value  secret for this run (wins over SARAL_SECRET_* and the keychain)
  --trace onFailure|always|off   --video onFailure|always|off
  --screenshots never|onFailure|always|beforeAfter
                          Evidence for this run (wins over test, plan and project Evidence)
  --no-notify             skip the plan's Slack / email notifications

Exit codes: 0 passed, 1 tests failed, 2 bad input / validation errors, 3 could not run.`;

const OPTIONS = {
  project: { type: 'string' },
  plan: { type: 'string' },
  env: { type: 'string' },
  browser: { type: 'string' },
  headless: { type: 'boolean' },
  headed: { type: 'boolean' },
  workers: { type: 'string' },
  retries: { type: 'string' },
  cycles: { type: 'string' },
  rerun: { type: 'string' },
  tags: { type: 'string' },
  watchdog: { type: 'string' },
  report: { type: 'string' },
  out: { type: 'string' },
  cache: { type: 'string' },
  'cache-dir': { type: 'string' },
  'connection-env': { type: 'string', multiple: true },
  connection: { type: 'string' },
  mode: { type: 'string' },
  proxy: { type: 'string' },
  secret: { type: 'string', multiple: true },
  trace: { type: 'string' },
  video: { type: 'string' },
  screenshots: { type: 'string' },
  'no-notify': { type: 'boolean' },
  port: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

type Flags = ReturnType<typeof parse>['values'];
const parse = (args: string[]) =>
  parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });

const int = (v: string | undefined, flag: string, min = 0) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min)
    throw new UsageError(`--${flag} "${v}": expected a whole number ≥ ${min}`);
  return n;
};
const oneOf = <T extends string>(v: string | undefined, flag: string, all: readonly T[]) => {
  if (v === undefined) return undefined;
  if (!(all as readonly string[]).includes(v))
    throw new UsageError(`--${flag} "${v}": use one of ${all.join(', ')}`);
  return v as T;
};

/** Runs the CLI; resolves to the process exit code. */
export async function main(argv: string[], io: Io = defaultIo()): Promise<number> {
  let flags: Flags;
  let rest: string[];
  try {
    const p = parse(argv);
    flags = p.values;
    rest = p.positionals;
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${HELP}`);
    return EXIT.usage;
  }
  if (flags.version) {
    io.out(VERSION);
    return EXIT.passed;
  }
  const [cmd, ...args] = rest;
  if (flags.help || !cmd) {
    io.out(HELP);
    return flags.help ? EXIT.passed : EXIT.usage;
  }
  try {
    if (flags['cache-dir']) io.env['SARAL_CACHE_DIR'] = resolve(io.cwd, flags['cache-dir']);
    const root = flags.project
      ? await access(join(resolve(io.cwd, flags.project), 'saral.project.yaml')).then(
          () => resolve(io.cwd, flags.project as string),
          () => {
            throw new UsageError(`No saral.project.yaml in ${flags.project}`);
          },
        )
      : await findProjectRoot(io.cwd).catch(() => {
          throw new UsageError('No saral.project.yaml here or above; pass --project <dir>');
        });
    switch (cmd) {
      case 'run':
        return await runCommand(root, args, flags, io);
      case 'list':
        return await listCommand(root, args, flags, io);
      case 'validate':
      case 'lint':
        return await validateCommand(root, io);
      case 'sync-metadata':
        return await syncCommand(root, flags, io);
      case 'serve':
        return await serveCommand(root, flags, io);
      default:
        throw new UsageError(`Unknown command "${cmd}"`);
    }
  } catch (e) {
    if (e instanceof UsageError || (e as Error).name === 'ModelValidationError') {
      io.err(`error: ${(e as Error).message}`);
      return EXIT.usage;
    }
    io.err(`error: ${(e as Error).message}`);
    return EXIT.infra;
  }
}

/** Connections built from env vars, with their secrets added to the store. */
async function envConnections(
  names: string[] | undefined,
  io: Io,
  secretFlags: string[],
): Promise<{ connections: Record<string, Connection>; secrets: SecretStore }> {
  const connections: Record<string, Connection> = {};
  const extra: string[] = [];
  for (const n of names ?? []) {
    const c = await connectionFromEnv(n, io.env).catch((e: unknown) => {
      throw new UsageError((e as Error).message);
    });
    connections[n] = c.connection;
    for (const [ref, key, value] of c.secrets) extra.push(`${ref}:${key}=${value}`);
  }
  return { connections, secrets: await cliSecretStore([...extra, ...secretFlags], io.env) };
}

async function cacheBeforeRun(
  root: string,
  mode: 'reuse' | 'refresh' | 'reload',
  connections: string[],
  extra: Record<string, Connection>,
  secrets: SecretStore,
  io: Io,
) {
  if (mode === 'reuse') return;
  for (const name of connections) {
    const c = extra[name] ?? (await loadConnection(root, name));
    if (c.auth === 'web' || c.auth === 'runAs') continue;
    const { service } = await openMetadataService(c, secrets, { projectRoot: root });
    const r = await service.reload(mode === 'refresh' ? 'changed' : 'all');
    io.out(`metadata ${name}: ${JSON.stringify(r)}`);
    service.cache.close();
  }
}

async function runCommand(root: string, args: string[], f: Flags, io: Io): Promise<number> {
  const project = await loadProjectFile(root);
  const plan = f.plan ? await planOrUsage(root, f.plan) : null;
  if (!plan && args.length === 0)
    throw new UsageError('Give tests, folders or globs, or --plan <name>');
  const browser = oneOf(f.browser, 'browser', ['chromium', 'chrome', 'edge', 'firefox'] as const);
  const config = resolveRunConfig(
    {
      environment: f.env,
      browser,
      headless: f.headless ? true : f.headed ? false : undefined,
      workers: int(f.workers, 'workers', 1),
      retries: int(f.retries, 'retries'),
      cycles: int(f.cycles, 'cycles'),
      tags: f.tags !== undefined ? parseTags(f.tags) : undefined,
      watchdogMs: int(f.watchdog, 'watchdog', 1000),
    },
    plan,
    project,
    io.env,
  );
  const formats = (f.report ?? 'html,junit,json').split(',').map((s) => s.trim()) as ReportFormat[];
  for (const x of formats) oneOf(x, 'report', ['html', 'junit', 'json', 'csv'] as const);
  const cache = oneOf(f.cache, 'cache', ['reuse', 'refresh', 'reload'] as const) ?? 'reuse';
  const { connections, secrets } = await envConnections(f['connection-env'], io, f.secret ?? []);
  if (config.environment)
    await loadEnvironment(root, config.environment).catch((e: unknown) => {
      throw new UsageError((e as Error).message);
    });
  const env = config.environment ? await loadEnvironment(root, config.environment) : null;
  await cacheBeforeRun(
    root,
    cache,
    [...new Set([...Object.values(env?.connections ?? {}), ...Object.keys(connections)])],
    connections,
    secrets,
    io,
  );
  const launch = await resolveLaunch(root, {
    project,
    plan,
    browser: config.browser,
    secrets,
    proxy: f.proxy,
  });
  const common = {
    projectRoot: root,
    registry: builtinRegistry(),
    secrets,
    connections,
    ...(launch ? { launch } : {}),
    evidence: cliEvidence(f),
  };
  const outDir = f.out ? resolve(io.cwd, f.out) : undefined;
  const progress = (s: string) => io.out(s);
  let report: RunReport;
  if (plan) {
    io.out(
      `plan ${plan.name}: env ${config.environment ?? '-'} · ${config.browser}${config.headless ? ' headless' : ''} · ${config.workers} worker(s)`,
    );
    report = await runPlan({
      ...common,
      plan,
      config,
      cliOverrides: { environment: !!f.env, browser: !!browser, retries: f.retries !== undefined },
      ...(outDir ? { outDir } : {}),
      ...(f.rerun
        ? { rerun: oneOf(f.rerun, 'rerun', ['failed', 'failedAndSkipped'] as const) ?? 'failed' }
        : {}),
      onCycle: (c, n) => c > 1 && progress(`cycle ${c}: rerunning ${n} test(s)`),
      onEvent: (e) => {
        if (e.kind === 'testEnd')
          progress(
            `  ${e.result.status === 'passed' ? '✓' : '✗'} ${e.result.instance ?? e.result.name} (${(e.result.durationMs / 1000).toFixed(1)} s)${isFlaky(e.result) ? ` — flaky, passed on attempt ${e.result.attempts}` : ''}${e.result.status === 'failed' ? ` — ${failReason(e.result)}` : ''}`,
          );
      },
    });
  } else {
    const all = await listTests(root);
    const picked = [...new Set(args.flatMap((a) => matchTests(all, a.replace(/\\/g, '/'))))];
    if (!picked.length) throw new UsageError(`No tests match ${args.join(' ')}`);
    const items = await resolvePlan(
      root,
      TestPlanSchema.parse({ name: 'cli', include: picked }),
      config,
    );
    if (!items.length) throw new UsageError('No tests left after the tag filter');
    report = await runTests({
      ...common,
      tests: [],
      items,
      title: args.join(' '),
      environment: config.environment,
      browserName: config.browser as BrowserName,
      headless: config.headless,
      workers: config.workers,
      ...(config.retries !== undefined ? { retries: config.retries } : {}),
      ...(config.watchdogMs ? { watchdogMs: config.watchdogMs } : {}),
      ...(outDir ? { outDir } : {}),
      onEvent: (e) => {
        if (e.kind === 'testEnd')
          progress(
            `  ${e.result.status === 'passed' ? '✓' : '✗'} ${e.result.name} (${(e.result.durationMs / 1000).toFixed(1)} s)${isFlaky(e.result) ? ` — flaky, passed on attempt ${e.result.attempts}` : ''}${e.result.status === 'failed' ? ` — ${failReason(e.result)}` : ''}`,
          );
      },
    });
  }
  const files = await writeReports(report, formats);
  io.out(summaryText(report, files));
  if (plan && !f['no-notify'])
    for (const line of await sendNotifications(
      report,
      plan.notify,
      secrets,
      {},
      { report: files.html },
    ))
      io.out(line);
  if (
    report.totals.tests > 0 &&
    report.tests.every((t) => t.stopped && t.steps.length === 0 && t.error)
  )
    return EXIT.infra;
  return report.status === 'passed' ? EXIT.passed : EXIT.failed;
}

const planOrUsage = (root: string, name: string) =>
  loadPlan(root, name).catch((e: unknown) => {
    if ((e as Error).name === 'ModelValidationError') throw e;
    throw new UsageError((e as Error).message);
  });

async function listCommand(root: string, args: string[], f: Flags, io: Io): Promise<number> {
  const what = args[0] ?? 'tests';
  const { readdir } = await import('node:fs/promises');
  const names = async (dir: string, re: RegExp) =>
    (await readdir(join(root, dir)).catch(() => [] as string[]))
      .filter((n) => re.test(n))
      .map((n) => n.replace(re, ''))
      .sort();
  switch (what) {
    case 'plans':
      for (const n of await names('plans', /\.plan\.ya?ml$/)) io.out(n);
      return EXIT.passed;
    case 'environments':
      for (const n of await names('environments', /\.ya?ml$/)) io.out(n);
      return EXIT.passed;
    case 'connections':
      for (const n of await names('connections', /\.ya?ml$/)) io.out(n);
      return EXIT.passed;
    case 'tests': {
      const project = await loadProjectFile(root);
      const plan = f.plan
        ? await planOrUsage(root, f.plan)
        : TestPlanSchema.parse({ name: 'all', include: ['tests'] });
      const config = resolveRunConfig(
        { tags: f.tags !== undefined ? parseTags(f.tags) : undefined },
        plan,
        project,
        io.env,
      );
      for (const i of await resolvePlan(root, plan, config))
        io.out(
          [
            i.test,
            i.phase !== 'test' ? `[${i.phase}]` : '',
            i.group ? `(${i.group})` : '',
            i.instance ? `"${i.instance}"` : '',
            i.tags?.length ? `#${i.tags.join(' #')}` : '',
          ]
            .filter(Boolean)
            .join(' '),
        );
      return EXIT.passed;
    }
    default:
      throw new UsageError(`saral list ${what}: use tests, plans, environments or connections`);
  }
}

async function validateCommand(root: string, io: Io): Promise<number> {
  const problems = await validateProjectFiles(root);
  for (const p of problems)
    io.out(
      `${p.path}${p.line ? `:${p.line}` : ''}${p.stepId ? ` [${p.stepId}]` : ''} ${p.kind}: ${p.message}`,
    );
  io.out(problems.length ? `${problems.length} problem(s)` : 'No problems found');
  return problems.length ? EXIT.usage : EXIT.passed;
}

async function syncCommand(root: string, f: Flags, io: Io): Promise<number> {
  if (!f.connection) throw new UsageError('saral sync-metadata needs --connection <name>');
  const mode = ReloadModeSchema.parse(f.mode ?? 'changed');
  const { connections, secrets } = await envConnections(f['connection-env'], io, f.secret ?? []);
  const c = connections[f.connection] ?? (await loadConnection(root, f.connection));
  const { service, org } = await openMetadataService(c, secrets, { projectRoot: root });
  try {
    const r = await service.reload(mode);
    io.out(`Synced ${f.connection} (${org.orgId}) mode ${mode}: ${JSON.stringify(r)}`);
  } finally {
    service.cache.close();
  }
  return EXIT.passed;
}

/**
 * Run trigger: `POST /runs` with `Authorization: Bearer <SARAL_TRIGGER_TOKEN>` and a JSON body of
 * CLI arguments (`{"args":["run","--plan","regression"]}`) starts a run; `GET /runs/<id>` returns
 * its status and exit code. One run at a time.
 */
export function triggerServer(root: string, io: Io, token: string): Server {
  const runs = new Map<string, { status: 'running' | 'done'; exitCode?: number; log: string[] }>();
  let busy = false;
  return createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${token}`)
      return send(401, { error: 'unauthorized' });
    const m = /^\/runs\/([\w-]+)$/.exec(req.url ?? '');
    if (req.method === 'GET' && m) {
      const r = runs.get(m[1] as string);
      return r ? send(200, r) : send(404, { error: 'not found' });
    }
    if (req.method !== 'POST' || req.url !== '/runs') return send(404, { error: 'not found' });
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      let args: string[];
      try {
        const parsed = JSON.parse(body || '{}') as { args?: unknown };
        args = Array.isArray(parsed.args) ? parsed.args.map(String) : [];
      } catch {
        return send(400, { error: 'invalid JSON' });
      }
      if (args[0] !== 'run') return send(400, { error: 'args must start with "run"' });
      if (args.some((a) => a === '--project' || a.startsWith('--secret')))
        return send(400, { error: '--project and --secret are not allowed here' });
      if (busy) return send(409, { error: 'a run is in progress' });
      busy = true;
      const id = new Date().toISOString().replace(/\D/g, '');
      const entry: { status: 'running' | 'done'; exitCode?: number; log: string[] } = {
        status: 'running',
        log: [],
      };
      runs.set(id, entry);
      const runIo: Io = { ...io, out: (s) => entry.log.push(s), err: (s) => entry.log.push(s) };
      void main([...args, '--project', root], runIo)
        .then((code) => {
          entry.exitCode = code;
        })
        .finally(() => {
          entry.status = 'done';
          busy = false;
        });
      send(202, { id });
    });
  });
}

async function serveCommand(root: string, f: Flags, io: Io): Promise<number> {
  const token = io.env['SARAL_TRIGGER_TOKEN'];
  if (!token || token.length < 16) throw new UsageError('Set SARAL_TRIGGER_TOKEN (16+ characters)');
  const port = int(f.port, 'port', 1) ?? 8787;
  const server = triggerServer(root, io, token);
  await new Promise<void>((r) => server.listen(port, r));
  io.out(`saral serve: listening on :${port} (POST /runs)`);
  await new Promise<void>((r) => server.on('close', r));
  return EXIT.passed;
}

/** Run options Evidence from `--trace`, `--video` and `--screenshots` (unset flags inherit). */
function cliEvidence(f: { trace?: string; video?: string; screenshots?: string }): Evidence {
  const capture = ['off', 'onFailure', 'always'] as const;
  const trace = f.trace ? oneOf(f.trace, 'trace', capture) : undefined;
  const video = f.video ? oneOf(f.video, 'video', capture) : undefined;
  const screenshots = f.screenshots
    ? oneOf(f.screenshots, 'screenshots', ['never', 'onFailure', 'always', 'beforeAfter'] as const)
    : undefined;
  return {
    ...(trace ? { trace } : {}),
    ...(video ? { video } : {}),
    ...(screenshots ? { screenshots } : {}),
  };
}
