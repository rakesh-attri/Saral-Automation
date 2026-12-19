import { cp, mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { RunControl, flattenResults, runTests, type RunReport } from '@saral/engine';
import { MemorySecretStore } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { builtinRegistry } from '@saral/steps';
import { renderHtml, toJUnit } from '@saral/reporter';
import { connectionFromEnv } from './env';

/**
 * M9 engine: runTests against the Dev org. Session reuse (the second run opens the org with the
 * saved session instead of logging in), trace + element screenshot kept for a failed test,
 * TestOutcome() / LastError() in a Finally, and Stop ending a run.
 */
const conn = connectionFromEnv();

const logsOf = (r: RunReport) =>
  r.tests.flatMap((t) => flattenResults(t.steps).flatMap((s) => s.logs));
const ms = (logs: string[], re: RegExp) => {
  for (const l of logs) {
    const m = re.exec(l);
    if (m) return Number(m[1]);
  }
  return null;
};

test('M9 runner: session reuse, trace and element screenshot on failure, outcome functions, Stop', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(600_000);
  const root = await mkdtemp(join(tmpdir(), 'saral-m9-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', { ...conn, name: 'AdminDev' });
  await saveFile(root, 'tests/m9/Probe.test.yaml', 'test', {
    id: 't_m9probe',
    name: 'Probe',
    steps: [
      {
        id: 's_n',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'new', object: 'Lead' },
        // The first step opens the browser (login on run 1): more than the default 30 s.
        waits: { timeoutMs: 120_000 },
      },
      {
        id: 's_pc',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
        steps: [
          {
            id: 's_read',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'Company', section: null },
            interaction: 'read',
            options: { screenshot: 'always', screenshotArea: 'element' },
          },
        ],
      },
      { id: 's_fail', type: 'fail', message: 'planned failure', options: { continueOnFail: true } },
      {
        id: 's_fin',
        type: 'finally',
        steps: [
          {
            id: 's_out',
            type: 'setValues',
            values: [
              { name: 'Outcome', expr: '{TestOutcome()}' },
              { name: 'Last', expr: '{LastError()}' },
            ],
          },
        ],
      },
    ],
  });
  const secrets = new MemorySecretStore();
  const run = (control?: RunControl) =>
    runTests({
      projectRoot: root,
      tests: ['tests/m9/Probe.test.yaml'],
      title: 'probe',
      environment: 'dev',
      registry: builtinRegistry(),
      secrets,
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      evidence: { trace: 'onFailure' },
      ...(control ? { control } : {}),
    });

  // Run 1: logs in through frontdoor, saves the session; the planned failure keeps a trace.
  const first = await run();
  const t1 = first.tests[0];
  expect(t1?.status).toBe('failed');
  expect(t1?.variables).toMatchObject({
    Outcome: 'failed',
    Last: expect.stringContaining('planned failure'),
  });
  const read = flattenResults(t1?.steps ?? []).find((s) => s.id === 's_read');
  expect(read?.status).toBe('passed');
  expect(read?.screenshots).toHaveLength(1);
  expect((await stat(read?.screenshots[0] ?? '')).size).toBeGreaterThan(0);
  expect(t1?.traces?.length).toBe(1);
  expect((await stat(t1?.traces?.[0] ?? '')).size).toBeGreaterThan(1000);
  const loginMs = ms(logsOf(first), /logged in to AdminDev \((\d+) ms\)/);
  expect(loginMs, logsOf(first).join('\n')).not.toBeNull();

  // Run 2: the saved session opens the org without a new login.
  const second = await run();
  const reuseMs = ms(logsOf(second), /reused the saved session for AdminDev \((\d+) ms\)/);
  expect(reuseMs, logsOf(second).join('\n')).not.toBeNull();
  console.log(`[session reuse] login ${loginMs} ms → reuse ${reuseMs} ms`);
  expect(reuseMs ?? Infinity).toBeLessThan(loginMs ?? 0);
  expect(second.tests[0]?.variables['Outcome']).toBe('failed');

  // Reports render the run.
  expect(renderHtml(second)).toContain('planned failure');
  expect(toJUnit(second)).toContain('failures="1"');

  // Stop: pause at the read step, stop; the rest is not run and the browser closes.
  const control = new RunControl({ breakpoints: ['s_read'] });
  const paused = new Promise<void>((resolve) => {
    control.onPause = (i) => i && resolve();
  });
  const stopped = run(control);
  await paused;
  await control.stop();
  const r3 = await stopped;
  expect(r3.status).toBe('stopped');
  const skipped = flattenResults(r3.tests[0]?.steps ?? []).find((s) => s.id === 's_read');
  expect(skipped?.note).toBe('Not run: the run was stopped');
});
