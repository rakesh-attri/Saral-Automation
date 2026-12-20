import { useEffect, useState } from 'react';
import { EmptyState } from './ui/EmptyState';
import type { Step, TestCase } from '@saral/model';
import type {
  CompareRow,
  PauseInfo,
  ReportFormat,
  RunEventDto,
  RunInfoDto,
  RunSummaryDto,
  RunVariableDto,
  StepResult,
  TestResult,
} from '../../../shared/ipc';
import { describeStep } from './StepTree';
import { FailureSummaryView } from './FailureSummary';
import { inheritedLabel } from './EvidenceFields';

type LiveStatus = 'running' | 'passed' | 'failed' | 'skipped';

export interface RunTestState {
  file: string;
  /** Row label (Plan Folder · Test Instance, cycle) when it differs from the file. */
  label?: string | undefined;
  live: Record<string, { status: LiveStatus; durationMs?: number; result?: StepResult }>;
  result: TestResult | null;
  logs: string[];
  /** Data rows done so far (from the "data row n of m" log). */
  row: string | null;
}

export interface RunState {
  info: RunInfoDto;
  state: 'running' | 'paused' | 'done' | 'error';
  tests: RunTestState[];
  current: number;
  paused: PauseInfo | null;
  summary: RunSummaryDto | null;
  reports: Partial<Record<ReportFormat, string>>;
  error: string | null;
  startedAt: number;
  /** Run plan: the Test Cycle running (2 and up) and how many tests it reruns. */
  cycle: { cycle: number; tests: number } | null;
  /** Run plan: Test Cycles run, once finished. */
  cycles: number | null;
}

export function newRun(info: RunInfoDto): RunState {
  return {
    info,
    state: 'running',
    tests: info.tests.map((file, i) => ({
      file,
      label: info.labels?.[i],
      live: {},
      result: null,
      logs: [],
      row: null,
    })),
    current: 0,
    paused: null,
    summary: null,
    reports: {},
    error: null,
    startedAt: Date.now(),
    cycle: null,
    cycles: null,
  };
}

/** Applies one run event to the run's state (pure; Workspace keeps the list). */
export function reduceRun(run: RunState, e: RunEventDto): RunState {
  const tests = [...run.tests];
  const at = (i: number) => {
    const t = tests[i];
    if (!t) return null;
    const copy = { ...t, live: { ...t.live }, logs: t.logs };
    tests[i] = copy;
    return copy;
  };
  switch (e.kind) {
    case 'testStart': {
      // Test Cycles add rows for the tests they rerun.
      while (tests.length <= e.index)
        tests.push({ file: e.file, live: {}, result: null, logs: [], row: null });
      const t = at(e.index);
      if (t && e.label) t.label = e.label;
      return { ...run, tests, current: e.index };
    }
    case 'step': {
      const t = at(e.index);
      if (!t) return run;
      t.live[e.stepId] =
        e.phase === 'start'
          ? { status: 'running' }
          : {
              status: e.result?.status ?? 'passed',
              durationMs: e.result?.durationMs ?? 0,
              ...(e.result ? { result: e.result } : {}),
            };
      return { ...run, tests };
    }
    case 'log': {
      const t = at(e.index);
      if (!t) return run;
      t.logs = [...t.logs, e.message].slice(-200);
      const m = /^data row (\d+ of \d+)/.exec(e.message);
      if (m) t.row = m[1] ?? null;
      return { ...run, tests };
    }
    case 'testEnd': {
      const t = at(e.index);
      if (!t) return run;
      t.result = e.result;
      return { ...run, tests };
    }
    case 'paused':
      return { ...run, paused: e.info, state: e.info ? 'paused' : 'running' };
    case 'cycle':
      return { ...run, cycle: { cycle: e.cycle, tests: e.tests } };
    case 'end':
      return {
        ...run,
        state: 'done',
        paused: null,
        summary: e.summary,
        reports: e.reports,
        cycles: e.cycles ?? null,
      };
    case 'error':
      return { ...run, state: 'error', paused: null, error: e.message };
  }
}

const secs = (ms: number | undefined) => (ms === undefined ? '' : `${(ms / 1000).toFixed(1)} s`);
const MARK: Record<string, string> = {
  running: '◌',
  passed: '✔',
  failed: '✖',
  skipped: '○',
  pending: '·',
};

export function Screenshot({
  root,
  path,
  auto = false,
}: {
  root: string;
  path: string;
  /** Load at once (the failure screenshot of a finished test) instead of *Show screenshot*. */
  auto?: boolean;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!auto) return;
    let live = true;
    window.saral.runScreenshot(root, path).then(
      (s) => live && setSrc(s),
      (e: unknown) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [auto, root, path]);
  return src ? (
    <a href={src} target="_blank" rel="noreferrer">
      <img className="run-shot" alt={`Screenshot ${path.split(/[\\/]/).pop() ?? ''}`} src={src} />
    </a>
  ) : (
    <button
      className="link"
      onClick={() =>
        window.saral.runScreenshot(root, path).then(setSrc, (e: unknown) => setError(String(e)))
      }
    >
      {error ?? 'Show screenshot'}
    </button>
  );
}

/** Locator healed (M12a-5): which Fallback locator matched, and Update locator. */
function HealedNote({ r, root, file }: { r: StepResult; root: string; file: string }) {
  const [done, setDone] = useState<string | null>(null);
  const l = r.locator;
  if (!l?.healed || l.matchedIndex === undefined) return null;
  const index = l.matchedIndex;
  return (
    <div className="run-healed" role="note">
      Locator healed: fallback {index} matched{l.matched ? ` (${l.matched})` : ''}.{' '}
      {done ? (
        <span className="muted">{done}</span>
      ) : (
        <button
          type="button"
          className="link"
          title="Make the locator that matched the primary one"
          onClick={() =>
            window.saral.updateLocator(root, file, r.id, index).then(
              (u) =>
                setDone(
                  u.updated === 'test'
                    ? `Updated in ${u.path} (save the test to keep it)`
                    : `Updated in ${u.path}`,
                ),
              (e: unknown) => setDone(String(e)),
            )
          }
        >
          Update locator
        </button>
      )}
    </div>
  );
}

function ResultNode({ r, root, file }: { r: StepResult; root: string; file: string }) {
  return (
    <li role="treeitem" aria-selected={false} aria-label={`${r.label} ${r.status}`}>
      <span className={`run-step ${r.status}`}>
        <span aria-hidden="true">{MARK[r.status]}</span> {r.label}{' '}
        <span className="muted">
          {secs(r.durationMs)}
          {r.attempts > 1 ? ` · ${r.attempts} attempts` : ''}
          {r.note ? ` · ${r.note}` : ''}
        </span>
      </span>
      {r.error && r.error.name !== 'ChildStepFailed' && (
        <div className="run-error" role="note">
          {r.error.message}
        </div>
      )}
      <HealedNote r={r} root={root} file={file} />
      {r.screenshots.map((p) => (
        <Screenshot key={p} root={root} path={p} />
      ))}
      {r.children.length > 0 && (
        <ul role="group">
          {r.children.map((c, i) => (
            <ResultNode key={`${c.id}:${i}`} r={c} root={root} file={file} />
          ))}
        </ul>
      )}
    </li>
  );
}

function LiveNode({ step, t, paused }: { step: Step; t: RunTestState; paused: string | null }) {
  const l = t.live[step.id];
  const status = paused === step.id ? 'paused' : (l?.status ?? 'pending');
  const kids = 'steps' in step ? step.steps : [];
  const label = step.label ?? describeStep(step);
  return (
    <li role="treeitem" aria-selected={false} aria-label={`${label} ${status}`}>
      <span className={`run-step ${status}`}>
        <span aria-hidden="true">{status === 'paused' ? '⏸' : MARK[status]}</span> {label}{' '}
        <span className="muted">{secs(l?.durationMs)}</span>
      </span>
      {l?.result?.error && l.result.error.name !== 'ChildStepFailed' && (
        <div className="run-error" role="note">
          {l.result.error.message}
        </div>
      )}
      {kids.length > 0 && (
        <ul role="group">
          {kids.map((k) => (
            <LiveNode key={k.id} step={k} t={t} paused={paused} />
          ))}
        </ul>
      )}
    </li>
  );
}

function testStatus(t: RunTestState, running: boolean): string {
  if (t.result) {
    if (t.result.stopped)
      return t.result.steps.length || t.result.rows?.length ? 'stopped' : 'not run';
    return t.result.status;
  }
  return running ? 'running' : 'pending';
}

function TestBlock({
  run,
  t,
  index,
  root,
  onOpenStep,
}: {
  run: RunState;
  t: RunTestState;
  index: number;
  root: string;
  onOpenStep?: OpenStep | undefined;
}) {
  const running = run.state !== 'done' && run.current === index && !t.result;
  const status = testStatus(t, running);
  const [test, setTest] = useState<TestCase | null>(null);
  useEffect(() => {
    let live = true;
    void window.saral
      .readTest(root, t.file)
      .then((r) => live && r.ok && setTest(r.test))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [root, t.file]);
  const paused = run.paused && run.current === index ? run.paused.stepId : null;
  const r = t.result;
  return (
    <details
      className="run-test"
      open={status !== 'passed' && status !== 'pending'}
      aria-label={`Test ${t.label ?? t.file}`}
    >
      <summary>
        <span className={`run-step ${status.replace(' ', '')}`}>{status}</span> ·{' '}
        {t.label ?? t.file}
        {r && <span className="muted"> · {secs(r.durationMs)}</span>}
        {running && t.row && <span className="muted"> · data row {t.row}</span>}
      </summary>
      {r?.failure ? (
        <FailureSummaryView
          failure={r.failure}
          root={root}
          showScreenshot
          onShowStep={onOpenStep ? (stepId) => onOpenStep(t.file, stepId) : undefined}
        />
      ) : (
        r?.error && (
          <div className="run-error" role="note">
            {r.error.message}
          </div>
        )
      )}
      {r?.rows && r.rows.length > 0 && (
        <table className="run-rows" aria-label={`Data rows of ${t.file}`}>
          <thead>
            <tr>
              <th>Row</th>
              <th>Values</th>
              <th>Status</th>
              <th>Time</th>
              <th>Record ids</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.index}>
                <td>{row.index}</td>
                <td>
                  {Object.entries(row.values)
                    .map(
                      ([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`,
                    )
                    .join(', ')}
                </td>
                <td className={row.status}>{row.status}</td>
                <td>{secs(row.durationMs)}</td>
                <td>{(row.recordIds ?? []).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r?.recordIds && r.recordIds.length > 0 && (
        <p className="muted">Record ids: {r.recordIds.join(', ')}</p>
      )}
      {r && <EvidenceView r={r} root={root} />}
      <ul role="tree" aria-label={`Progress of ${t.file}`} className="run-tree">
        {r
          ? r.steps.map((s, i) => (
              <ResultNode key={`${s.id}:${i}`} r={s} root={root} file={t.file} />
            ))
          : (test?.steps ?? []).map((s) => <LiveNode key={s.id} step={s} t={t} paused={paused} />)}
      </ul>
    </details>
  );
}

/** A run's video, played in the Run view (`saral-media:` URL from main). */
function RunVideo({ root, path }: { root: string; path: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    window.saral.runVideo(root, path).then(
      (s) => live && setSrc(s),
      (e: unknown) => live && setError(String((e as Error).message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [root, path]);
  if (error) return <p className="error">Video: {error}</p>;
  return src ? (
    <video
      className="run-video"
      controls
      preload="metadata"
      src={src}
      aria-label={`Video ${path.split(/[\\/]/).pop() ?? ''}`}
    />
  ) : null;
}

/** Evidence of a finished test: the settings it ran with, its videos and traces (M12a-6). */
function EvidenceView({ r, root }: { r: TestResult; root: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const ev = r.evidence;
  const part = (label: string, k: 'screenshots' | 'video' | 'trace') =>
    ev ? `${label} ${inheritedLabel(ev[k].value, ev[k].source)}` : '';
  return (
    <div className="run-evidence" aria-label={`Evidence of ${r.name}`}>
      {ev && (
        <p className="muted small" data-testid="run-evidence">
          {[part('Screenshots:', 'screenshots'), part('Video:', 'video'), part('Trace:', 'trace')]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {r.videos?.map((p) => (
        <RunVideo key={p} root={root} path={p} />
      ))}
      {r.traces?.map((p) => (
        <p key={p} className="run-trace">
          <button
            type="button"
            className="link"
            onClick={() =>
              void window.saral.openRunFolder(root, p).then(
                () => setMsg(null),
                (e: unknown) => setMsg(String((e as Error).message ?? e)),
              )
            }
          >
            Open trace folder
          </button>{' '}
          <span className="muted small" title={p}>
            Open in trace viewer: <code>npx playwright show-trace {p.split(/[\\/]/).pop()}</code>
          </span>
        </p>
      ))}
      {msg && <p className="error">{msg}</p>}
    </div>
  );
}

function VariablesView({ runId, refreshKey }: { runId: string; refreshKey: string }) {
  const [vars, setVars] = useState<RunVariableDto[] | null>(null);
  const [edit, setEdit] = useState<{ name: string; value: string } | null>(null);
  useEffect(() => {
    let live = true;
    void window.saral.runVariables(runId).then((v) => live && setVars(v));
    return () => {
      live = false;
    };
  }, [runId, refreshKey]);
  if (!vars) return null;
  return (
    <section className="run-vars" aria-label="Variables">
      <strong>Variables</strong>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Scope</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {vars.map((v) => (
            <tr key={`${v.scope}:${v.name}`}>
              <td>{v.name}</td>
              <td>{v.scope}</td>
              <td>
                <button
                  className="link"
                  title="Change the value (test scope)"
                  onClick={() =>
                    setEdit({
                      name: v.name,
                      value: typeof v.value === 'string' ? v.value : JSON.stringify(v.value),
                    })
                  }
                >
                  {typeof v.value === 'string' ? v.value : JSON.stringify(v.value)}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <form
          aria-label="Change variable"
          onSubmit={(e) => {
            e.preventDefault();
            void window.saral.runSetVariable(runId, edit.name, edit.value).then((v) => {
              setVars(v);
              setEdit(null);
            });
          }}
        >
          <label>
            {edit.name}
            <input
              aria-label="Variable value"
              value={edit.value}
              onChange={(e) => setEdit({ ...edit, value: e.target.value })}
            />
          </label>
          <button type="submit">Set</button>
          <button type="button" onClick={() => setEdit(null)}>
            Cancel
          </button>
        </form>
      )}
    </section>
  );
}

function RunTab({
  run,
  root,
  onRerun,
  onOpenStep,
}: {
  run: RunState;
  root: string;
  onRerun: (info: RunInfoDto) => void;
  onOpenStep?: OpenStep | undefined;
}) {
  const id = run.info.runId;
  const [pof, setPof] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const cmd = (c: Parameters<typeof window.saral.runDebug>[1]) =>
    void window.saral.runDebug(id, c).catch((e: unknown) => setNote(String(e)));
  const active = run.state === 'running' || run.state === 'paused';
  const s = run.summary;
  return (
    <div className="run-tab" role="tabpanel" aria-label={`Run ${run.info.title}`}>
      <div className="run-toolbar" role="toolbar" aria-label="Run controls">
        <span
          className={`run-step ${run.state === 'done' ? (s?.status ?? '') : run.state}`}
          role="status"
          aria-label="Run status"
        >
          {run.state === 'done' ? s?.status : run.state}
        </span>
        {active && (
          <button onClick={() => void window.saral.runStop(id)} aria-label="Stop">
            ■ Stop
          </button>
        )}
        {run.info.debug && active && (
          <>
            <button disabled={!run.paused} onClick={() => cmd({ kind: 'continue' })}>
              ▶ Continue
            </button>
            <button disabled={!run.paused} onClick={() => cmd({ kind: 'stepOver' })}>
              Step over
            </button>
            <button disabled={!run.paused} onClick={() => cmd({ kind: 'stepInto' })}>
              Step into
            </button>
            <button
              disabled={!run.paused}
              title="Re-run the test from its start and pause at the step before this one"
              onClick={() =>
                void window.saral.runStepBack(id).then(onRerun, (e: unknown) => setNote(String(e)))
              }
            >
              Step back
            </button>
            <button disabled={!!run.paused} onClick={() => cmd({ kind: 'pause' })}>
              ❚❚ Pause
            </button>
            <label>
              <input
                type="checkbox"
                checked={pof}
                onChange={(e) => {
                  setPof(e.target.checked);
                  cmd({ kind: 'pauseOnFailure', on: e.target.checked });
                }}
              />
              Pause on failure
            </label>
            {run.paused && (
              <button
                title="Edit and continue: apply your unsaved edits to steps that have not run yet"
                onClick={() =>
                  void window.saral.runApplyEdits(id).then(
                    (r) =>
                      setNote(
                        `${r.applied.length} edit(s) applied${r.refused.length ? `; not applied: ${r.refused.map((x) => `${x.stepId} (${x.reason})`).join('; ')}` : ''}`,
                      ),
                    (e: unknown) => setNote(String(e)),
                  )
                }
              >
                Apply edits
              </button>
            )}
          </>
        )}
        {run.state === 'done' && s && s.totals.passed < s.totals.tests && (
          <button
            onClick={() =>
              void window.saral.rerunFailed(id).then(onRerun, (e: unknown) => setNote(String(e)))
            }
          >
            Rerun failed
          </button>
        )}
        {run.state === 'done' && s && (
          <>
            <button onClick={() => void window.saral.openReport(root, s.outDir, 'html')}>
              Open HTML report
            </button>
            <button onClick={() => void window.saral.openReport(root, s.outDir, 'csv')}>
              Export CSV
            </button>
          </>
        )}
      </div>
      {run.cycle && run.state !== 'done' && (
        <p className="muted" role="status" aria-label="Test Cycle">
          cycle {run.cycle.cycle}: rerunning {run.cycle.tests}
        </p>
      )}
      {run.info.plan && run.state === 'done' && s && (
        <p className="muted" aria-label="Consolidated report">
          Consolidated report
          {run.cycles ? ` (${run.cycles} cycle${run.cycles === 1 ? '' : 's'})` : ''}:{' '}
          {(['html', 'junit', 'json'] as const)
            .filter((f) => run.reports[f])
            .map((f) => (
              <button
                key={f}
                className="link"
                title={run.reports[f]}
                onClick={() =>
                  void window.saral
                    .openReport(root, s.outDir, f)
                    .catch((e: unknown) => setNote(String(e)))
                }
              >
                {f === 'html' ? 'HTML' : f === 'junit' ? 'JUnit' : 'JSON'}
              </button>
            ))}
        </p>
      )}
      {run.info.inRecorder && (
        <p className="muted">
          Debugging in the Saral Recorder&apos;s browser ({run.info.inRecorder})
        </p>
      )}
      {run.info.freshForVideo && (
        <p className="muted" role="note">
          Video needs a fresh browser: this run opened its own instead of the Saral Recorder&apos;s.
        </p>
      )}
      {run.paused && (
        <p className="run-paused" role="status" aria-label="Paused">
          Paused before <strong>{run.paused.label}</strong> ({run.paused.reason}
          {run.paused.error ? `: ${run.paused.error.message}` : ''})
        </p>
      )}
      {s && (
        <p className="muted" aria-label="Run summary">
          {s.totals.passed} of {s.totals.tests} passed · {s.totals.failed} failed ·{' '}
          {s.totals.notRun} not run · {secs(s.durationMs)} · {s.environment ?? 'no environment'} ·{' '}
          {s.browser}
          {run.reports.html && (
            <>
              {' '}
              · report <code>{run.reports.html}</code>
            </>
          )}
        </p>
      )}
      {note && <p className="muted">{note}</p>}
      {run.error && (
        <p role="alert" className="error">
          Saral could not run the tests: {run.error}
        </p>
      )}
      <div className="run-body">
        <div className="run-tests">
          {run.tests.map((t, i) => (
            <TestBlock
              key={`${i}:${t.file}`}
              run={run}
              t={t}
              index={i}
              root={root}
              onOpenStep={onOpenStep}
            />
          ))}
        </div>
        {run.paused && (
          <VariablesView runId={id} refreshKey={`${run.paused.testId}:${run.paused.stepId}`} />
        )}
      </div>
    </div>
  );
}

/** Opens a test (project-relative path) with one of its steps selected. */
type OpenStep = (file: string, stepId: string) => void;

/** Run history, Compare runs and Consolidate reports. */
/** The next action an empty Run history offers (M12a-4). */
export interface EmptyRunsAction {
  label: string;
  run: () => void;
}

/** Report formats of a run, as chips in the Run history. */
const REPORT_CHIPS = [
  ['html', 'HTML'],
  ['junit', 'JUnit'],
  ['json', 'JSON'],
  ['csv', 'CSV'],
] as const;

export function ReportsBrowser({
  root,
  refreshKey,
  emptyAction,
}: {
  root: string;
  refreshKey: number;
  emptyAction?: EmptyRunsAction | undefined;
}) {
  const [runs, setRuns] = useState<RunSummaryDto[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [compare, setCompare] = useState<CompareRow[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const load = () =>
    void window.saral.listRuns(root).then(setRuns, (e: unknown) => setMessage(String(e)));

  useEffect(load, [root, refreshKey]);
  const open = (dir: string, f: (typeof REPORT_CHIPS)[number][0]) =>
    void window.saral.openReport(root, dir, f).catch((e: unknown) => setMessage(String(e)));
  const toggle = (dir: string) =>
    setPicked((p) => (p.includes(dir) ? p.filter((x) => x !== dir) : [...p, dir]));
  return (
    <section className="reports" aria-label="Run history">
      <div className="run-toolbar" role="toolbar" aria-label="Report actions">
        <button
          disabled={picked.length !== 2}
          onClick={() => {
            const sorted = (runs ?? []).filter((r) => picked.includes(r.outDir)).reverse();
            const [a, b] = sorted;
            if (a && b)
              void window.saral
                .compareRuns(root, a.outDir, b.outDir)
                .then(setCompare, (e: unknown) => setMessage(String(e)));
          }}
        >
          Compare runs
        </button>
        <button
          disabled={picked.length < 2}
          onClick={() =>
            void window.saral.consolidateRuns(root, picked).then(
              (s) => {
                setMessage(`Consolidated report: ${s.outDir}`);
                setPicked([]);
                load();
              },
              (e: unknown) => setMessage(String(e)),
            )
          }
        >
          Consolidate reports
        </button>
        <button onClick={load}>Refresh</button>
      </div>
      {message && <p className="muted">{message}</p>}
      {runs &&
        runs.length === 0 &&
        (emptyAction ? (
          <EmptyState title="No runs yet" action={emptyAction.label} onAction={emptyAction.run}>
            Run a test to see its steps, screenshots and report here.
          </EmptyState>
        ) : (
          <p className="muted">No runs yet.</p>
        ))}
      {runs && runs.length > 0 && (
        <table aria-label="Runs">
          <thead>
            <tr>
              <th />
              <th>Started</th>
              <th>Run</th>
              <th>Status</th>
              <th>Passed</th>
              <th>Environment · browser</th>
              <th>Reports</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.outDir}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Pick run ${r.runId}`}
                    checked={picked.includes(r.outDir)}
                    onChange={() => toggle(r.outDir)}
                  />
                </td>
                <td>{new Date(r.startedAt).toLocaleString()}</td>
                <td>
                  {r.title}
                  {r.consolidated ? ' (consolidated)' : ''}
                </td>
                <td className={r.status}>{r.status}</td>
                <td>
                  {r.totals.passed}/{r.totals.tests}
                </td>
                <td>
                  {r.environment ?? '—'} · {r.browser}
                </td>
                <td>
                  <span
                    className="report-actions"
                    role="group"
                    aria-label={`Reports of ${r.runId}`}
                  >
                    <button
                      type="button"
                      className="primary report-action"
                      title="Open the HTML report in your browser"
                      onClick={() => open(r.outDir, 'html')}
                    >
                      Open report
                    </button>
                    <button
                      type="button"
                      className="report-action"
                      title={`Open ${r.outDir}`}
                      onClick={() =>
                        void window.saral
                          .openRunFolder(root, r.outDir)
                          .catch((e: unknown) => setMessage(String(e)))
                      }
                    >
                      Open folder
                    </button>
                    {REPORT_CHIPS.map(([f, label]) => (
                      <button
                        key={f}
                        type="button"
                        className="report-chip"
                        title={`Open the ${label} report`}
                        onClick={() => open(r.outDir, f)}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {compare && (
        <table aria-label="Run comparison">
          <thead>
            <tr>
              <th>Test</th>
              <th>Before</th>
              <th>After</th>
              <th>Change</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {compare.map((c) => (
              <tr key={c.key}>
                <td>{c.key}</td>
                <td>{c.before ?? '—'}</td>
                <td>{c.after ?? '—'}</td>
                <td className={c.change}>{c.change}</td>
                <td>
                  {c.durationDeltaMs === null
                    ? ''
                    : `${c.durationDeltaMs > 0 ? '+' : ''}${secs(c.durationDeltaMs)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Run view: one tab per run plus the Run history. */
export function RunPanel({
  root,
  runs,
  active,
  onActive,
  onCloseRun,
  onRerun,
  onHide,
  emptyAction,
  onOpenStep,
}: {
  root: string;
  emptyAction?: EmptyRunsAction | undefined;
  /** Show step in a failure summary: opens the test and selects the step (B11). */
  onOpenStep?: OpenStep | undefined;
  runs: RunState[];
  active: string;
  onActive: (id: string) => void;
  onCloseRun: (id: string) => void;
  onRerun: (info: RunInfoDto) => void;
  onHide: () => void;
}) {
  const current = runs.find((r) => r.info.runId === active);
  const finished = runs.filter((r) => r.state === 'done').length;
  return (
    <section className="run-panel" aria-label="Run view">
      <div role="tablist" aria-label="Runs" className="run-tabs">
        {runs.map((r) => (
          <span key={r.info.runId} className="run-tab-head">
            <button
              role="tab"
              aria-selected={r.info.runId === active}
              onClick={() => onActive(r.info.runId)}
            >
              {r.info.debug ? 'Debug' : 'Run'} · {r.info.title}{' '}
              <span
                className={`run-step ${r.state === 'done' ? (r.summary?.status ?? '') : r.state}`}
              >
                {r.state === 'done' ? r.summary?.status : r.state}
              </span>
            </button>
            {r.state !== 'running' && r.state !== 'paused' && (
              <button
                aria-label={`Close run ${r.info.title}`}
                onClick={() => onCloseRun(r.info.runId)}
              >
                ×
              </button>
            )}
          </span>
        ))}
        <button role="tab" aria-selected={active === 'history'} onClick={() => onActive('history')}>
          Run history
        </button>
        <span className="spacer" />
        <button aria-label="Hide Run view" onClick={onHide}>
          ▾
        </button>
      </div>
      {active === 'history' || !current ? (
        <ReportsBrowser root={root} refreshKey={finished} emptyAction={emptyAction} />
      ) : (
        <RunTab
          key={current.info.runId}
          run={current}
          root={root}
          onRerun={onRerun}
          onOpenStep={onOpenStep}
        />
      )}
    </section>
  );
}
