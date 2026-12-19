import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunReport, TestResult } from '@saral/engine';
import {
  PACKAGE_NAME,
  compareRuns,
  consolidate,
  failedTests,
  listRuns,
  renderHtml,
  summarize,
  toCsv,
  toJUnit,
  writeReports,
} from './index';

const root = join(tmpdir(), 'proj');
const step = (id: string, status: 'passed' | 'failed' | 'skipped', extra = {}) => ({
  id,
  type: 'ui.action',
  label: `Step ${id}`,
  status,
  startedAt: '2026-12-12T10:00:00.000Z',
  durationMs: 1200,
  attempts: 1,
  screenshots: [] as string[],
  logs: [],
  children: [],
  ...extra,
});

function test(
  name: string,
  status: 'passed' | 'failed',
  extra: Partial<TestResult> = {},
): TestResult {
  return {
    testId: `t_${name}`,
    name,
    file: join(root, 'tests', 'lead', `${name}.test.yaml`),
    environment: 'dev',
    status,
    startedAt: '2026-12-12T10:00:00.000Z',
    durationMs: 5000,
    steps: [
      step('s_1', 'passed', { screenshots: [join(root, 'results', 'runs', 'r1', 'shot.png')] }),
      step(
        's_2',
        status === 'failed' ? 'failed' : 'passed',
        status === 'failed'
          ? { error: { name: 'AssertionFailedError', message: 'Status <New> != Open & "x"' } }
          : {},
      ),
    ],
    variables: {},
    outDir: root,
    browser: 'chromium',
    recordIds: ['00Q000000000001AAA'],
    ...extra,
  };
}

function report(id: string, tests: TestResult[], at = '2026-12-12T10:00:00.000Z'): RunReport {
  const passed = tests.filter((t) => t.status === 'passed').length;
  return {
    runId: id,
    title: 'tests/lead',
    projectRoot: root,
    startedAt: at,
    durationMs: 10_000,
    environment: 'dev',
    browser: 'chromium',
    headless: true,
    status: passed === tests.length ? 'passed' : 'failed',
    totals: { tests: tests.length, passed, failed: tests.length - passed, notRun: 0 },
    tests,
    host: { os: 'win32', node: 'v22', saral: '0.0.0' },
    recorderRefusals: { 'tests/lead/CreateLead.test.yaml': 2 },
    outDir: join(root, 'results', 'runs', id),
  };
}

const dataDriven = test('Leads', 'failed', {
  rows: [
    {
      index: 1,
      values: { Company: 'Acme' },
      status: 'passed',
      durationMs: 2000,
      variables: {},
      recordIds: ['00Q1'],
    },
    {
      index: 2,
      values: { Company: 'Beta' },
      status: 'failed',
      durationMs: 2500,
      variables: {},
      error: { name: 'E', message: 'row two broke' },
    },
  ],
});

describe('@saral/reporter', () => {
  it('exports its package name', () => {
    expect(PACKAGE_NAME).toBe('@saral/reporter');
  });

  it('HTML: summary, run info, per-test and per-step results, errors, rows, screenshots, refusals', () => {
    const html = renderHtml(report('r1', [test('CreateLead', 'passed'), dataDriven]));
    expect(html).toContain('aria-label="Summary"');
    expect(html).toContain('<th>Browser</th><td>chromium (headless)</td>');
    expect(html).toContain('<th>Environment</th><td>dev</td>');
    expect(html).toContain('Status &lt;New&gt; != Open &amp; &quot;x&quot;');
    expect(html).toContain('aria-label="Data rows of Leads"');
    expect(html).toMatch(/data-row="2">.*row two broke/);
    expect(html).toContain('src="shot.png"');
    expect(html).toContain('Saral Recorder refusals while recording: <b>2</b>');
    expect(html).toContain('<code>00Q000000000001AAA</code>');
    expect(html).not.toContain('<script');
  });

  it('HTML evidence: failure screenshot first, embedded video, trace with viewer hint (M12a-6)', () => {
    const out = join(root, 'results', 'runs', 'r1');
    const failed = test('Broken', 'failed', {
      failure: {
        kind: 'step',
        text: 'Step "Save" failed: Company is required',
        message: 'Company is required',
        screenshot: join(out, 'screenshots', 'fail.png'),
      },
      videos: [join(out, '01-x', 'videos', 'v.webm')],
      traces: [join(out, '01-x', 'trace-AdminDev.zip')],
      evidence: {
        screenshots: { value: 'onFailure', source: 'test' },
        screenshotArea: { value: 'viewport', source: 'default' },
        video: { value: 'onFailure', source: 'test' },
        trace: { value: 'onFailure', source: 'default' },
      },
    });
    const html = renderHtml(report('r1', [failed, test('Fine', 'passed')]));
    const section = html.slice(html.indexOf('data-test="t_Broken"'));
    // At the top of the failed test: before its steps.
    expect(section.indexOf('Failure screenshot of Broken')).toBeGreaterThan(0);
    expect(section.indexOf('Failure screenshot of Broken')).toBeLessThan(
      section.indexOf('<ul class="steps">'),
    );
    expect(html).toContain('<img alt="Failure screenshot of Broken" src="screenshots/fail.png">');
    expect(html).toContain(
      '<video controls preload="metadata" aria-label="Video of Broken" src="01-x/videos/v.webm">',
    );
    expect(html).toContain('npx playwright show-trace 01-x/trace-AdminDev.zip');
    expect(html).toContain('video onFailure (test)');
    // A passed test has no failure screenshot block.
    expect(html.slice(html.indexOf('data-test="t_Fine"'))).not.toContain('Failure screenshot');
  });

  it('JUnit: a testcase per test or data row, failures with messages', () => {
    const x = toJUnit(report('r1', [test('CreateLead', 'passed'), dataDriven]));
    expect(x).toContain('tests="3" failures="1"');
    expect(x).toContain('name="Leads [row 2]"');
    expect(x).toContain('<failure message="row two broke"');
    expect(x).toContain('classname="tests.lead.CreateLead"');
  });

  it('CSV: one line per test or row, quoted cells', () => {
    const csv = toCsv(report('r1', [test('CreateLead', 'failed'), dataDriven]));
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('test,file,row,status,duration_s,environment,browser,record_ids,error');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('"Status <New> != Open & ""x"""');
    expect(lines[3]).toContain('Leads,tests/lead/Leads.test.yaml,2,failed');
  });

  it('compare and consolidate: newest result per test wins; Rerun failed lists the failures', () => {
    const a = report('r1', [test('A', 'passed'), test('B', 'failed'), test('C', 'passed')]);
    const b = report(
      'r2',
      [test('B', 'passed'), test('C', 'failed'), test('D', 'passed')],
      '2026-12-12T11:00:00.000Z',
    );
    expect(compareRuns(a, b).map((r) => [r.name, r.change])).toEqual([
      ['A', 'removed'],
      ['B', 'fixed'],
      ['C', 'broke'],
      ['D', 'added'],
    ]);
    expect(failedTests(a)).toEqual(['tests/lead/B.test.yaml']);
    const m = consolidate([b, a], join(root, 'merged'));
    expect(m.mergedFrom).toEqual(['r1', 'r2']);
    expect(m.tests.map((t) => [t.name, t.status])).toEqual([
      ['A', 'passed'],
      ['B', 'passed'],
      ['C', 'failed'],
      ['D', 'passed'],
    ]);
    expect(m.totals).toEqual({ tests: 4, passed: 3, failed: 1, notRun: 0 });
    expect(() => consolidate([], root)).toThrow(/at least one/);
  });

  it('writes the reports and lists the history newest first', async () => {
    const proj = await mkdtemp(join(tmpdir(), 'saral-rep-'));
    const r1 = {
      ...report('r1', [test('A', 'passed')]),
      projectRoot: proj,
      outDir: join(proj, 'results', 'runs', 'r1'),
    };
    const r2 = {
      ...report('r2', [test('A', 'failed')], '2026-12-12T12:00:00.000Z'),
      projectRoot: proj,
      outDir: join(proj, 'results', 'runs', 'r2'),
    };
    const files = await writeReports(r1);
    await writeReports(r2, ['json']);
    await mkdir(join(proj, 'results', 'runs', 'junk'), { recursive: true });
    await writeFile(join(proj, 'results', 'runs', 'junk', 'x.txt'), '');
    expect(Object.keys(files).sort()).toEqual(['csv', 'html', 'json', 'junit']);
    expect(await readFile(files.junit ?? '', 'utf8')).toContain('<testsuites');
    const runs = await listRuns(proj);
    expect(runs.map((r) => [r.runId, r.status])).toEqual([
      ['r2', 'failed'],
      ['r1', 'passed'],
    ]);
    expect(await listRuns(join(proj, 'nothing'))).toEqual([]);
  });
});

describe('plan report groups (M11)', () => {
  it('groups by tag, owner, area and folder, lists SLA breaches and cycles', () => {
    const r: RunReport = {
      ...report('p1', [
        test('A', 'passed', {
          tags: ['smoke'],
          folder: 'Leads',
          sla: { maxMs: 1000, breached: true, slow: true },
        }),
        test('B', 'failed', {
          tags: ['smoke', 'slow'],
          folder: 'Leads',
          cycleHistory: ['failed', 'failed'],
        }),
        test('Login', 'passed', { phase: 'setup', folder: 'Leads' }),
      ]),
      plan: 'regression',
      workers: 2,
      tagDefinitions: { smoke: { owner: 'QA', area: 'Sales' } },
      cycles: [
        {
          cycle: 1,
          runId: 'a',
          outDir: 'x',
          tests: ['A', 'B'],
          totals: { tests: 2, passed: 1, failed: 1, notRun: 0 },
        },
        {
          cycle: 2,
          runId: 'b',
          outDir: 'y',
          tests: ['B'],
          totals: { tests: 1, passed: 0, failed: 1, notRun: 0 },
        },
      ],
    };
    const g = summarize(r);
    expect(g.find((x) => x.by === 'tag' && x.key === 'smoke')).toMatchObject({
      tests: 2,
      passed: 1,
      failed: 1,
      slaBreaches: 1,
    });
    expect(g.find((x) => x.by === 'owner')).toMatchObject({ key: 'QA', tests: 2 });
    expect(g.find((x) => x.by === 'folder')?.tests).toBe(2);
    const html = renderHtml(r);
    expect(html).toContain('SLA breach');
    expect(html).toContain('Test cycles');
    expect(html).toContain('2 workers');
    expect(html).toContain('cycles: failed → failed');
  });
});
