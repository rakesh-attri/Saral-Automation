import { execFile } from 'node:child_process';
import { ConnectionError } from './errors';
import { redact } from './secrets';

export interface SfCliOrg {
  accessToken: string;
  instanceUrl: string;
  username?: string | undefined;
}

export interface ExecOptions {
  /** Time limit (ms); 0 = none (`sf org login web` waits for the user). Default SF_CLI_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Kills the CLI (Cancel in the Setup guide). */
  signal?: AbortSignal;
}

export type ExecLike = (
  file: string,
  args: string[],
  opts?: ExecOptions,
) => Promise<{ stdout: string; stderr: string; code: number }>;

const ALIAS = /^[\w.@+-]+$/;

/** Time limit of one `sf` call (ms); the CLI is killed after it. */
export const SF_CLI_TIMEOUT_MS = 120_000;

const defaultExec: ExecLike = (file, args, opts = {}) =>
  new Promise((resolve) => {
    const timeout = opts.timeoutMs ?? SF_CLI_TIMEOUT_MS;
    // `sf` is a .cmd shim on Windows, which needs a shell; the alias is validated against ALIAS.
    execFile(
      file,
      args,
      {
        shell: process.platform === 'win32',
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        // A CLI that never answers would leave every metadata read waiting on it.
        timeout,
        ...(opts.signal ? { signal: opts.signal } : {}),
        // Test runners set FORCE_COLOR, which makes sf colourise its --json output.
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', SF_DISABLE_COLORS: 'true' },
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        const killed = err?.killed && !String(stdout).trim();
        resolve({
          stdout: String(stdout),
          stderr: opts.signal?.aborted
            ? 'cancelled'
            : killed
              ? `sf did not answer within ${timeout / 1000} s`
              : String(stderr),
          code,
        });
      },
    );
  });

/** What the Setup guide says when `sf` is not installed. */
export const INSTALL_HINT = 'Install the Salesforce CLI (npm install -g @salesforce/cli).';
const cliMissing = (stderr: string) => /not recognized|ENOENT|not found/i.test(stderr);

const looksLikeToken = (t: string) => /^00D\w+!/.test(t);

interface SfJson<T> {
  status?: number;
  message?: string;
  result?: T;
}

async function runJson<T>(
  exec: ExecLike,
  alias: string,
  args: string[],
  opts?: ExecOptions,
): Promise<SfJson<T>> {
  const r = opts ? await exec('sf', args, opts) : await exec('sf', args);
  if (opts?.signal?.aborted) throw new ConnectionError('Browser login cancelled');
  try {
    // eslint-disable-next-line no-control-regex -- strip ANSI colour codes defensively
    return JSON.parse(r.stdout.replace(/\u001b\[[0-9;]*m/g, '')) as SfJson<T>;
  } catch {
    const hint = cliMissing(r.stderr)
      ? INSTALL_HINT
      : redact(
          `exit ${r.code}; ${(r.stderr.trim() || r.stdout.trim()).slice(0, 300) || 'no output'}`,
        ).replace(/00D\w{12,15}![\w.]+/g, '***');
    throw new ConnectionError(`Salesforce CLI failed for "${alias}". ${hint}`);
  }
}

/** Reads the CLI's current session for an alias via `sf org display --target-org <alias> --json`. */
export async function sfOrgDisplay(alias: string, exec: ExecLike = defaultExec): Promise<SfCliOrg> {
  if (!ALIAS.test(alias)) throw new ConnectionError(`Invalid Salesforce CLI alias "${alias}"`);
  const json = await runJson<Partial<SfCliOrg>>(exec, alias, [
    'org',
    'display',
    '--target-org',
    alias,
    '--json',
  ]);
  const res = json?.result;
  if (json?.status !== 0 || !res?.instanceUrl) {
    throw new ConnectionError(
      `Salesforce CLI has no usable session for "${alias}": ${redact(json?.message ?? 'no instance URL')}. Run: sf org login web --alias ${alias}`,
    );
  }
  let accessToken = res.accessToken ?? '';
  if (!looksLikeToken(accessToken)) {
    // Newer sf versions hide secrets in `org display`; ask for the token explicitly.
    const t = await runJson<{ accessToken?: string }>(exec, alias, [
      'org',
      'auth',
      'show-access-token',
      '--target-org',
      alias,
      '--json',
    ]);
    accessToken = t?.status === 0 ? (t.result?.accessToken ?? '') : '';
    if (!looksLikeToken(accessToken))
      throw new ConnectionError(
        `Salesforce CLI did not return an access token for "${alias}". Run: sf org login web --alias ${alias}`,
      );
  }
  return { accessToken, instanceUrl: res.instanceUrl, username: res.username };
}

/** The installed Salesforce CLI's version (`sf --version`), or null when `sf` is not installed. */
export async function sfCliVersion(exec: ExecLike = defaultExec): Promise<string | null> {
  const r = await exec('sf', ['--version'], { timeoutMs: 30_000 });
  if (r.code !== 0 || cliMissing(r.stderr)) return null;
  return /@salesforce\/cli\/(\S+)/.exec(r.stdout)?.[1] ?? (r.stdout.trim().split(/\s+/)[0] || null);
}

export interface SfAlias {
  alias: string;
  username: string;
}

/** The CLI's aliases (`sf alias list --json`), sorted by alias. */
export async function sfAliasList(exec: ExecLike = defaultExec): Promise<SfAlias[]> {
  const json = await runJson<{ alias?: string; value?: string }[]>(exec, 'alias list', [
    'alias',
    'list',
    '--json',
  ]);
  if (json.status !== 0 || !Array.isArray(json.result))
    throw new ConnectionError(
      `Salesforce CLI could not list aliases: ${json.message ?? 'no result'}`,
    );
  return json.result
    .filter((a): a is { alias: string; value: string } => !!a.alias && !!a.value)
    .map((a) => ({ alias: a.alias, username: a.value }))
    .sort((a, b) => a.alias.localeCompare(b.alias));
}

/** Login URLs Browser login accepts: https, a host name, nothing after the path's first `/`. */
const LOGIN_URL = /^https:\/\/[a-z0-9][a-z0-9.-]*(:\d{1,5})?\/?$/i;

export interface SfLoginWebInput {
  alias: string;
  /** `https://login.salesforce.com`, `https://test.salesforce.com` or a My Domain URL. */
  instanceUrl: string;
  signal?: AbortSignal;
}

/**
 * Browser login: `sf org login web --alias <alias> --instance-url <url> --json`. The CLI opens the
 * system browser and waits (no time limit) until the user has signed in; the session stays in the
 * CLI's own store, so no secret passes through Studio.
 */
export async function sfLoginWeb(
  input: SfLoginWebInput,
  exec: ExecLike = defaultExec,
): Promise<{ username: string; instanceUrl: string; orgId: string | null }> {
  const { alias, instanceUrl, signal } = input;
  if (!ALIAS.test(alias)) throw new ConnectionError(`Invalid Salesforce CLI alias "${alias}"`);
  if (!LOGIN_URL.test(instanceUrl))
    throw new ConnectionError(
      `Login URL must look like https://login.salesforce.com: "${instanceUrl}"`,
    );
  const json = await runJson<{ username?: string; instanceUrl?: string; orgId?: string }>(
    exec,
    alias,
    [
      'org',
      'login',
      'web',
      '--alias',
      alias,
      '--instance-url',
      instanceUrl.replace(/\/$/, ''),
      '--json',
    ],
    { timeoutMs: 0, ...(signal ? { signal } : {}) },
  );
  const res = json.result;
  if (json.status !== 0 || !res?.username)
    throw new ConnectionError(
      `Browser login failed: ${redact(json.message ?? 'no user returned')}`,
    );
  return {
    username: res.username,
    instanceUrl: res.instanceUrl ?? instanceUrl,
    orgId: res.orgId ?? null,
  };
}
