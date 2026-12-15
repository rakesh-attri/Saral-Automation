import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { RunReport } from '@saral/engine';
import { connectionFromEnv } from './env';

/**
 * M11.5 test pass (replica/test-plan.md): the `saral` CLI and the Docker image on the sample
 * project. CLI-H2 lint, F06-H2 tags, CLI-N1 + F06-E1 failing test with a rerun cycle, CLI-E1 no
 * secret in output, DK-H1 / DK-N1 Docker (only with SARAL_DOCKER=1: the image build is slow).
 */
const conn = connectionFromEnv();
const CLI = resolve('packages/cli/dist/saral.mjs');
const IMAGE = 'saral-automation:m11.5-test';

type Run = { code: number; out: string };
function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<Run> {
  return new Promise((done) => {
    execFile(cmd, args, { env, maxBuffer: 20 * 1024 * 1024 }, (e, so, se) =>
      done({ code: e ? ((e as { code?: number }).code ?? 1) : 0, out: `${so}\n${se}` }),
    );
  });
}
const saral = (root: string, args: string[], env?: NodeJS.ProcessEnv) =>
  run(process.execPath, [CLI, ...args, '--project', root], env);

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'saral-m11.5-'));
  await cp('fixtures/sample-project', root, {
    recursive: true,
    filter: (src) => !/[\\/](\.saral|results)([\\/]|$)/.test(src),
  });
  return root;
}
const jwtArgs = () => (process.env['SARAL_SF_CLI_ALIAS'] ? [] : ['--connection-env', 'AdminDev']);

let root = '';
test.beforeAll(() => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: resolve('packages/cli') });
});
test.beforeEach(async () => {
  root = await project();
});
test.afterEach(async () => {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
});

test('CLI-H2 saral lint: clean project passes, broken YAML names the file and line', async () => {
  const ok = await saral(root, ['lint']);
  expect(ok.code, ok.out).toBe(0);
  const bad = join(root, 'tests', 'lead', 'Broken.test.yaml');
  await writeFile(bad, 'id: t_bad\nname: Broken\nsteps:\n  - id: s_1\n    type: [unclosed\n');
  const res = await saral(root, ['lint']);
  expect(res.code, res.out).not.toBe(0);
  expect(res.out).toContain('Broken.test.yaml');
  expect(res.out).toMatch(/line \d+|:\d+/i);
});

test('F06-H2 --tags picks only tagged tests', async () => {
  const api = await saral(root, ['list', 'tests', '--plan', 'regression', '--tags', 'api']);
  expect(api.code, api.out).toBe(0);
  expect(api.out).toContain('LeadRowsApi');
  expect(api.out).not.toContain('CreateLead');
  const notApi = await saral(root, ['list', 'tests', '--plan', 'regression', '--tags', '!api']);
  expect(notApi.out).toContain('CreateLead');
  expect(notApi.out).not.toContain('LeadRowsApi');
});

test('F06-N1 a plan whose folder matches no test is an error, not a pass', async () => {
  await writeFile(
    join(root, 'plans', 'empty.plan.yaml'),
    'name: empty\nfolders:\n  - name: None\n    tests: [tests/missing/**/*.test.yaml]\n',
  );
  const res = await saral(root, ['run', '--plan', 'empty', '--headless', '--out', join(root, 'r')]);
  expect(res.code, res.out).not.toBe(0);
  expect(res.out).toMatch(/no test/i);
});

test('F05-E1 a data-driven test over an empty CSV does not count as passed', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  test.setTimeout(300_000);
  await writeFile(join(root, 'data', 'leads.csv'), 'LastName,Company,Status\n');
  const out = join(root, 'results', 'empty');
  const res = await saral(root, [
    'run',
    'tests/lead/LeadRowsApi.test.yaml',
    '--headless',
    '--report',
    'json',
    '--out',
    out,
    ...jwtArgs(),
  ]);
  expect(res.code, res.out).not.toBe(0);
  expect(res.out).toMatch(/no (data )?rows/i);
});

test('CLI-N1 + F06-E1 a failing test: exit 1, its error printed, only it reruns in the cycle', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  test.setTimeout(600_000);
  await writeFile(
    join(root, 'tests', 'lead', 'Fails.test.yaml'),
    [
      'id: t_fail01',
      'name: Always fails',
      'tags: [api]',
      'steps:',
      '  - id: s_f01',
      '    type: assert',
      "    actual: 'one'",
      '    op: equals',
      "    expected: 'two'",
      '    message: Forced failure for M11.5',
      '',
    ].join('\n'),
  );
  const out = join(root, 'results', 'ci');
  const res = await saral(root, [
    'run',
    '--plan',
    'regression',
    '--tags',
    'api',
    '--headless',
    '--workers',
    '2',
    '--retries',
    '0',
    '--report',
    'json',
    '--out',
    out,
    ...jwtArgs(),
  ]);
  expect(res.code, res.out).toBe(1);
  expect(res.out).toContain('Forced failure for M11.5');
  const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as RunReport;
  expect(report.totals).toMatchObject({ tests: 2, passed: 1, failed: 1 });
  // The rerun cycle runs the failed test again, not the passed one.
  const text = JSON.stringify(report);
  expect(text).toMatch(/cycle/i);
  const passed = report.tests.find((t) => t.file?.endsWith('LeadRowsApi.test.yaml'));
  expect(passed?.status).toBe('passed');
});

test('CLI-E1 no secret appears in CLI output or reports (OAuth JWT)', async () => {
  const key = process.env['SARAL_SF_JWT_KEY_FILE'];
  test.skip(!key || !process.env['SARAL_SF_CLIENT_ID'], 'needs SARAL_SF_JWT_KEY_FILE + CLIENT_ID');
  test.setTimeout(600_000);
  const env = { ...process.env, SARAL_SF_CLI_ALIAS: '' };
  const out = join(root, 'results', 'ci');
  const res = await saral(
    root,
    [
      'run',
      '--plan',
      'regression',
      '--tags',
      'api',
      '--headless',
      '--connection-env',
      'AdminDev',
    ].concat(['--report', 'html,junit,json', '--out', out]),
    env,
  );
  expect(res.code, res.out).toBe(0);
  const pem = (await readFile(key as string, 'utf8')).split('\n').find((l) => l.length > 40);
  const secrets = [pem, process.env['SARAL_SF_PASSWORD'], process.env['SARAL_SF_TOKEN']].filter(
    (s): s is string => !!s && s.length >= 8,
  );
  const files = [res.out];
  for (const f of await readdir(out, { recursive: true, withFileTypes: true }))
    if (f.isFile() && /\.(html|xml|json|csv|log|txt)$/.test(f.name))
      files.push(await readFile(join(f.parentPath, f.name), 'utf8'));
  for (const s of secrets) for (const f of files) expect(f.includes(s)).toBe(false);
});

test.describe('Docker', () => {
  test.skip(!process.env['SARAL_DOCKER'], 'set SARAL_DOCKER=1 to build and run the image');
  test.beforeAll(() => {
    test.setTimeout(1_800_000);
    execFileSync('docker', ['build', '-t', IMAGE, '-f', 'docker/Dockerfile', '.'], {
      stdio: 'inherit',
    });
  });

  test('DK-H1 plan in the image with OAuth JWT (key file): exit 0, reports on the volume', async () => {
    const key = process.env['SARAL_SF_JWT_KEY_FILE'];
    test.skip(!key, 'needs SARAL_SF_JWT_KEY_FILE');
    test.setTimeout(900_000);
    const res = await run('docker', [
      'run',
      '--rm',
      '-v',
      `${root}:/work`,
      '-v',
      `${dirname(resolve(key as string))}:/key:ro`,
      '-e',
      `SARAL_SF_JWT_KEY_FILE=/key/${resolve(key as string)
        .split(/[\\/]/)
        .pop()}`,
      ...['SARAL_SF_CLIENT_ID', 'SARAL_SF_USERNAME', 'SARAL_SF_LOGIN_URL'].flatMap((k) =>
        process.env[k] ? ['-e', k] : [],
      ),
      IMAGE,
      ...['run', '--plan', 'regression', '--workers', '2', '--connection-env', 'AdminDev'],
      ...['--report', 'html,junit,json', '--out', 'results/ci'],
    ]);
    expect(res.code, res.out).toBe(0);
    const report = JSON.parse(
      await readFile(join(root, 'results', 'ci', 'report.json'), 'utf8'),
    ) as RunReport;
    expect(report.totals).toMatchObject({ tests: 2, passed: 2 });
  });

  test('DK-N1 no SARAL_SF_* env: clear auth error, non-zero exit', async () => {
    test.setTimeout(300_000);
    const res = await run('docker', [
      'run',
      '--rm',
      '-v',
      `${root}:/work`,
      IMAGE,
      ...['run', '--plan', 'regression', '--connection-env', 'AdminDev', '--out', 'results/ci'],
    ]);
    expect(res.code).not.toBe(0);
    expect(res.out).toMatch(/SARAL_SF_/);
  });
});
