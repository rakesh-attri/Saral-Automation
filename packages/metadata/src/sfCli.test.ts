import { describe, expect, it } from 'vitest';
import { sfAliasList, sfCliVersion, sfLoginWeb, type ExecLike, type ExecOptions } from './sfCli';

const fake = (
  stdout: string,
  stderr = '',
  code = 0,
): ExecLike & { calls: { args: string[]; opts?: ExecOptions | undefined }[] } => {
  const calls: { args: string[]; opts?: ExecOptions | undefined }[] = [];
  const fn = (async (_f: string, args: string[], opts?: ExecOptions) => {
    calls.push({ args, opts });
    return { stdout, stderr, code };
  }) as ExecLike & { calls: typeof calls };
  fn.calls = calls;
  return fn;
};

describe('sfCliVersion', () => {
  it('reads the version', async () => {
    expect(await sfCliVersion(fake('@salesforce/cli/2.71.6 win32-x64 node-v22.11.0\n'))).toBe(
      '2.71.6',
    );
  });
  it('is null when sf is not installed', async () => {
    const missing = fake('', "'sf' is not recognized as an internal or external command", 1);
    expect(await sfCliVersion(missing)).toBeNull();
  });
});

describe('sfAliasList', () => {
  it('lists aliases sorted', async () => {
    const exec = fake(
      JSON.stringify({
        status: 0,
        result: [
          { alias: 'zeta', value: 'z@x.com' },
          { alias: 'dev', value: 'd@x.com' },
          { alias: 'broken' },
        ],
      }),
    );
    expect(await sfAliasList(exec)).toEqual([
      { alias: 'dev', username: 'd@x.com' },
      { alias: 'zeta', username: 'z@x.com' },
    ]);
  });
  it('says how to install the CLI when it is missing', async () => {
    await expect(sfAliasList(fake('', 'sf: command not found', 127))).rejects.toThrow(
      /Install the Salesforce CLI/,
    );
  });
});

describe('sfLoginWeb', () => {
  const ok = JSON.stringify({
    status: 0,
    result: { username: 'me@x.com', instanceUrl: 'https://x.my.salesforce.com', orgId: '00Dxx' },
  });

  it('runs sf org login web with the alias and no time limit', async () => {
    const exec = fake(ok);
    const r = await sfLoginWeb(
      { alias: 'my-dev', instanceUrl: 'https://login.salesforce.com/' },
      exec,
    );
    expect(r).toEqual({
      username: 'me@x.com',
      instanceUrl: 'https://x.my.salesforce.com',
      orgId: '00Dxx',
    });
    expect(exec.calls[0]?.args).toEqual([
      'org',
      'login',
      'web',
      '--alias',
      'my-dev',
      '--instance-url',
      'https://login.salesforce.com',
      '--json',
    ]);
    expect(exec.calls[0]?.opts?.timeoutMs).toBe(0);
  });

  it('rejects an alias or URL that could reach the shell', async () => {
    const exec = fake(ok);
    await expect(
      sfLoginWeb({ alias: 'a&calc', instanceUrl: 'https://login.salesforce.com' }, exec),
    ).rejects.toThrow(/Invalid Salesforce CLI alias/);
    await expect(
      sfLoginWeb({ alias: 'a', instanceUrl: 'https://x.com/&calc' }, exec),
    ).rejects.toThrow(/Login URL/);
    await expect(sfLoginWeb({ alias: 'a', instanceUrl: 'http://x.com' }, exec)).rejects.toThrow(
      /Login URL/,
    );
    expect(exec.calls).toHaveLength(0);
  });

  it('reports a failed or cancelled login', async () => {
    await expect(
      sfLoginWeb(
        { alias: 'a', instanceUrl: 'https://login.salesforce.com' },
        fake(JSON.stringify({ status: 1, message: 'The user denied access' }), '', 1),
      ),
    ).rejects.toThrow(/Browser login failed: The user denied access/);
    const ctl = new AbortController();
    ctl.abort();
    await expect(
      sfLoginWeb(
        { alias: 'a', instanceUrl: 'https://login.salesforce.com', signal: ctl.signal },
        fake('', 'cancelled', 1),
      ),
    ).rejects.toThrow(/cancelled/);
  });

  it('reports output that is not JSON', async () => {
    await expect(
      sfLoginWeb(
        { alias: 'a', instanceUrl: 'https://login.salesforce.com' },
        fake('oops', 'boom', 1),
      ),
    ).rejects.toThrow(/Salesforce CLI failed for "a"/);
  });
});
