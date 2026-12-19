import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { DraftStep } from '@saral/recorder';
import type { NavProposal } from '@saral/recorder/navigation';
import type { BuilderStateDto, RunInfoDto } from '../../../shared/ipc';
import { BuilderPanel, type ExistingStep } from '../components/BuilderPanel';
import { BuilderRecording, MAX_PROPOSALS, type SaveOffer } from '../components/BuilderRecording';
import { TestViewer } from '../components/TestViewer';
import { EMPTY_SELECTION, single, type TreeSelection } from '../components/StepTree';
import { VariablesPanel } from '../components/VariablesPanel';
import { plainMessage } from '../plainMessage';
import { StatusHistory, type StatusEntry } from '../components/StatusHistory';
import { FailureSummaryView } from '../components/FailureSummary';
import { newRun, reduceRun, type RunState } from '../components/RunView';
import { Icon } from '../components/ui/Icon';
import { LogoMark } from '../components/ui/LogoMark';
import { RecorderMenu, type MenuEntry } from '../components/recorder/RecorderMenu';

/**
 * Docked Recorder (M13a, layout M12a-2): the Saral Recorder in its own compact window beside the
 * browser. One header (test name, Recording / Paused, Run test, More menu), the step tree
 * (resizable), the step card with its footer, and one status line. Everything goes through the
 * same IPC as Studio; edits land in the same open test document, so both windows stay in step.
 */
/** *Fresh browser*: Run test opens a new browser instead of driving the Recorder's own. */
const FRESH_KEY = 'saral.recorderFreshBrowser';
/** Height of the step tree pane (px), kept between sessions. */
const TREE_KEY = 'saral.recorderTreeHeight';
const TREE_MIN = 120;
const treeMax = () => Math.max(TREE_MIN, Math.round(window.innerHeight * 0.6));
const clampTree = (h: number) => Math.min(treeMax(), Math.max(TREE_MIN, Math.round(h)));

/** `tests/m13a/NewLead.test.yaml` → `NewLead`. */
export const testName = (relPath: string): string =>
  (relPath.split('/').pop() ?? relPath).replace(/\.test\.ya?ml$/, '');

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
  // Run options Video for Run test (this session only).
  const [runVideo, setRunVideo] = useState(false);
  /** Run from here asked on a page that is not the step's Page Context. */
  const [pageWarning, setPageWarning] = useState<string | null>(null);
  /** Variables or Status history, opened from the More menu. */
  const [panel, setPanel] = useState<'variables' | 'history' | null>(null);
  const [treeH, setTreeH] = useState(() => {
    const saved = Number(localStorage.getItem(TREE_KEY));
    return clampTree(saved > 0 ? saved : 220);
  });
  /** The step just saved: highlighted in the tree for a moment. */
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<{ y: number; h: number } | null>(null);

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
          highlight(e.stepId);
          setMessage({ text: e.status });
          void window.saral.builderState().then(setBuilder);
          break;
        case 'dock':
          setBuilder((b) => (b ? { ...b, docked: e.docked } : b));
          break;
        case 'status':
          // Step timing goes to the Status history only (the step card shows the result).
          if (!e.timing) setMessage({ text: e.message, ...(e.error ? { error: true } : {}) });
          setStatusLog((l) =>
            [
              ...l,
              {
                at: new Date().toLocaleTimeString(),
                text: e.message,
                error: !!e.error,
                ...(e.refusal ? { refusal: e.refusal } : {}),
                ...(e.timing?.slow ? { slow: true } : {}),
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

  /** Highlights the saved step in the tree and scrolls it into view once it shows. */
  function highlight(id: string) {
    if (!/^[\w-]+$/.test(id)) return;
    setFlash(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1600);
    let tries = 0;
    const scroll = () => {
      const row = document.querySelector(`.recorder-window-tree [data-step-id="${id}"]`);
      if (row) row.scrollIntoView({ block: 'nearest' });
      else if (++tries < 20) setTimeout(scroll, 100);
    };
    scroll();
  }

  const resizeTree = (h: number) => {
    const next = clampTree(h);
    setTreeH(next);
    localStorage.setItem(TREE_KEY, String(next));
  };
  const gripKeys = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 60 : 20;
    if (e.key === 'ArrowUp') resizeTree(treeH - step);
    else if (e.key === 'ArrowDown') resizeTree(treeH + step);
    else return;
    e.preventDefault();
  };
  const gripDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, h: treeH };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const gripMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) resizeTree(drag.current.h + e.clientY - drag.current.y);
  };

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
        // Run options Video: a video needs a fresh browser (main opens one).
        ...(runVideo ? { evidence: { video: 'always' } } : {}),
        ...(fromStepId ? { fromStepId } : {}),
      });
      setRun(newRun(info));
      const where = fresh || info.freshForVideo ? 'in a fresh browser' : 'in this browser';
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

  const paused = builder.paused ?? false;
  const refusals = statusLog.filter((e) => e.refusal).length;
  const added = (id: string) => {
    select(single(id));
    highlight(id);
    setVarsSeq((n) => n + 1);
  };
  const menu: MenuEntry[] = [
    {
      kind: 'item',
      label: 'Run from here',
      title: 'Run the selected step and the steps after it, on the page as it is now',
      disabled: running || !selection.focus,
      onSelect: () => selection.focus && void runFromHere(selection.focus),
    },
    { kind: 'separator' },
    {
      kind: 'check',
      label: 'Fresh browser',
      title: "Run in a new browser instead of the Saral Recorder's browser",
      checked: fresh,
      disabled: running,
      onChange: (on) => {
        setFresh(on);
        localStorage.setItem(FRESH_KEY, String(on));
      },
    },
    {
      kind: 'check',
      label: 'Video',
      title: 'Record a video of Run test (runs in a fresh browser; never while recording)',
      checked: runVideo,
      disabled: running,
      onChange: setRunVideo,
    },
    {
      kind: 'check',
      label: 'Record clicks',
      title: 'Also record left-clicks on buttons as steps',
      checked: builder.recordClicks,
      onChange: (on) =>
        void window.saral
          .builderSetRecordClicks(on)
          .then(setBuilder)
          .catch((e: unknown) => setMessage({ text: String(e), error: true })),
    },
    {
      kind: 'check',
      label: 'Auto page steps',
      title: 'Add UI Navigate and UI Page Context steps when the page changes, without asking',
      checked: builder.autoNav ?? false,
      onChange: (on) =>
        void window.saral
          .builderSetAutoNav(on)
          .then(setBuilder)
          .catch((e: unknown) => setMessage({ text: String(e), error: true })),
    },
    {
      kind: 'item',
      label: paused ? 'Resume recording' : 'Pause recording',
      title: paused
        ? 'Turn the right-click menu and the highlight back on'
        : 'Turn the right-click menu and the highlight off while you use the page',
      onSelect: () => void togglePause(),
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: 'Variables…',
      title: "The session's variables and the last step's output",
      onSelect: () => setPanel('variables'),
    },
    {
      kind: 'item',
      label: `Status history… (${statusLog.length})`,
      title: `Messages of this session; Recorder refusals: ${refusals}`,
      onSelect: () => setPanel('history'),
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: 'Open in Studio',
      title: 'Bring the Studio window forward',
      onSelect: () => void window.saral.focusStudio(),
    },
    {
      kind: 'item',
      label: 'Undock',
      title: 'Close this window and show the Saral Recorder in Studio',
      onSelect: () => void window.saral.undockRecorder(),
    },
    {
      kind: 'item',
      label: 'Close Saral Recorder',
      title: "Stop recording and close the Saral Recorder's browser (asks about unsaved changes)",
      onSelect: () => void closeRecorder(),
    },
  ];
  /** Close Saral Recorder: unsaved changes → Save / Discard / Cancel first (M12a-6). */
  async function closeRecorder() {
    try {
      if (!(await window.saral.confirmCloseRecorder())) return;
      await window.saral.closeBuilder();
      window.close();
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  }
  /** Finish: save, stop recording, close the browser and this window, back to Studio. */
  async function finish() {
    try {
      setMessage({ text: 'Saving and closing…' });
      await window.saral.finishRecorder();
      window.close();
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  }
  async function togglePause() {
    try {
      setBuilder(await window.saral.builderSetPaused(!paused));
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  }
  const runText = !run
    ? null
    : run.state === 'error'
      ? `Saral could not run the test: ${run.error ?? 'no cause was given'}`
      : running
        ? 'Running…'
        : result
          ? result.status === 'passed'
            ? 'Run passed'
            : (result.failure?.text ??
              `Run failed: ${result.error?.message ?? 'no step reported an error'}`)
          : 'Run finished';

  return (
    <main className="recorder-window" aria-label="Docked Recorder">
      {flash && (
        <style>{`.recorder-window [data-step-id="${flash}"]{animation:saral-step-flash 1.5s ease-out}`}</style>
      )}
      <header className="recorder-window-header">
        <LogoMark size={18} />
        <strong className="ellipsis" title={`${builder.relPath} · ${builder.connection}`}>
          {testName(builder.relPath)}
        </strong>
        <button
          type="button"
          className={`rec-pill${paused ? ' paused' : ''}`}
          aria-pressed={paused}
          aria-label={paused ? 'Paused: resume recording' : 'Recording: pause recording'}
          title={
            paused
              ? 'Recording is paused: click to turn the right-click menu back on'
              : 'Right-click elements in the browser to record. Click to pause.'
          }
          onClick={() => void togglePause()}
        >
          <Icon name={paused ? 'pause' : 'record'} size={12} />
          {paused ? 'Paused' : 'Recording'}
        </button>
        <span className="spacer" />
        {running && run && (
          <button
            type="button"
            title="Stop the run"
            onClick={() => void window.saral.runStop(run.info.runId)}
          >
            Stop
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={running}
          title="Run the whole test"
          onClick={() => void startRun()}
        >
          <Icon name="run" />
          Run test
        </button>
        <button
          type="button"
          className="finish"
          disabled={running}
          title="Save the test, stop recording, close the Recorder browser and go back to Studio"
          onClick={() => void finish()}
        >
          Finish
        </button>
        <RecorderMenu entries={menu} />
      </header>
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
      <div className="recorder-window-body">
        <section
          className="recorder-window-tree"
          aria-label="Test steps"
          style={{ height: `${treeH}px` }}
        >
          <TestViewer
            key={builder.relPath}
            root={builder.root}
            path={builder.relPath}
            recording
            compact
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
        <div
          className="recorder-grip"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the step tree"
          aria-valuemin={TREE_MIN}
          aria-valuemax={treeMax()}
          aria-valuenow={treeH}
          tabIndex={0}
          title="Drag (or use ↑ ↓) to give the step tree more or less room"
          onKeyDown={gripKeys}
          onPointerDown={gripDown}
          onPointerMove={gripMove}
          onPointerUp={() => (drag.current = null)}
        >
          <Icon name="grip" size={14} />
        </div>
        <BuilderPanel
          key={draftSeq}
          builder={builder}
          header={false}
          draft={rerun ? null : draft}
          existing={rerun}
          onCancelExisting={() => {
            setRerun(null);
            setDraftSeq((n) => n + 1);
          }}
          selectedStepId={selection.focus}
          onAdded={(_test, id) => added(id)}
          recording={
            <BuilderRecording
              builder={builder}
              proposals={proposals}
              offers={offers}
              selectedStepId={selection.focus}
              onBuilder={setBuilder}
              showRecordClicks={false}
              onDismissProposal={(id) => setProposals((ps) => ps.filter((p) => p.id !== id))}
              onDismissOffer={(id) => setOffers((os) => os.filter((o) => o.stepId !== id))}
              onAdded={(_test, id) => added(id)}
            />
          }
          onClose={() => void closeRecorder()}
        />
      </div>
      {(runText || message) && (
        <footer className="recorder-statusbar">
          {runText && !(result?.failure && !running) && (
            <p
              role="status"
              aria-label="Last run"
              title={runText}
              className={result?.status === 'failed' || run?.state === 'error' ? 'error' : 'muted'}
            >
              {plainMessage(runText)}
            </p>
          )}
          {result?.failure && !running && builder && (
            <FailureSummaryView
              failure={result.failure}
              root={builder.root}
              onShowStep={(id) => setSelection(single(id))}
            />
          )}
          {message && (
            <p
              role={message.error ? 'alert' : 'status'}
              title={message.text}
              className={message.error ? 'error' : 'muted'}
            >
              {plainMessage(message.text)}
            </p>
          )}
        </footer>
      )}
      {panel && (
        <div
          role="dialog"
          aria-label={panel === 'variables' ? 'Variables' : 'Status history'}
          className="recorder-overlay"
          onKeyDown={(e) => e.key === 'Escape' && setPanel(null)}
        >
          <div className="recorder-overlay-head">
            <strong>{panel === 'variables' ? 'Variables' : 'Status history'}</strong>
            <span className="spacer" />
            <button type="button" autoFocus onClick={() => setPanel(null)}>
              Close
            </button>
          </div>
          {panel === 'variables' ? (
            <VariablesPanel refreshKey={varsSeq} />
          ) : (
            <StatusHistory entries={statusLog} open />
          )}
        </div>
      )}
    </main>
  );
}
