import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemorySecretStore } from '@saral/metadata';
import { NotifySchema } from '@saral/model';
import type { RunReport } from '@saral/engine';
import { EXIT, PACKAGE_NAME, main, triggerServer, type Io } from './index';
import { cliSecretStore, connectionFromEnv, parseSecretFlag } from './secrets';
import { isFlaky, sendNotifications, summaryText } from './notify';

function io(env: NodeJS.ProcessEnv = {}, cwd = tmpdir()) {
  const out: string[] = [];
  const err: string[] = [];
  const x: Io = { out: (s) => out.push(s), err: (s) => err.push(s), env, cwd };
  return { io: x, out, err };
}

const sv = (id: string, expr: string) => ({ id, type: 'setValues', values: [{ name: 'X', expr }] });
const failStep = (id: string) => ({ id, type: 'fail', message: 'boom' });

/** A project whose tests need no browser or org (Set Values / Fail only). */
async function project() {
  const root = await mkdtemp(join(tmpdir(), 'saral-cli-'));
  await writeFile(join(root, 'saral.project.yaml'), 'version: 1\nname: P\n');
  await mkdir(join(root, 'tests', 'a'), { recursive: true });
  await mkdir(join(root, 'plans'));
  const t = (id: string, steps: unknown[], tags: string[]) =>
    JSON.stringify({ id, name: id, tags, steps });
  await writeFile(
    join(root, 'tests', 'a', 'Ok.test.yaml'),
    t('t_ok', [sv('s_1', "'1'")], ['smoke']),
  );
  await writeFile(
    join(root, 'tests', 'a', 'Bad.test.yaml'),
    t('t_bad', [failStep('s_2')], ['slow']),
  );
  await writeFile(
    join(root, 'plans', 'reg.plan.yaml'),
    'name: reg\nworkers: 2\nfolders:\n  - name: A\n    tests: [tests/a]\ntagDefinitions:\n  smoke: { owner: QA }\n',
  );
  return root;
}

describe('@saral/cli', () => {
  it('exports its package name; help, version and bad flags', async () => {
    expect(PACKAGE_NAME).toBe('@saral/cli');
    const a = io();
    expect(await main(['--help'], a.io)).toBe(EXIT.passed);
    expect(a.out.join('')).toMatch(/saral run/);
    expect(await main(['--bogus'], io().io)).toBe(EXIT.usage);
    expect(await main([], io().io)).toBe(EXIT.usage);
  });

  it('run: exit 0 when tests pass, 1 when one fails; writes html / junit / json', async () => {
    const root = await project();
    const out = join(root, 'out');
    const ok = io();
    expect(
      await main(['run', 'tests/a/Ok.test.yaml', '--project', root, '--out', out], ok.io),
    ).toBe(EXIT.passed);
    expect(await readFile(join(out, 'junit.xml'), 'utf8')).toMatch(/<testsuite/);
    expect(JSON.parse(await readFile(join(out, 'report.json'), 'utf8')).status).toBe('passed');
    expect(await main(['run', 'tests/a', '--project', root, '--workers', '2'], io().io)).toBe(
      EXIT.failed,
    );
    expect(await main(['run', 'tests/a', '--project', root, '--tags', 'smoke'], io().io)).toBe(
      EXIT.passed,
    );
    expect(
      await main(['run', 'tests/a', '--project', root, '--tags', '!smoke,!slow'], io().io),
    ).toBe(EXIT.usage);
    expect(await main(['run', 'tests/none', '--project', root], io().io)).toBe(EXIT.usage);
    expect(await main(['run', 'tests/a', '--project', root, '--workers', '0'], io().io)).toBe(
      EXIT.usage,
    );
    expect(await main(['run', 'tests/a', '--project', root, '--browser', 'safari'], io().io)).toBe(
      EXIT.usage,
    );
  });

  it('run --plan with cycles; env vars below CLI flags', async () => {
    const root = await project();
    const a = io({ SARAL_TAGS: 'smoke' });
    expect(await main(['run', '--plan', 'reg', '--project', root, '--cycles', '1'], a.io)).toBe(
      EXIT.passed,
    );
    expect(a.out.join('\n')).toMatch(/2 worker/);
    const b = io({ SARAL_TAGS: 'smoke' });
    expect(
      await main(
        ['run', '--plan', 'reg', '--project', root, '--tags', 'slow', '--cycles', '1'],
        b.io,
      ),
    ).toBe(EXIT.failed);
    expect(b.out.join('\n')).toMatch(/cycle 2: rerunning 1 test/);
    expect(await main(['run', '--plan', 'nope', '--project', root], io().io)).toBe(EXIT.usage);
  });

  it('list and validate', async () => {
    const root = await project();
    const a = io();
    await main(['list', 'tests', '--plan', 'reg', '--project', root], a.io);
    expect(a.out).toEqual(['tests/a/Bad.test.yaml (A) #slow', 'tests/a/Ok.test.yaml (A) #smoke']);
    const p = io();
    await main(['list', 'plans', '--project', root], p.io);
    expect(p.out).toEqual(['reg']);
    expect(await main(['validate', '--project', root], io().io)).toBe(EXIT.passed);
    await writeFile(join(root, 'tests', 'a', 'Broken.test.yaml'), 'id: nope\n');
    const v = io();
    expect(await main(['lint', '--project', root], v.io)).toBe(EXIT.usage);
    expect(v.out.at(-1)).toMatch(/problem/);
    expect(await main(['list', '--project', join(root, 'nowhere')], io({}, tmpdir()).io)).toBe(
      EXIT.usage,
    );
  });
});

describe('secrets (CLI > env > keychain)', () => {
  it('layers --secret over SARAL_SECRET_* over the keychain', async () => {
    const kc = new MemorySecretStore();
    await kc.set('a', 'token', 'kc');
    await kc.set('b', 'token', 'kc');
    const s = await cliSecretStore(
      ['a:token=cli'],
      { SARAL_SECRET_A_TOKEN: 'env', SARAL_SECRET_B_TOKEN: 'env' },
      kc,
    );
    expect(await s.get('a', 'token')).toBe('cli');
    expect(await s.get('b', 'token')).toBe('env');
    expect(await (await cliSecretStore([], {}, kc)).get('b', 'token')).toBe('kc');
    expect(() => parseSecretFlag('nope')).toThrow(/ref:key=value/);
    expect(() => parseSecretFlag('x=secretvalue')).not.toThrow(/secretvalue/);
  });

  it('builds JWT and Client Credentials connections from SARAL_SF_*', async () => {
    const jwt = await connectionFromEnv('CI', {
      SARAL_SF_CLIENT_ID: 'cid',
      SARAL_SF_USERNAME: 'u@x.com',
      SARAL_SF_JWT_KEY: '-----BEGIN KEY-----\\nabc\\n-----END KEY-----',
    });
    expect(jwt.connection.auth).toBe('oauthJwt');
    if (jwt.connection.auth === 'oauthJwt')
      expect(await readFile(jwt.connection.certPath, 'utf8')).toContain('\nabc\n');
    const cc = await connectionFromEnv('CI', {
      SARAL_SF_AUTH: 'clientCredentials',
      SARAL_SF_CLIENT_ID: 'cid',
      SARAL_SF_CLIENT_SECRET: 's3',
      SARAL_SF_LOGIN_URL: 'https://x.my.salesforce.com',
    });
    expect(cc.connection.auth).toBe('oauthClientCredentials');
    expect(cc.secrets).toEqual([['ci-CI', 'clientSecret', 's3']]);
    await expect(connectionFromEnv('CI', {})).rejects.toThrow(/SARAL_SF_CLIENT_ID/);
  });
});

const report = (status: RunReport['status']): RunReport => ({
  runId: 'r',
  title: 'Plan reg',
  projectRoot: '/p',
  startedAt: new Date().toISOString(),
  durationMs: 12_000,
  environment: 'dev',
  browser: 'chromium',
  headless: true,
  status,
  totals: {
    tests: 2,
    passed: status === 'passed' ? 2 : 1,
    failed: status === 'passed' ? 0 : 1,
    notRun: 0,
  },
  tests: [],
  host: { os: 'x', node: 'v', saral: '0' },
  outDir: '/p/out',
  workers: 2,
});

describe('notifications', () => {
  it('posts the summary to the Slack webhook and sends email; failures never throw', async () => {
    const s = new MemorySecretStore();
    await s.set('slack', 'webhook_url', 'https://hooks.example/x');
    const posted: string[] = [];
    const mails: string[] = [];
    const notify = NotifySchema.parse({
      slack: { webhookRef: 'slack' },
      email: { to: ['qa@example.com'], host: 'smtp.example.com' },
    });
    const sent = await sendNotifications(report('failed'), notify, s, {
      fetch: (async (_u: string, init: { body: string }) => {
        posted.push(init.body);
        return { ok: true, status: 200 };
      }) as unknown as typeof fetch,
      sendMail: async (m) => {
        mails.push(m.subject);
      },
    });
    expect(sent).toEqual(['slack: sent', 'email: sent to 1']);
    expect(JSON.parse(posted[0] ?? '{}').text).toMatch(/FAILED · Plan reg/);
    expect(mails[0]).toMatch(/FAILED/);
    expect(await sendNotifications(report('passed'), { ...notify, when: 'failed' }, s)).toEqual([]);
    const bad = await sendNotifications(
      report('failed'),
      NotifySchema.parse({ slack: { webhookRef: 'none' } }),
      s,
    );
    expect(bad[0]).toMatch(/slack: failed/);
    expect(summaryText(report('passed'))).toMatch(/2 workers/);
  });
});

describe('flaky tests', () => {
  it('lists tests that passed on retry apart from failures', () => {
    const r = report('failed');
    // Only the fields summaryText reads.
    r.tests = [
      { name: 'Lead create', status: 'passed', attempts: 2 },
      { name: 'Lead edit', status: 'passed', attempts: 1 },
      { name: 'Lead delete', status: 'failed', attempts: 2, error: { message: 'boom' }, steps: [] },
    ] as unknown as RunReport['tests'];
    const text = summaryText(r);
    expect(text).toMatch(/1 passed \(1 flaky\)/);
    expect(text).toMatch(/Flaky \(passed on retry\):\n• Lead create \(2 attempts\)/);
    expect(text).not.toMatch(/Lead edit/);
    expect(text).toMatch(/Failed:\n• Lead delete/);
    expect(isFlaky({ status: 'failed', attempts: 2 })).toBe(false);
  });
});

describe('saral serve (Run trigger)', () => {
  it('needs the bearer token and starts a run', async () => {
    const root = await project();
    const server = triggerServer(root, io().io, 'x'.repeat(20));
    await new Promise<void>((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${url}/runs`, { method: 'POST' })).status).toBe(401);
      const auth = { authorization: `Bearer ${'x'.repeat(20)}` };
      const bad = await fetch(`${url}/runs`, {
        method: 'POST',
        headers: auth,
        body: '{"args":["validate"]}',
      });
      expect(bad.status).toBe(400);
      const res = await fetch(`${url}/runs`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ args: ['run', 'tests/a/Ok.test.yaml'] }),
      });
      expect(res.status).toBe(202);
      const { id } = (await res.json()) as { id: string };
      let st: { status: string; exitCode?: number } = { status: 'running' };
      for (let i = 0; i < 50 && st.status !== 'done'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        st = (await (await fetch(`${url}/runs/${id}`, { headers: auth })).json()) as typeof st;
      }
      expect(st).toMatchObject({ status: 'done', exitCode: 0 });
    } finally {
      server.close();
    }
  });
});

describe('failure reasons', () => {
  it('shows the failed step error when the test has none', async () => {
    const { failReason } = await import('./notify');
    const step = (status: string, message?: string, children: unknown[] = []) => ({
      id: 's',
      type: 'x',
      label: 'l',
      status,
      startedAt: '',
      durationMs: 0,
      attempts: 1,
      children,
      ...(message ? { error: { name: 'E', message } } : {}),
    });
    const t = {
      status: 'failed',
      steps: [
        step('failed', 'A child step failed', [
          step('failed', 'Token request failed (invalid_client_id)'),
        ]),
      ],
    };
    expect(failReason(t as never)).toBe('Token request failed (invalid_client_id)');
  });
});
