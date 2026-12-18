import { execFile } from 'node:child_process';
import { ConnectionError } from './errors';
import { redact } from './secrets';

export interface SfCliOrg {
  accessToken: string;
  instanceUrl: string;
  username?: string | undefined;
}

export type ExecLike = (
  file: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string; code: number }>;

const ALIAS = /^[\w.@+-]+$/;

/** Time limit of one `sf` call (ms); the CLI is killed after it. */
export const SF_CLI_TIMEOUT_MS = 120_000;

const defaultExec: ExecLike = (file, args) =>
  new Promise((resolve) => {
    // `sf` is a .cmd shim on Windows, which needs a shell; the alias is validated against ALIAS.
    execFile(
      file,
      args,
      {
        shell: process.platform === 'win32',
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        // A CLI that never answers would leave every metadata read waiting on it.
        timeout: SF_CLI_TIMEOUT_MS,
        // Test runners set FORCE_COLOR, which makes sf colourise its --json output.
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', SF_DISABLE_COLORS: 'true' },
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        const timedOut = err?.killed && !String(stdout).trim();
        resolve({
          stdout: String(stdout),
          stderr: timedOut
            ? `sf did not answer within ${SF_CLI_TIMEOUT_MS / 1000} s`
            : String(stderr),
          code,
        });
      },
    );
  });

const looksLikeToken = (t: string) => /^00D\w+!/.test(t);

interface SfJson<T> {
  status?: number;
  message?: string;
  result?: T;
}

async function runJson<T>(exec: ExecLike, alias: string, args: string[]): Promise<SfJson<T>> {
  const r = await exec('sf', args);
  try {
    // eslint-disable-next-line no-control-regex -- strip ANSI colour codes defensively
    return JSON.parse(r.stdout.replace(/\u001b\[[0-9;]*m/g, '')) as SfJson<T>;
  } catch {
    const hint = /not recognized|ENOENT|not found/i.test(r.stderr)
      ? 'Install the Salesforce CLI (npm install -g @salesforce/cli).'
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
