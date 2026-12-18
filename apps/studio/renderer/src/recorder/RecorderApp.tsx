import { useEffect, useMemo, useState } from 'react';
import type { DraftStep } from '@saral/recorder';
import type { NavProposal } from '@saral/recorder/navigation';
import type { BuilderStateDto, RunInfoDto } from '../../../shared/ipc';
import { BuilderPanel, type ExistingStep } from '../components/BuilderPanel';
import { BuilderRecording, MAX_PROPOSALS, type SaveOffer } from '../components/BuilderRecording';
import { TestViewer } from '../components/TestViewer';
import { EMPTY_SELECTION, single, type TreeSelection } from '../components/StepTree';
import { VariablesPanel } from '../components/VariablesPanel';
import { StatusHistory, type StatusEntry } from '../components/StatusHistory';
import { newRun, reduceRun, type RunState } from '../components/RunView';
import { Icon } from '../components/ui/Icon';
import { LogoMark } from '../components/ui/LogoMark';

/**
 * Docked Recorder (M13a): the Saral Recorder in its own compact window beside the browser. The
 * step tree (add from the Step Library, delete, move, group, disable, Save), the five sections
 * with Add / Add & Run / Save / Save & Run, Run test and Run from here, all through the same
 * IPC as Studio. Edits land in the same open test document, so both windows stay in step.
 */
/** *Fresh browser*: Run test opens a new browser instead of driving the Recorder's own. */
const FRESH_KEY = 'saral.recorderFreshBrowser';

export function RecorderApp() {
  const [builder, setBuilder] = useState<BuilderStateDto | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<DraftStep | null>(null);
  const [draftSeq, setDraftSeq] = useState(0);
  const [rerun, setRerun] = useState<ExistingStep | null>(null);
  const [selection, setSelection] = useState<TreeSelection>(EMPTY_SELECTION);
  const [proposals, setProposals] = useState<NavProposal[]>([]);
  const [offers, setOffers] = useState<SaveOffer[]>([]);
  const [statusLog, setStatusLog] = useState<StatusEntry[]>([]);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [varsSeq, setVarsSeq] = useState(0);
  const [run, setRun] = useState<RunState | null>(null);
  const [fresh, setFresh] = useState(() => localStorage.getItem(FRESH_KEY) === 'true');
  /** Run from here asked on a page that is not the step's Page Context. */
  const [pageWarning, setPageWarning] = useState<string | null>(null);

  useEffect(() => {
    void window.saral
      .builderState()
      .then(setBuilder)
      .finally(() => setLoaded(true));
    return window.saral.onBuilderEvent((e) => {
      switch (e.kind) {
        case 'draft':
          setDraft(e.draft);
          setRerun(null);
          setDraftSeq((n) => n + 1);
          break;
        case 'closed':
          setBuilder(null);
          setDraft(null);
          break;
        case 'navigation':
          setProposals((ps) => [...ps, e.proposal].slice(-MAX_PROPOSALS));
          break;
        case 'saveOffer':
          setOffers((os) => [...os.filter((o) => o.stepId !== e.stepId), e]);
          break;
        case 'recorded':
          setSelection(single(e.stepId));
          setMessage({ text: e.status });
          void window.saral.builderState().then(setBuilder);
          break;
        case 'dock':
          setBuilder((b) => (b ? { ...b, docked: e.docked } : b));
          break;
        case 'status':
          setMessage({ text: e.message, ...(e.error ? { error: true } : {}) });
          setStatusLog((l) =>
            [
              ...l,
              {
                at: new Date().toLocaleTimeString(),
                text: e.message,
                error: !!e.error,
                ...(e.refusal ? { refusal: e.refusal } : {}),
              },
            ].slice(-100),
          );
      }
    });
  }, []);

  useEffect(
    () =>
      window.saral.onRunEvent((e) =>
        setRun((r) => (r && r.info.runId === e.runId ? reduceRun(r, e) : r)),
      ),
    [],
  );

  const select = (s: TreeSelection) => {
    setSelection(s);
    if (builder) void window.saral.builderSetCursor(s.focus);
  };

  const startRun = async (fromStepId?: string) => {
    if (!builder) return;
    // The last run's result goes away as soon as a new run is asked for.
    setRun(null);
    setMessage({ text: 'Starting the run…' });
    try {
      const info: RunInfoDto = await window.saral.runStart(builder.root, {
        tests: [builder.relPath],
        title: fromStepId ? `${builder.relPath} (from step)` : builder.relPath,
        environment: null,
        debug: false,
        breakpoints: [],
        pauseOnFailure: false,
        inRecorder: !fresh,
        ...(fromStepId ? { fromStepId } : {}),
      });
      setRun(newRun(info));
      const where = fresh ? 'in a fresh browser' : 'in this browser';
      setMessage({
        text: `${fromStepId ? 'Running from the selected step' : 'Running the test'} ${where}…`,
      });
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };

  /**
   * Run from here: in this browser the run starts on the current page (earlier steps are
   * skipped), so the page must be the one the step's Page Context expects.
   */
  const runFromHere = async (stepId: string) => {
    if (!builder) return;
    setPageWarning(null);
    if (!fresh) {
      try {
        const check = await window.saral.builderCheckRunFrom(stepId);
        if (!check.ok) {
          setPageWarning(check.message);
          return;
        }
      } catch (e) {
        setMessage({ text: String((e as Error).message ?? e), error: true });
        return;
      }
    }
    await startRun(stepId);
  };

  const status = useMemo(() => {
    const live = run?.tests[0]?.live ?? {};
    return Object.fromEntries(Object.entries(live).map(([id, l]) => [id, l.status]));
  }, [run]);
  const running = run?.state === 'running' || run?.state === 'paused';
  const result = run?.tests[0]?.result ?? null;

  if (!loaded) return <p className="muted">Starting…</p>;
  if (!builder)
    return (
      <main className="recorder-window" aria-label="Docked Recorder">
        <p className="muted">The Saral Recorder is not running.</p>
        <button onClick={() => window.close()}>Close</button>
      </main>
    );

  return (
    <main className="recorder-window" aria-label="Docked Recorder">
      <header className="recorder-window-header">
        <LogoMark size={18} />
        <strong>Saral Recorder</strong>
        <span className="muted" title={builder.relPath}>
          {builder.connection} · {builder.relPath.split('/').pop()}
        </span>
        <span className="spacer" />
        <button className="primary" disabled={running} onClick={() => void startRun()}>
          <Icon name="run" />
          Run test
        </button>
        <button
          disabled={running || !selection.focus}
          title="Run the selected step and the steps after it, on the page as it is now"
          onClick={() => selection.focus && void runFromHere(selection.focus)}
        >
          Run from here
        </button>
        <label
          className="check"
          title="Run in a new browser instead of the Saral Recorder's browser"
        >
          <input
            type="checkbox"
            checked={fresh}
            disabled={running}
            onChange={(e) => {
              setFresh(e.target.checked);
              localStorage.setItem(FRESH_KEY, String(e.target.checked));
            }}
          />{' '}
          Fresh browser
        </label>
        {running && run && (
          <button onClick={() => void window.saral.runStop(run.info.runId)}>Stop</button>
        )}
        <button
          title="Bring the Studio window forward"
          onClick={() => void window.saral.focusStudio()}
        >
          Open in Studio
        </button>
        <button
          title="Close this window and show the Saral Recorder in Studio"
          onClick={() => void window.saral.undockRecorder()}
        >
          Undock
        </button>
      </header>
      {run && (
        <p
          role="status"
          aria-label="Last run"
          className={result?.status === 'failed' || run.state === 'error' ? 'error' : 'muted'}
        >
          {run.state === 'error'
            ? `Run failed: ${run.error ?? 'unknown error'}`
            : running
              ? 'Running…'
              : result
                ? `Run ${result.status}${result.error ? `: ${result.error.message}` : ''}`
                : 'Run finished'}
        </p>
      )}
      {pageWarning && (
        <div role="alertdialog" aria-label="Wrong page for Run from here" className="draft-banner">
          <span>{pageWarning}</span>
          <button
            className="primary"
            onClick={() => {
              setPageWarning(null);
              void startRun();
            }}
          >
            Run whole test instead
          </button>
          <button onClick={() => setPageWarning(null)}>Cancel</button>
        </div>
      )}
      {message && (
        <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'muted'}>
          {message.text}
        </p>
      )}
      <div className="recorder-window-body">
        <section className="recorder-window-tree">
          <TestViewer
            key={builder.relPath}
            root={builder.root}
            path={builder.relPath}
            recording
            selection={selection}
            onSelection={select}
            onRerunStep={(x) => {
              setRerun(x);
              setDraftSeq((n) => n + 1);
            }}
            debug={{
              breakpoints: new Set(),
              onToggleBreakpoint: () => undefined,
              pausedStepId: null,
              stepStatus: status,
              onRunFrom: (id) => void runFromHere(id),
            }}
          />
        </section>
        <BuilderPanel
          key={draftSeq}
          builder={builder}
          draft={rerun ? null : draft}
          existing={rerun}
          onCancelExisting={() => {
            setRerun(null);
            setDraftSeq((n) => n + 1);
          }}
          selectedStepId={selection.focus}
          onAdded={(_test, id) => {
            select(single(id));
            setVarsSeq((n) => n + 1);
          }}
          recording={
            <>
              <BuilderRecording
                builder={builder}
                proposals={proposals}
                offers={offers}
                selectedStepId={selection.focus}
                onBuilder={setBuilder}
                onDismissProposal={(id) => setProposals((ps) => ps.filter((p) => p.id !== id))}
                onDismissOffer={(id) => setOffers((os) => os.filter((o) => o.stepId !== id))}
                onAdded={(_test, id) => {
                  select(single(id));
                  setVarsSeq((n) => n + 1);
                }}
              />
              <VariablesPanel refreshKey={varsSeq} />
              <StatusHistory entries={statusLog} />
            </>
          }
          onClose={() => void window.saral.closeBuilder().then(() => window.close())}
        />
      </div>
    </main>
  );
}
