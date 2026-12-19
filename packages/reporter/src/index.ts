import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { RunReport, StepResult, TestResult } from '@saral/engine';
import { TOKENS_CSS } from './tokens.generated';

export const PACKAGE_NAME = '@saral/reporter';

export type ReportFormat = 'html' | 'junit' | 'json' | 'csv';
export const ALL_FORMATS: readonly ReportFormat[] = ['html', 'junit', 'json', 'csv'];
export const REPORT_FILES: Record<ReportFormat, string> = {
  html: 'report.html',
  junit: 'junit.xml',
  json: 'report.json',
  csv: 'results.csv',
};

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Status of a test as reports show it. */
export function testStatus(t: TestResult): 'passed' | 'failed' | 'not run' | 'stopped' {
  if (t.stopped) return t.steps.length === 0 && !t.rows?.length ? 'not run' : 'stopped';
  return t.status;
}

function countSteps(steps: StepResult[]): { passed: number; failed: number; skipped: number } {
  const c = { passed: 0, failed: 0, skipped: 0 };
  const walk = (list: StepResult[]) => {
    for (const s of list) {
      c[s.status]++;
      walk(s.children);
    }
  };
  walk(steps);
  return c;
}

// ---- HTML ------------------------------------------------------------------------------------

// Saffron ledger design tokens (scripts/gen-tokens.mjs); the report follows the OS theme.
const CSS = `${TOKENS_CSS}
body{font:var(--saral-text-base)/1.45 var(--saral-font-sans);margin:0;color:var(--saral-text);background:var(--saral-bg)}
header{background:var(--saral-surface);color:var(--saral-text);padding:16px 24px;border-bottom:2px solid var(--saral-ink);display:flex;gap:12px;align-items:center}
header h1{margin:0 0 2px;font-size:20px;color:var(--saral-ink)}
main{padding:16px 24px;max-width:1200px}
.cards{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}.card{background:var(--saral-surface);border:1px solid var(--saral-border);border-radius:var(--saral-radius-lg);padding:10px 14px;min-width:110px;box-shadow:inset 3px 0 0 var(--saral-accent)}
.card b{display:block;font-size:22px}
table{border-collapse:collapse;background:var(--saral-surface);width:100%;margin:8px 0}th,td{border:1px solid var(--saral-border);padding:4px 8px;text-align:left;vertical-align:top}
th{background:var(--saral-surface-sunken);color:var(--saral-ink)}
a{color:var(--saral-link)}
.passed{color:var(--saral-success)}.failed,.stopped{color:var(--saral-danger)}.skipped,.notrun{color:var(--saral-text-muted)}.flaky{color:var(--saral-warning)}
details{background:var(--saral-surface);border:1px solid var(--saral-border);border-radius:var(--saral-radius-lg);margin:8px 0;padding:6px 10px}
summary{cursor:pointer;font-weight:600}
ul.steps{list-style:none;padding-left:18px;margin:4px 0}ul.steps li{margin:2px 0}
.err{background:var(--saral-danger-soft);border-left:3px solid var(--saral-danger);padding:4px 8px;white-space:pre-wrap;font-family:var(--saral-font-mono);font-size:12px}
.shots img{max-width:320px;border:1px solid var(--saral-border);margin:4px 4px 0 0}
.muted{color:var(--saral-text-muted)}code{font-family:var(--saral-font-mono)}
.healed{background:var(--saral-warning-soft);border-radius:4px;padding:0 6px;font-size:12px}
.evidence{margin:6px 0}.evidence video{display:block;width:100%;max-width:640px;border:1px solid var(--saral-border);border-radius:6px;margin:4px 0}
.failure-shot img{max-width:640px;border:2px solid var(--saral-danger);border-radius:4px;display:block;margin:4px 0}
.hint{font-size:12px}
`;

/** Logo mark, inline so the report stays one file. */
const LOGO = `<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#2e3470"/><path d="M7 24.5h12.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H19" fill="none" stroke="#e08a1e" stroke-width="3" stroke-linecap="round"/><path d="M21 6.5l5 4-5 4z" fill="#e08a1e"/></svg>`;

function stepHtml(s: StepResult, base: string): string {
  const shots = s.screenshots.length
    ? `<div class="shots">${s.screenshots
        .map((p) => {
          const rel = relPath(base, p);
          return `<a href="${esc(rel)}"><img alt="Screenshot of ${esc(s.label)}" src="${esc(rel)}"></a>`;
        })
        .join('')}</div>`
    : '';
  const err = s.error ? `<div class="err">${esc(s.error.name)}: ${esc(s.error.message)}</div>` : '';
  const note = s.note ? ` <span class="muted">${esc(s.note)}</span>` : '';
  // Locator healed (M12a-5): a Fallback locator found the element; Update locator in Studio.
  const healed =
    s.locator?.healed && s.locator.matchedIndex !== undefined
      ? ` <span class="healed">Locator healed: fallback ${s.locator.matchedIndex}${
          s.locator.matched ? ` (${esc(s.locator.matched)})` : ''
        }</span>`
      : '';
  const kids = s.children.length
    ? `<ul class="steps">${s.children.map((c) => stepHtml(c, base)).join('')}</ul>`
    : '';
  return `<li data-step="${esc(s.id)}"><span class="${s.status}">${statusMark(s.status)}</span> ${esc(
    s.label,
  )} <span class="muted">${secs(s.durationMs)}${s.attempts > 1 ? ` · ${s.attempts} attempts` : ''}</span>${note}${healed}${err}${shots}${kids}</li>`;
}

const statusMark = (s: string) =>
  s === 'passed' ? '✔ passed' : s === 'failed' ? '✖ failed' : '○ skipped';

function relPath(base: string, p: string): string {
  const r = relative(base, p).replace(/\\/g, '/');
  return r.startsWith('..') && /^[a-zA-Z]:/.test(p) ? `file:///${p.replace(/\\/g, '/')}` : r;
}

function testHtml(t: TestResult, base: string, refusals: number): string {
  const st = testStatus(t);
  const c = countSteps(t.steps);
  const rows = t.rows?.length
    ? `<table aria-label="Data rows of ${esc(t.name)}"><thead><tr><th>Row</th><th>Values</th><th>Status</th><th>Time</th><th>Record ids</th><th>Error</th></tr></thead><tbody>${t.rows
        .map(
          (r) =>
            `<tr data-row="${r.index}"><td>${r.index}</td><td>${esc(
              Object.entries(r.values)
                .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
                .join(', '),
            )}</td><td class="${r.status}">${r.status}</td><td>${secs(r.durationMs)}</td><td>${esc(
              (r.recordIds ?? []).join(', '),
            )}</td><td>${r.error ? esc(r.error.message) : ''}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';
  const ids = t.recordIds?.length
    ? `<p>Record ids: ${t.recordIds.map((i) => `<code>${esc(i)}</code>`).join(', ')}</p>`
    : '';
  // Evidence (M12a-6): the failure screenshot first, then videos and traces.
  const shot = st === 'failed' ? t.failure?.screenshot : undefined;
  const failureShot = shot
    ? `<figure class="failure-shot" aria-label="Failure screenshot of ${esc(t.name)}"><a href="${esc(
        relPath(base, shot),
      )}"><img alt="Failure screenshot of ${esc(t.name)}" src="${esc(relPath(base, shot))}"></a>${
        t.failure?.text ? `<figcaption class="muted">${esc(t.failure.text)}</figcaption>` : ''
      }</figure>`
    : '';
  const videos = (t.videos ?? [])
    .map(
      (p) =>
        `<video controls preload="metadata" aria-label="Video of ${esc(t.name)}" src="${esc(
          relPath(base, p),
        )}"></video>`,
    )
    .join('');
  const traces = (t.traces ?? [])
    .map((p) => {
      const rel = relPath(base, p);
      return `<p><a href="${esc(rel)}" download>Playwright trace</a> <span class="muted hint">Open in trace viewer: <code>npx playwright show-trace ${esc(
        rel,
      )}</code>, or drop the file on trace.playwright.dev</span></p>`;
    })
    .join('');
  const ev = t.evidence;
  const evLine = ev
    ? `<p class="muted hint">Evidence: screenshots ${esc(ev.screenshots.value)} (${esc(
        ev.screenshots.source,
      )}) · video ${esc(ev.video.value)} (${esc(ev.video.source)}) · trace ${esc(
        ev.trace.value,
      )} (${esc(ev.trace.source)})</p>`
    : '';
  const evidence =
    videos || traces || evLine
      ? `<div class="evidence" aria-label="Evidence of ${esc(t.name)}">${videos}${traces}${evLine}</div>`
      : '';
  return `<details class="test" ${st !== 'passed' || t.rows?.length ? 'open' : ''} data-test="${esc(t.testId)}">
<summary><span class="${st.replace(' ', '')}">${esc(st)}</span> · ${esc(t.name)} <span class="muted">${esc(
    t.file ? relPath(base, t.file) : '',
  )} · ${secs(t.durationMs)} · steps ${c.passed} passed, ${c.failed} failed, ${c.skipped} skipped</span></summary>
${failureShot}
${t.error ? `<div class="err">${esc(t.error.name)}: ${esc(t.error.message)}</div>` : ''}
${refusals ? `<p>Saral Recorder refusals while recording: <b>${refusals}</b></p>` : ''}
${ids}${rows}${evidence}
<ul class="steps">${t.steps.map((s) => stepHtml(s, base)).join('')}</ul>
</details>`;
}

/** Self-contained HTML report; screenshot paths are relative to `base` (the report folder). */
export function renderHtml(report: RunReport, base = report.outDir): string {
  const t = report.totals;
  const flaky = report.tests.filter((x) => x.status === 'passed' && (x.attempts ?? 1) > 1).length;
  const refusals = report.recorderRefusals ?? {};
  const totalRefusals = Object.values(refusals).reduce((a, b) => a + b, 0);
  const relFile = (f: string | null) =>
    f ? relative(report.projectRoot, f).replace(/\\/g, '/') : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SaralAutomation report · ${esc(
    report.title,
  )}</title><style>${CSS}</style></head><body>
<header>${LOGO}<div><h1>SaralAutomation run report</h1><div>${esc(report.title)} · ${esc(
    new Date(report.startedAt).toLocaleString('en-GB'),
  )}</div></div></header>
<main>
<section aria-label="Summary"><div class="cards">
<div class="card">Status<b class="${report.status}">${esc(report.status)}</b></div>
<div class="card">Tests<b>${t.tests}</b></div>
<div class="card">Passed<b class="passed">${t.passed}</b></div>
${flaky ? `<div class="card">Flaky<b class="flaky">${flaky}</b><span class="muted">passed on retry</span></div>` : ''}
<div class="card">Failed<b class="failed">${t.failed}</b></div>
<div class="card">Not run<b class="notrun">${t.notRun}</b></div>
<div class="card">Duration<b>${secs(report.durationMs)}</b></div>
<div class="card">Recorder refusals<b>${totalRefusals}</b></div>
</div>
<table aria-label="Run information"><tbody>
<tr><th>Environment</th><td>${esc(report.environment ?? '(none)')}</td></tr>
<tr><th>Browser</th><td>${esc(report.browser)}${report.headless ? ' (headless)' : ''}${
    report.workers && report.workers > 1 ? ` · ${report.workers} workers` : ''
  }</td></tr>${report.plan ? `<tr><th>Test plan</th><td>${esc(report.plan)}</td></tr>` : ''}
<tr><th>Machine</th><td>${esc(report.host.os)} · Node ${esc(report.host.node)}</td></tr>
<tr><th>Run id</th><td><code>${esc(report.runId)}</code>${
    report.mergedFrom?.length ? ` · consolidated from ${report.mergedFrom.map(esc).join(', ')}` : ''
  }</td></tr>
</tbody></table>
<table aria-label="Tests"><thead><tr><th>Test</th><th>Status</th><th>Time</th><th>Rows</th><th>Recorder refusals</th></tr></thead><tbody>
${report.tests
  .map((x) => {
    const st = testStatus(x);
    const rf = refusals[relFile(x.file)] ?? 0;
    const rows = x.rows
      ? `${x.rows.filter((r) => r.status === 'passed').length}/${x.rows.length}`
      : '';
    const extra = [
      x.phase && x.phase !== 'test' ? x.phase : '',
      x.instance ?? '',
      x.attempts && x.attempts > 1 ? `${x.attempts} attempts` : '',
      x.cycleHistory ? `cycles: ${x.cycleHistory.join(' → ')}` : '',
    ]
      .filter(Boolean)
      .map((e) => ` <span class="muted">· ${esc(e)}</span>`)
      .join('');
    return `<tr><td>${esc(x.name)} <span class="muted">${esc(relFile(x.file))}</span>${extra}</td><td class="${st.replace(' ', '')}">${st}</td><td>${secs(x.durationMs)}</td><td>${rows}</td><td>${rf}</td></tr>`;
  })
  .join('')}
</tbody></table></section>
${groupsHtml(report)}
<section aria-label="Results">
${report.tests.map((x) => testHtml(x, base, refusals[relFile(x.file)] ?? 0)).join('\n')}
</section></main></body></html>`;
}

// ---- groups: tag, owner, area, SLA (M11) --------------------------------------------------

export interface GroupRow {
  by: 'tag' | 'owner' | 'area' | 'folder';
  key: string;
  tests: number;
  passed: number;
  failed: number;
  notRun: number;
  slaBreaches: number;
}

/** Results grouped by tag, tag owner, functional area and Plan Folder (plan tests only). */
export function summarize(report: RunReport): GroupRow[] {
  const defs = report.tagDefinitions ?? {};
  const rows = new Map<string, GroupRow>();
  const add = (by: GroupRow['by'], key: string, t: TestResult) => {
    const id = `${by}\u0000${key}`;
    const g = rows.get(id) ?? {
      by,
      key,
      tests: 0,
      passed: 0,
      failed: 0,
      notRun: 0,
      slaBreaches: 0,
    };
    const st = testStatus(t);
    g.tests++;
    if (st === 'passed') g.passed++;
    else if (st === 'failed') g.failed++;
    else g.notRun++;
    if (t.sla?.breached) g.slaBreaches++;
    rows.set(id, g);
  };
  for (const t of report.tests) {
    if (t.phase && t.phase !== 'test') continue;
    const tags = t.tags ?? [];
    for (const tag of tags) add('tag', tag, t);
    for (const owner of new Set(tags.map((x) => defs[x]?.owner).filter((x) => !!x)))
      add('owner', owner as string, t);
    for (const area of new Set(tags.map((x) => defs[x]?.area).filter((x) => !!x)))
      add('area', area as string, t);
    if (t.folder) add('folder', t.folder, t);
  }
  return [...rows.values()];
}

function groupsHtml(report: RunReport): string {
  const groups = summarize(report);
  const breaches = report.tests.filter((t) => t.sla?.breached || t.sla?.slow);
  const cycles = report.cycles ?? [];
  if (!groups.length && !breaches.length && cycles.length < 2) return '';
  const label = { tag: 'Tag', owner: 'Owner', area: 'Area', folder: 'Plan folder' };
  return `<section aria-label="Groups">
${
  groups.length
    ? `<h2>By tag, owner, area and folder</h2><table aria-label="Groups"><thead><tr><th>Group</th><th>Name</th><th>Tests</th><th>Passed</th><th>Failed</th><th>Not run</th><th>SLA breaches</th></tr></thead><tbody>${groups
        .map(
          (g) =>
            `<tr><td>${label[g.by]}</td><td>${esc(g.key)}</td><td>${g.tests}</td><td class="passed">${g.passed}</td><td class="failed">${g.failed}</td><td>${g.notRun}</td><td>${g.slaBreaches}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : ''
}
${
  breaches.length
    ? `<h2>SLA</h2><table aria-label="SLA"><thead><tr><th>Test</th><th>Time</th><th>Expected</th><th>Max</th><th>Verdict</th></tr></thead><tbody>${breaches
        .map(
          (t) =>
            `<tr><td>${esc(t.instance ?? t.name)}</td><td>${secs(t.durationMs)}</td><td>${t.sla?.expectedMs !== undefined ? secs(t.sla.expectedMs) : ''}</td><td>${t.sla?.maxMs !== undefined ? secs(t.sla.maxMs) : ''}</td><td class="${t.sla?.breached ? 'failed' : 'notrun'}">${t.sla?.breached ? 'SLA breach' : 'slow'}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : ''
}
${
  cycles.length > 1
    ? `<h2>Test cycles</h2><table aria-label="Test cycles"><thead><tr><th>Cycle</th><th>Tests</th><th>Passed</th><th>Failed</th><th>Not run</th></tr></thead><tbody>${cycles
        .map(
          (c) =>
            `<tr><td>${c.cycle}</td><td>${c.totals.tests}</td><td class="passed">${c.totals.passed}</td><td class="failed">${c.totals.failed}</td><td>${c.totals.notRun}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : ''
}
</section>`;
}

// ---- JUnit XML --------------------------------------------------------------------------------

/** Characters XML 1.0 forbids (control characters other than tab, LF and CR). */
const forbidden = (c: string) => {
  const n = c.charCodeAt(0);
  return n < 32 && n !== 9 && n !== 10 && n !== 13;
};
const xml = (s: unknown) =>
  [...esc(s).replace(/'/g, '&apos;')].filter((c) => !forbidden(c)).join('');

/** JUnit XML: one testsuite per run, one testcase per test (per data row for data-driven tests). */
export function toJUnit(report: RunReport): string {
  const cases: string[] = [];
  let failures = 0;
  let skipped = 0;
  for (const t of report.tests) {
    const cls = t.file
      ? relative(report.projectRoot, t.file)
          .replace(/\\/g, '/')
          .replace(/\.test\.yaml$/, '')
          .replace(/\//g, '.')
      : t.testId;
    const entries = t.rows?.length
      ? t.rows.map((r) => ({
          name: `${t.name} [row ${r.index}]`,
          ms: r.durationMs,
          status: r.status as string,
          error: r.error,
        }))
      : [
          {
            name: t.name,
            ms: t.durationMs,
            status: testStatus(t) as string,
            error: t.error ?? firstError(t.steps),
          },
        ];
    for (const e of entries) {
      let body = '';
      if (e.status === 'failed' || e.status === 'stopped') {
        failures++;
        body = `<failure message="${xml(e.error?.message ?? 'failed')}" type="${xml(e.error?.name ?? 'Failure')}">${xml(
          e.error?.message ?? '',
        )}</failure>`;
      } else if (e.status === 'not run') {
        skipped++;
        body = '<skipped message="not run: the run was stopped"/>';
      }
      cases.push(
        `    <testcase classname="${xml(cls)}" name="${xml(e.name)}" time="${(e.ms / 1000).toFixed(3)}">${body}</testcase>`,
      );
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="SaralAutomation" tests="${cases.length}" failures="${failures}" skipped="${skipped}" time="${(report.durationMs / 1000).toFixed(3)}">
  <testsuite name="${xml(report.title)}" tests="${cases.length}" failures="${failures}" skipped="${skipped}" timestamp="${xml(report.startedAt)}" time="${(report.durationMs / 1000).toFixed(3)}">
    <properties>
      <property name="environment" value="${xml(report.environment ?? '')}"/>
      <property name="browser" value="${xml(report.browser)}"/>
    </properties>
${cases.join('\n')}
  </testsuite>
</testsuites>
`;
}

function firstError(steps: StepResult[]): StepResult['error'] {
  for (const s of steps) {
    const inner = firstError(s.children);
    if (inner) return inner;
    if (s.error && s.error.name !== 'ChildStepFailed') return s.error;
  }
  return undefined;
}

// ---- CSV --------------------------------------------------------------------------------------

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV results export: one line per test, or per data row. */
export function toCsv(report: RunReport): string {
  const head = [
    'test',
    'file',
    'row',
    'status',
    'duration_s',
    'environment',
    'browser',
    'record_ids',
    'error',
  ];
  const lines = [head.join(',')];
  for (const t of report.tests) {
    const file = t.file ? relative(report.projectRoot, t.file).replace(/\\/g, '/') : '';
    const base = (row: string, status: string, ms: number, ids: string[], err?: string) =>
      [
        t.name,
        file,
        row,
        status,
        (ms / 1000).toFixed(1),
        report.environment ?? '',
        t.browser ?? report.browser,
        ids.join(' '),
        err ?? '',
      ]
        .map(csvCell)
        .join(',');
    if (t.rows?.length)
      for (const r of t.rows)
        lines.push(
          base(String(r.index), r.status, r.durationMs, r.recordIds ?? [], r.error?.message),
        );
    else
      lines.push(
        base(
          '',
          testStatus(t),
          t.durationMs,
          t.recordIds ?? [],
          (t.error ?? firstError(t.steps))?.message,
        ),
      );
  }
  return `${lines.join('\r\n')}\r\n`;
}

// ---- files, history, compare, consolidate -----------------------------------------------------

/** Writes the chosen reports into the run folder; returns their paths by format. */
export async function writeReports(
  report: RunReport,
  formats: readonly ReportFormat[] = ALL_FORMATS,
): Promise<Partial<Record<ReportFormat, string>>> {
  await mkdir(report.outDir, { recursive: true });
  const out: Partial<Record<ReportFormat, string>> = {};
  for (const f of formats) {
    const path = join(report.outDir, REPORT_FILES[f]);
    const body =
      f === 'html'
        ? renderHtml(report)
        : f === 'junit'
          ? toJUnit(report)
          : f === 'csv'
            ? toCsv(report)
            : JSON.stringify(report, null, 2);
    await writeFile(path, body, 'utf8');
    out[f] = path;
  }
  await writeFile(join(report.outDir, 'run.json'), JSON.stringify(report, null, 2), 'utf8');
  return out;
}

export async function loadReport(dir: string): Promise<RunReport> {
  return JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')) as RunReport;
}

/** One line of the run history. */
export interface RunSummary {
  runId: string;
  title: string;
  startedAt: string;
  durationMs: number;
  status: RunReport['status'];
  totals: RunReport['totals'];
  environment: string | null;
  browser: string;
  outDir: string;
  consolidated: boolean;
}

/** Runs under `<project>/results/runs`, newest first (folders without a readable run.json are skipped). */
export async function listRuns(projectRoot: string): Promise<RunSummary[]> {
  const root = join(projectRoot, 'results', 'runs');
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  const out: RunSummary[] = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    try {
      const r = await loadReport(join(root, d.name));
      out.push({
        runId: r.runId,
        title: r.title,
        startedAt: r.startedAt,
        durationMs: r.durationMs,
        status: r.status,
        totals: r.totals,
        environment: r.environment,
        browser: r.browser,
        outDir: join(root, d.name),
        consolidated: !!r.mergedFrom?.length,
      });
    } catch {
      // not a run folder
    }
  }
  return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export type CompareChange = 'fixed' | 'broke' | 'same' | 'added' | 'removed';

export interface CompareRow {
  key: string;
  name: string;
  before: string | null;
  after: string | null;
  change: CompareChange;
  durationDeltaMs: number | null;
}

const keyOf = (r: RunReport, t: TestResult) =>
  t.file ? relative(r.projectRoot, t.file).replace(/\\/g, '/') : t.testId;

/** Compare two runs test by test (by file): fixed, broke, same, added or removed. */
export function compareRuns(before: RunReport, after: RunReport): CompareRow[] {
  const a = new Map(before.tests.map((t) => [keyOf(before, t), t]));
  const b = new Map(after.tests.map((t) => [keyOf(after, t), t]));
  const keys = [...new Set([...a.keys(), ...b.keys()])];
  return keys.map((key) => {
    const x = a.get(key);
    const y = b.get(key);
    const sx = x ? testStatus(x) : null;
    const sy = y ? testStatus(y) : null;
    const change: CompareChange = !x
      ? 'added'
      : !y
        ? 'removed'
        : sx === sy
          ? 'same'
          : sy === 'passed'
            ? 'fixed'
            : sx === 'passed'
              ? 'broke'
              : 'same';
    return {
      key,
      name: (y ?? x)?.name ?? key,
      before: sx,
      after: sy,
      change,
      durationDeltaMs: x && y ? y.durationMs - x.durationMs : null,
    };
  });
}

/**
 * Consolidate reports: one report from several runs (e.g. a run and its Rerun failed). Per test
 * file the newest result wins; the merged report lists the runs it came from.
 */
export function consolidate(reports: RunReport[], outDir: string, title?: string): RunReport {
  if (reports.length === 0) throw new Error('Choose at least one run to consolidate');
  const sorted = [...reports].sort((x, y) => x.startedAt.localeCompare(y.startedAt));
  const byKey = new Map<string, TestResult>();
  const refusals: Record<string, number> = {};
  for (const r of sorted) {
    for (const t of r.tests) byKey.set(keyOf(r, t), t);
    Object.assign(refusals, r.recorderRefusals ?? {});
  }
  const tests = [...byKey.values()];
  const passed = tests.filter((t) => testStatus(t) === 'passed').length;
  const notRun = tests.filter((t) => testStatus(t) === 'not run').length;
  const first = sorted[0] as RunReport;
  const last = sorted[sorted.length - 1] as RunReport;
  return {
    ...last,
    runId: `consolidated-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    title: title ?? `Consolidated: ${sorted.map((r) => r.title).join(' + ')}`,
    startedAt: first.startedAt,
    durationMs: sorted.reduce((n, r) => n + r.durationMs, 0),
    environment: [...new Set(sorted.map((r) => r.environment ?? ''))].join(', ') || null,
    browser: [...new Set(sorted.map((r) => r.browser))].join(', '),
    status: passed === tests.length ? 'passed' : 'failed',
    totals: { tests: tests.length, passed, failed: tests.length - passed - notRun, notRun },
    tests,
    recorderRefusals: refusals,
    mergedFrom: sorted.map((r) => r.runId),
    outDir,
  };
}

/** Test files whose last result in the run did not pass (Rerun failed). */
export function failedTests(report: RunReport): string[] {
  return report.tests
    .filter((t) => testStatus(t) !== 'passed' && t.file)
    .map((t) => keyOf(report, t));
}
