import { useEffect, useState } from 'react';
import { plainMessage } from '../plainMessage';
import type { DraftStep } from '@saral/recorder';
import type {
  BrowserChoice,
  BuilderLaunchOptions,
  BuilderStateDto,
  ProjectSnapshot,
  RunInfoDto,
} from '../../../shared/ipc';
import { RunPanel, newRun, reduceRun, type RunState } from '../components/RunView';
import { ProjectExplorer } from '../components/ProjectExplorer';
import { TestViewer } from '../components/TestViewer';
import { EMPTY_SELECTION, single, type TreeSelection } from '../components/StepTree';
import { ErrorList } from '../components/ErrorList';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { MetadataExplorer } from '../components/MetadataExplorer';
import { BuilderPanel, type ExistingStep } from '../components/BuilderPanel';
import { BuilderRecording, MAX_PROPOSALS, type SaveOffer } from '../components/BuilderRecording';
import type { NavProposal } from '@saral/recorder/navigation';
import { FIRST_TEST_PRESET, NewTestDialog, type NewTestPreset } from '../components/NewTestDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { HelpMenu } from '../components/HelpMenu';
import { logMessage } from '../messageLog';
import { VariablesPanel } from '../components/VariablesPanel';
import { StatusHistory, type StatusEntry } from '../components/StatusHistory';
import { ValidateProjectResults } from '../components/ValidateProject';
import type { FileKind, ProjectProblem, Usage } from '@saral/model';
import { DataFileViewer } from '../components/DataFileViewer';
import { PageObjectEditor } from '../components/PageObjectEditor';
import { UsageList } from '../components/MetadataExplorer';
import { PlanEditor } from '../components/PlanEditor';
import { GitPanel } from '../components/GitPanel';
import { Icon } from '../components/ui/Icon';
import { LogoMark } from '../components/ui/LogoMark';
import { ThemeSwitch } from '../components/ui/ThemeSwitch';
import { ToolbarPopover } from '../components/ui/ToolbarPopover';
import { RecorderMenu } from '../components/recorder/RecorderMenu';
import { ProxyDialog } from '../components/ProxyDialog';
import { BrowserPermissionsDialog } from '../components/BrowserPermissionsDialog';
import { EvidenceDialog } from '../components/EvidenceFields';
import {
  RunOptionsFields,
  togglesEvidence,
  togglesSet,
  type RunToggles,
} from '../components/RunOptions';
import type { GitFileStatus, GitStatusDto, HelpAction } from '../../../shared/ipc';

interface Props {
  project: ProjectSnapshot;
  onClose: () => void;
  onReload: (p: ProjectSnapshot) => void;
  /** A Help menu item was chosen. */
  onHelp?: (a: HelpAction) => void;
  /** Open the New Test dialog with these values (*Record your first test*); once per object. */
  newTestPreset?: NewTestPreset | null;
}

const CONNECTIONS = '::connections';
const METADATA_EXPLORER = '::metadata-explorer';
const GIT = '::git';
const BROWSERS: { id: BrowserChoice | ''; label: string }[] = [
  { id: '', label: 'Project browser' },
  { id: 'chromium', label: 'Chromium' },
  { id: 'chrome', label: 'Chrome' },
  { id: 'edge', label: 'Edge' },
  { id: 'firefox', label: 'Firefox' },
];

/** Per-project settings kept on this computer (explorer filter, run target). */
function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (next: T) => {
    setV(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // storage full or blocked: keep the value for this session only
    }
  };
  return [v, set];
}

export function Workspace({ project, onClose, onReload, onHelp, newTestPreset }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [newTest, setNewTest] = useState(false);
  /** Values the New Test dialog opens with (Setup guide, *Record your first test*). */
  const [newTestInitial, setNewTestInitial] = useState<NewTestPreset | undefined>(undefined);
  // A new preset (by identity) opens the dialog once.
  const [seenPreset, setSeenPreset] = useState<NewTestPreset | null>(null);
  if (newTestPreset && newTestPreset !== seenPreset) {
    setSeenPreset(newTestPreset);
    setNewTestInitial(newTestPreset);
    setNewTest(true);
  }
  const [builder, setBuilder] = useState<BuilderStateDto | null>(null);
  const [draft, setDraft] = useState<DraftStep | null>(null);
  const [draftSeq, setDraftSeq] = useState(0);
  /** Validate Project: shown while `validating`; null problems = still checking. */
  const [validating, setValidating] = useState(false);
  const [problems, setProblems] = useState<ProjectProblem[] | null>(null);
  /** Bumped after each Add / Save so the Variables panel refreshes. */
  const [varsSeq, setVarsSeq] = useState(0);
  /** Re-run Step: an existing step loaded into the side panel (a new draft replaces it). */
  const [rerun, setRerun] = useState<ExistingStep | null>(null);
  const [selection, setSelection] = useState<TreeSelection>(EMPTY_SELECTION);
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  /** Tests with autosaved edits from an earlier session (e.g. a crash). */
  const [recovered, setRecovered] = useState<string[]>([]);
  const [recoveredNotice, setRecoveredNotice] = useState(true);
  const [closing, setClosing] = useState<string[] | null>(null);
  const [connections, setConnections] = useState<string[]>([]);
  const [connectionsLoaded, setConnectionsLoaded] = useState(false);
  const [launchConn, setLaunchConn] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  // Report a problem lists the last messages of the session.
  useEffect(() => {
    if (message) logMessage(message.text, message.error === true);
  }, [message]);
  const [proposals, setProposals] = useState<NavProposal[]>([]);
  /** Saral Recorder status history (newest last); refusals carry the field. */
  const [statusLog, setStatusLog] = useState<StatusEntry[]>([]);
  const [offers, setOffers] = useState<SaveOffer[]>([]);
  /** Find Usages of a Reusable test or a data file (project explorer). */
  const [usages, setUsages] = useState<{ title: string; list: Usage[] | null } | null>(null);
  // ---- Run view, Run target, debugger --------------------------------------------------------
  const [runs, setRuns] = useState<RunState[]>([]);
  const [activeRun, setActiveRun] = useState('history');
  const [showRuns, setShowRuns] = useState(false);
  const [environments, setEnvironments] = useState<string[]>([]);
  const [runEnv, setRunEnv] = useStored<string>(`saral.runEnv.${project.root}`, '');
  // Run options (this session's runs only): Screenshots on failure, Video, Trace.
  const [runToggles, setRunToggles] = useState<RunToggles>({});
  const [showEvidence, setShowEvidence] = useState(false);
  const [runBrowser, setRunBrowser] = useStored<BrowserChoice | ''>(
    `saral.runBrowser.${project.root}`,
    '',
  );
  /** Breakpoints per test file (kept while Studio is open). */
  const [breakpoints, setBreakpoints] = useState<Record<string, string[]>>({});
  // ---- Editor tabs, split, explorer filter ----------------------------------------------------
  const [tabs, setTabs] = useState<string[]>([]);
  const [split, setSplit] = useState<string | null>(null);
  const [recentFiles, setRecentFiles] = useStored<string[]>(`saral.recent.${project.root}`, []);
  const [favourites, setFavourites] = useStored<string[]>(`saral.fav.${project.root}`, []);
  const dataFiles = project.files.filter((f) => f.kind === 'data').map((f) => f.path);
  const testFiles = project.files.filter((f) => f.kind === 'test').map((f) => f.path);
  // ---- Git panel, Proxy profiles, New test plan, web recording ---------------------------------
  const [gitFiles, setGitFiles] = useState<ReadonlyMap<string, GitFileStatus['status']>>(new Map());
  const [showProxies, setShowProxies] = useState(false);
  const [showPermissions, setShowPermissions] = useState(false);
  const [newPlan, setNewPlan] = useState<string | null>(null);
  const [webUrl, setWebUrl] = useState('');
  /** Launch the Saral Recorder docked beside its browser (kept on this computer). */
  const [dockedPref, setDockedPref] = useStored<boolean>('saral.recorderDocked', true);
  const docked = !!builder?.docked;
  const applyGit = (s: GitStatusDto) =>
    setGitFiles(new Map(s.files.map((f) => [f.path, f.status])));
  const kind = project.files.find((f) => f.path === selected)?.kind;
  const stepId = selection.focus;

  // Unsaved tests (explorer marker, close-project guard).
  useEffect(() => {
    void window.saral.docDirty(project.root).then((rels) => setDirty(new Set(rels)));
    return window.saral.onDocEvent((e) => {
      if (e.root !== project.root) return;
      setDirty((d) => {
        if (d.has(e.relPath) === e.state.dirty) return d;
        const next = new Set(d);
        if (e.state.dirty) next.add(e.relPath);
        else next.delete(e.relPath);
        return next;
      });
    });
  }, [project.root]);

  const refreshRecovered = () =>
    Promise.resolve()
      .then(() => window.saral.docDrafts(project.root))
      .then((ds) => setRecovered(ds.map((d) => d.relPath)))
      .catch(() => setRecovered([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per project
  useEffect(() => void refreshRecovered(), [project.root]);

  useEffect(() => {
    void window.saral.builderState().then((s) => s?.root === project.root && setBuilder(s));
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
          setRerun(null);
          setProposals([]);
          setOffers([]);
          if (e.reason === 'browser')
            setMessage({
              text: 'The Saral Recorder stopped: its browser was closed. Recorded steps are in the test; use Continue recording to go on.',
            });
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
  }, [project.root]);

  useEffect(() => {
    window.saral
      .listConnections(project.root)
      .then((cs) => {
        const names = cs.map((c) => c.connection.name);
        setConnections(names);
        setLaunchConn((c) => c || names[0] || '');
      })
      .catch(() => setConnections([]))
      .finally(() => setConnectionsLoaded(true));
  }, [project.root, project.files]);

  useEffect(
    () =>
      window.saral.onRunEvent((e) =>
        setRuns((rs) => rs.map((r) => (r.info.runId === e.runId ? reduceRun(r, e) : r))),
      ),
    [],
  );
  useEffect(() => {
    window.saral.gitStatus(project.root).then(applyGit, () => setGitFiles(new Map()));
  }, [project.root, project.files]);
  useEffect(() => {
    window.saral
      .listEnvironments(project.root)
      .then((es) => setEnvironments(es.map((e) => e.environment.name)))
      .catch(() => setEnvironments([]));
  }, [project.root]);

  const addRun = (info: RunInfoDto) => {
    setRuns((rs) => [...rs, newRun(info)]);
    setActiveRun(info.runId);
    setShowRuns(true);
  };
  const startRun = async (tests: string[], title: string, debug = false) => {
    try {
      const bps = debug ? tests.flatMap((t) => breakpoints[t] ?? []) : [];
      addRun(
        await window.saral.runStart(project.root, {
          tests,
          title,
          environment: runEnv || null,
          ...(runBrowser ? { browser: runBrowser } : {}),
          debug,
          breakpoints: bps,
          pauseOnFailure: false,
          evidence: togglesEvidence(runToggles),
        }),
      );
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };
  /** Run plan: the Run target's environment / browser override the plan only when picked. */
  const runPlan = async (plan: string) => {
    try {
      addRun(
        await window.saral.runPlan(project.root, {
          plan,
          environment: runEnv || null,
          ...(runBrowser ? { browser: runBrowser } : {}),
          evidence: togglesEvidence(runToggles),
        }),
      );
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };
  const createPlan = async (name: string) => {
    try {
      const rel = await window.saral.createPlan(project.root, name);
      setNewPlan(null);
      await reload();
      selectFile(rel);
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };
  const runFolder = async (folder: string) => {
    const tests = await window.saral.runTestsIn(project.root, folder);
    await startRun(tests, `${folder}/`);
  };
  /** A debug run that is paused in `path` (its paused step is highlighted in the editor). */
  const pausedIn = (path: string) =>
    runs.find((r) => r.paused && r.tests[r.current]?.file === path) ?? null;
  const toggleBreakpoint = (path: string, id: string) => {
    const cur = new Set(breakpoints[path] ?? []);
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    const next = { ...breakpoints, [path]: [...cur] };
    setBreakpoints(next);
    // Live debug runs pick up the change.
    for (const r of runs)
      if (r.info.debug && r.state !== 'done' && r.state !== 'error')
        void window.saral.runDebug(r.info.runId, {
          kind: 'breakpoints',
          ids: r.info.tests.flatMap((t) => next[t] ?? []),
        });
  };
  const debugProps = (path: string) => {
    const paused = pausedIn(path);
    return {
      breakpoints: new Set(breakpoints[path] ?? []),
      onToggleBreakpoint: (id: string) => toggleBreakpoint(path, id),
      pausedStepId: paused?.paused?.stepId ?? null,
      ...(paused
        ? {
            onRunToHere: (id: string) =>
              void window.saral.runDebug(paused.info.runId, { kind: 'runTo', stepId: id }),
          }
        : {}),
    };
  };

  const reload = () => window.saral.openProject(project.root).then(onReload);

  /** Saral Recorder on a web page: no connection file, an in-memory `Web` connection. */
  const launchWeb = async (url: string, relPath: string) => {
    setMessage({ text: `Launching Saral Recorder on ${url}…` });
    try {
      setBuilder(await window.saral.launchWebRecorder(project.root, url, relPath));
      setMessage(null);
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };

  /**
   * Continue recording (M12a-3): the Saral Recorder on an existing test, on the connection of its
   * UI Connect step, with its first UI Navigate steps replayed so the browser opens where the test
   * starts. New steps go after the selected step.
   */
  const continueRecording = async (relPath: string) => {
    if (builder) {
      setMessage({ text: 'The Saral Recorder is already running: close it first.', error: true });
      return;
    }
    const test = await window.saral.docOpen(project.root, relPath).catch(() => null);
    const steps = test && test.ok ? test.state.test.steps : [];
    // UI Connect's connection, else the first UI step that names one, else the toolbar's.
    const named = (s: (typeof steps)[number]) =>
      'connection' in s && typeof s.connection === 'string' ? s.connection : '';
    const connect = steps.find((s) => s.type === 'ui.connect');
    const conn = (connect ? named(connect) : '') || steps.map(named).find(Boolean) || launchConn;
    if (!conn) {
      setMessage({ text: 'Add a connection first (Connections).', error: true });
      return;
    }
    const focus = selected === relPath ? selection.focus : null;
    await launch(conn, relPath, { docked: dockedPref, autoNav: dockedPref, replay: true });
    if (focus) void window.saral.builderSetCursor(focus).catch(() => undefined);
  };

  const launch = async (conn: string, relPath: string, opts: BuilderLaunchOptions = {}) => {
    setMessage({ text: `Launching Saral Recorder on ${conn}…` });
    try {
      setBuilder(await window.saral.launchBuilder(project.root, conn, relPath, opts));
      setMessage(null);
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };

  const select = (s: TreeSelection) => {
    setSelection(s);
    if (builder) void window.saral.builderSetCursor(s.focus);
  };
  const selectStep = (id: string | null) => select(single(id));

  const closeProject = async () => {
    const rels = await window.saral.docDirty(project.root);
    if (rels.length > 0) setClosing(rels);
    else onClose();
  };
  const finishClose = async (saveAll: boolean) => {
    try {
      if (saveAll) for (const rel of closing ?? []) await window.saral.docSave(project.root, rel);
      else await window.saral.docDiscard(project.root, null);
      setClosing(null);
      onClose();
    } catch (e) {
      setClosing(null);
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };

  const selectFile = (path: string | null) => {
    setSelected(path);
    setSelection(EMPTY_SELECTION);
    if (path && !path.startsWith('::')) {
      setTabs((ts) => (ts.includes(path) ? ts : [...ts, path]));
      setRecentFiles([path, ...recentFiles.filter((p) => p !== path)].slice(0, 15));
    }
    // Keep the Builder pointed at the test the user is looking at.
    if (builder && path && project.files.find((f) => f.path === path)?.kind === 'test')
      void window.saral.builderSetTest(path).then(setBuilder);
  };
  const findFileUsages = (path: string, k: FileKind) => {
    setUsages({ title: path, list: null });
    window.saral
      .findUsages(
        project.root,
        k === 'data'
          ? { kind: 'dataFile', path }
          : k === 'pageObject'
            ? { kind: 'pageObject', path }
            : { kind: 'reusableTest', path },
      )
      .then(
        (list) => setUsages({ title: path, list }),
        (e: unknown) => {
          setUsages(null);
          setMessage({ text: String(e), error: true });
        },
      );
  };
  const validateProject = () => {
    setProblems(null);
    setValidating(true);
    window.saral
      .validateProject(project.root)
      .then(setProblems)
      .catch((e: unknown) => {
        setValidating(false);
        setMessage({ text: String(e), error: true });
      });
  };

  /** Find Usages: open the file, with the step selected in a test. */
  const openStep = (path: string, stepId: string | null) => {
    if (path !== selected) selectFile(path);
    if (stepId) select(single(stepId));
  };

  return (
    <div className={`workspace${builder && !docked ? ' with-builder' : ''}`}>
      <header className="app-toolbar">
        <span className="toolbar-brand" title={project.root}>
          <LogoMark size={22} />
          <strong className="truncate">{project.name}</strong>
        </span>
        <span className="toolbar-group" role="group" aria-label="Run">
          <button onClick={() => setNewTest(true)}>
            <Icon name="newTest" />
            New Test
          </button>
          <span className="run-target" role="group" aria-label="Run target">
            <select
              aria-label="Run environment"
              value={runEnv}
              onChange={(e) => setRunEnv(e.target.value)}
            >
              <option value="">Default environment</option>
              {environments.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <select
              aria-label="Run browser"
              value={runBrowser}
              onChange={(e) => setRunBrowser(e.target.value as BrowserChoice | '')}
            >
              {BROWSERS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            <ToolbarPopover
              label="Run options"
              text={
                togglesSet(runToggles) ? `Run options (${togglesSet(runToggles)})` : 'Run options'
              }
            >
              <RunOptionsFields value={runToggles} onChange={setRunToggles} />
            </ToolbarPopover>
          </span>
          {kind === 'test' && selected && (
            <>
              <button className="primary" onClick={() => void startRun([selected], selected)}>
                <Icon name="run" />
                Run
              </button>
              <button onClick={() => void startRun([selected], selected, true)}>
                <Icon name="debug" />
                Debug
              </button>
            </>
          )}
          {kind === 'plan' && selected && (
            <button onClick={() => void runPlan(selected)}>Run plan</button>
          )}
          <button aria-pressed={showRuns} onClick={() => setShowRuns(!showRuns)}>
            <Icon name="runs" />
            Runs
          </button>
        </span>
        {kind === 'test' && selected && !builder && (
          <span className="toolbar-group" role="group" aria-label="Record">
            <button
              title="Open this test in the Saral Recorder on its start page and add steps"
              onClick={() => void continueRecording(selected)}
            >
              Continue recording
            </button>
            <ToolbarPopover label="Record options" text="Record…">
              <label>
                Connection
                <select
                  aria-label="Saral Recorder connection"
                  value={launchConn}
                  onChange={(e) => setLaunchConn(e.target.value)}
                >
                  {connections.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="check" title="Browser on the left, Recorder window on the right">
                <input
                  type="checkbox"
                  checked={dockedPref}
                  onChange={(e) => setDockedPref(e.target.checked)}
                />{' '}
                Docked
              </label>
              <button
                disabled={!launchConn}
                onClick={() =>
                  void launch(launchConn, selected, { docked: dockedPref, autoNav: dockedPref })
                }
              >
                Launch Saral Recorder
              </button>
              <hr />
              <label>
                Web page
                <input
                  aria-label="Web address to record"
                  placeholder="https://… (no connection)"
                  value={webUrl}
                  onChange={(e) => setWebUrl(e.target.value)}
                />
              </label>
              <button
                disabled={!/^https?:\/\/\S+/i.test(webUrl.trim())}
                title="Saral Recorder on a web page, without a connection"
                onClick={() => void launchWeb(webUrl.trim(), selected)}
              >
                Record web page
              </button>
            </ToolbarPopover>
          </span>
        )}
        {builder && !docked && (
          <button
            title="Browser on the left, Recorder window on the right"
            onClick={() =>
              void window.saral
                .dockRecorder()
                .then(setBuilder)
                .catch((e: unknown) => setMessage({ text: String(e), error: true }))
            }
          >
            Dock Recorder
          </button>
        )}
        <span className="spacer" />
        <span className="toolbar-group" role="group" aria-label="Tools">
          <button onClick={() => setSelected(CONNECTIONS)}>Connections</button>
          <button onClick={() => setSelected(METADATA_EXPLORER)}>Metadata Explorer</button>
          <button onClick={() => setSelected(GIT)}>Git</button>
          <RecorderMenu
            label="Project menu"
            title="Proxy profiles, Browser permissions, Evidence, Validate Project, Reload, Close project"
            entries={[
              {
                kind: 'item',
                label: 'Proxy profiles…',
                title: 'Proxy profiles for browsers and API calls',
                onSelect: () => setShowProxies(true),
              },
              {
                kind: 'item',
                label: 'Browser permissions…',
                title: 'Notifications, location, clipboard, camera and microphone in test browsers',
                onSelect: () => setShowPermissions(true),
              },
              {
                kind: 'item',
                label: 'Evidence…',
                title: 'Screenshots, video and trace for every test of the project',
                onSelect: () => setShowEvidence(true),
              },
              {
                kind: 'item',
                label: 'Validate Project',
                title: 'Check every project file for schema and reference problems',
                onSelect: validateProject,
              },
              { kind: 'separator' },
              {
                kind: 'item',
                label: 'Reload',
                title: 'Read the project from disk again',
                onSelect: () => void reload(),
              },
              {
                kind: 'item',
                label: 'Close project',
                title: 'Close this project (asks about unsaved changes)',
                onSelect: () => void closeProject(),
              },
            ]}
          />
          <ThemeSwitch />
          {onHelp && <HelpMenu onSelect={onHelp} />}
        </span>
      </header>
      <aside>
        <ProjectExplorer
          files={project.files}
          selected={selected}
          onSelect={selectFile}
          dirty={dirty}
          recovered={new Set(recovered)}
          onFindUsages={findFileUsages}
          onRun={(tests, title) => void startRun(tests, title)}
          onRunFolder={(f) => void runFolder(f)}
          onContinueRecording={(p) => void continueRecording(p)}
          onRunPlan={(p) => void runPlan(p)}
          onNewPlan={() => setNewPlan('')}
          gitStatus={gitFiles}
          recent={recentFiles}
          favourites={new Set(favourites)}
          onToggleFavourite={(p) =>
            setFavourites(
              favourites.includes(p) ? favourites.filter((x) => x !== p) : [...favourites, p],
            )
          }
        />
      </aside>
      <div className="main-col">
        <div className="editor-row">
          <section className={`editor${split ? ' split' : ''}`}>
            {tabs.length > 0 && (
              <div className="editor-tabs" role="tablist" aria-label="Open files">
                {tabs.map((t) => (
                  <span key={t} className="editor-tab">
                    <button
                      role="tab"
                      aria-selected={t === selected}
                      title={t}
                      onClick={() => selectFile(t)}
                    >
                      {t.split('/').pop()}
                      {dirty.has(t) ? ' ●' : ''}
                    </button>
                    <button
                      aria-label="Close tab"
                      title={`Close ${t}`}
                      onClick={() => {
                        const rest = tabs.filter((x) => x !== t);
                        setTabs(rest);
                        if (split === t) setSplit(null);
                        if (selected === t) {
                          setSelected(rest.at(-1) ?? null);
                          setSelection(EMPTY_SELECTION);
                        }
                      }}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <span className="spacer" />
                {split ? (
                  <button onClick={() => setSplit(null)}>Close split</button>
                ) : (
                  <button
                    disabled={tabs.length < 2 || !selected}
                    title="Show another open file beside this one"
                    onClick={() => setSplit(tabs.find((t) => t !== selected) ?? null)}
                  >
                    Split right
                  </button>
                )}
              </div>
            )}
            {connectionsLoaded &&
              connections.length === 0 &&
              selected &&
              selected !== CONNECTIONS && (
                <div className="connect-prompt" role="note" aria-label="No connection">
                  <span>Connect this project to a Salesforce org to record and run tests.</span>
                  <button className="primary" onClick={() => setSelected(CONNECTIONS)}>
                    Connect to Salesforce
                  </button>
                </div>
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
            {recoveredNotice && recovered.length > 0 && (
              <div className="draft-banner" role="status" aria-label="Recovered changes">
                <span>
                  Unsaved changes were recovered for {recovered.length} test
                  {recovered.length === 1 ? '' : 's'}: {recovered.join(', ')}. Open a test to
                  restore or discard them.
                </span>
                <button onClick={() => setRecoveredNotice(false)}>Dismiss</button>
              </div>
            )}
            {newTest ? (
              <NewTestDialog
                root={project.root}
                initial={newTestInitial}
                onCancel={() => {
                  setNewTest(false);
                  setNewTestInitial(undefined);
                }}
                onConnect={() => {
                  setNewTest(false);
                  setNewTestInitial(undefined);
                  setSelected(CONNECTIONS);
                }}
                onCreated={(rel, l) => {
                  setNewTest(false);
                  setNewTestInitial(undefined);
                  void reload().then(() => {
                    selectFile(rel);
                    if (l) {
                      const { connection, ...opts } = l;
                      void launch(connection, rel, opts);
                    }
                  });
                }}
              />
            ) : selected === CONNECTIONS ? (
              <ConnectionsPanel
                root={project.root}
                onFilesChanged={() => void reload()}
                onOpenStep={openStep}
              />
            ) : selected === GIT ? (
              <GitPanel
                root={project.root}
                onStatus={applyGit}
                onFilesChanged={() => void reload()}
              />
            ) : selected && kind === 'plan' ? (
              <PlanEditor
                key={selected}
                root={project.root}
                path={selected}
                tests={testFiles}
                environments={environments}
                onRun={(p) => void runPlan(p)}
              />
            ) : selected === METADATA_EXPLORER ? (
              <MetadataExplorer root={project.root} onOpenStep={openStep} />
            ) : selected && kind === 'test' ? (
              <TestViewer
                key={selected}
                root={project.root}
                path={selected}
                recording={builder?.relPath === selected}
                selection={selection}
                onSelection={select}
                onDraftResolved={() => void refreshRecovered()}
                onOpenStep={openStep}
                dataFiles={dataFiles}
                onRerunStep={(x) => {
                  setRerun(x);
                  setDraftSeq((n) => n + 1);
                }}
                debug={debugProps(selected)}
              />
            ) : selected && kind === 'data' ? (
              <DataFileViewer
                key={selected}
                root={project.root}
                path={selected}
                onFindUsages={() => findFileUsages(selected, 'data')}
              />
            ) : selected && kind === 'pageObject' ? (
              <PageObjectEditor
                key={selected}
                root={project.root}
                path={selected}
                onFindUsages={(path, element) => {
                  const title = element ? `${path} · ${element}` : path;
                  setUsages({ title, list: null });
                  window.saral
                    .findUsages(project.root, {
                      kind: 'pageObject',
                      path,
                      ...(element ? { element } : {}),
                    })
                    .then(
                      (list) => setUsages({ title, list }),
                      (e: unknown) => {
                        setUsages(null);
                        setMessage({ text: String(e), error: true });
                      },
                    );
                }}
                onRenamed={(path, tests) => {
                  void reload().then(() => {
                    if (path !== selected) selectFile(path);
                  });
                  setMessage({
                    text: `Page object ${path}: ${tests.length} test${tests.length === 1 ? '' : 's'} updated`,
                  });
                }}
              />
            ) : selected ? (
              <p className="muted">
                {selected} — viewer for this file type comes in a later milestone.
              </p>
            ) : connectionsLoaded && connections.length === 0 ? (
              <EmptyState
                title="No connection yet"
                label="No connection"
                action="Connect to Salesforce"
                onAction={() => setSelected(CONNECTIONS)}
              >
                Connect this project to a Salesforce org to record and run tests.
              </EmptyState>
            ) : testFiles.length === 0 ? (
              <EmptyState
                title="No tests yet"
                action="Record your first test"
                onAction={() => {
                  setNewTestInitial({ ...FIRST_TEST_PRESET, connection: connections[0] ?? '' });
                  setNewTest(true);
                }}
              >
                Record a test of a new Lead in the Sales app: the browser opens on the form and you
                add a step by right-clicking a field.
              </EmptyState>
            ) : (
              <p className="muted">Select a test in the explorer.</p>
            )}
            {closing && (
              <div className="dialog-backdrop">
                <div className="dialog" role="dialog" aria-label="Unsaved changes">
                  <strong>
                    Save changes to {closing.length} test{closing.length === 1 ? '' : 's'}?
                  </strong>
                  <ul>
                    {closing.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                  <div className="dialog-buttons">
                    <button onClick={() => setClosing(null)}>Cancel</button>
                    <button onClick={() => void finishClose(false)}>Discard</button>
                    <button onClick={() => void finishClose(true)}>Save all</button>
                  </div>
                </div>
              </div>
            )}
            {newPlan !== null && (
              <div className="dialog-backdrop">
                <form
                  className="dialog"
                  role="dialog"
                  aria-label="New test plan"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void createPlan(newPlan);
                  }}
                >
                  <label>
                    Plan name{' '}
                    <input
                      aria-label="Plan name"
                      placeholder="regression"
                      value={newPlan}
                      onChange={(e) => setNewPlan(e.target.value)}
                    />
                  </label>
                  <div className="dialog-buttons">
                    <button type="button" onClick={() => setNewPlan(null)}>
                      Cancel
                    </button>
                    <button type="submit" disabled={!newPlan.trim()}>
                      Create
                    </button>
                  </div>
                </form>
              </div>
            )}
            {showProxies && (
              <ProxyDialog root={project.root} onClose={() => setShowProxies(false)} />
            )}
            {showPermissions && (
              <BrowserPermissionsDialog
                root={project.root}
                onClose={() => setShowPermissions(false)}
              />
            )}
            {showEvidence && (
              <EvidenceDialog root={project.root} onClose={() => setShowEvidence(false)} />
            )}
            {usages && (
              <UsageList
                title={usages.title}
                list={usages.list}
                onClose={() => setUsages(null)}
                onOpen={openStep}
              />
            )}
            {validating && (
              <ValidateProjectResults
                problems={problems}
                onOpen={openStep}
                onClose={() => setValidating(false)}
              />
            )}
            {project.errors.length > 0 && (
              <ErrorList title="Project problems" errors={project.errors} />
            )}
          </section>
          {split && (
            <section className="editor split-pane" aria-label="Split editor">
              <div className="editor-tabs">
                <select
                  aria-label="File in split editor"
                  value={split}
                  onChange={(e) => setSplit(e.target.value)}
                >
                  {tabs.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              {project.files.find((f) => f.path === split)?.kind === 'test' ? (
                <TestViewer
                  key={`split:${split}`}
                  root={project.root}
                  path={split}
                  onOpenStep={openStep}
                  dataFiles={dataFiles}
                  debug={debugProps(split)}
                />
              ) : project.files.find((f) => f.path === split)?.kind === 'data' ? (
                <DataFileViewer key={`split:${split}`} root={project.root} path={split} />
              ) : (
                <p className="muted">{split}: no viewer for this file type yet.</p>
              )}
            </section>
          )}
        </div>
        {showRuns && (
          <RunPanel
            root={project.root}
            runs={runs}
            active={activeRun}
            onActive={setActiveRun}
            onCloseRun={(id) => {
              setRuns((rs) => rs.filter((r) => r.info.runId !== id));
              if (activeRun === id) setActiveRun('history');
            }}
            onRerun={addRun}
            onHide={() => setShowRuns(false)}
            onOpenStep={openStep}
            emptyAction={
              kind === 'test' && selected
                ? { label: 'Run this test', run: () => void startRun([selected], selected) }
                : testFiles[0]
                  ? { label: 'Open a test', run: () => selectFile(testFiles[0] ?? '') }
                  : { label: 'New Test', run: () => setNewTest(true) }
            }
          />
        )}
      </div>
      {builder && docked && (
        <div className="docked-banner" role="status" aria-label="Docked Recorder">
          <span>
            The Saral Recorder is docked beside its browser ({builder.connection} ·{' '}
            {builder.relPath}).
          </span>
          <button onClick={() => void window.saral.dockRecorder()}>Show Recorder</button>
          <button
            onClick={() => void window.saral.undockRecorder().then((st) => st && setBuilder(st))}
          >
            Undock
          </button>
        </div>
      )}
      {builder && !docked && (
        <BuilderPanel
          key={draftSeq}
          builder={builder}
          draft={rerun ? null : draft}
          existing={rerun}
          onCancelExisting={() => {
            setRerun(null);
            setDraftSeq((n) => n + 1);
          }}
          selectedStepId={builder.relPath === selected ? stepId : null}
          onAdded={(_test, id) => {
            selectStep(id);
            setVarsSeq((n) => n + 1);
          }}
          recording={
            <>
              <BuilderRecording
                builder={builder}
                proposals={proposals}
                offers={offers}
                selectedStepId={builder.relPath === selected ? stepId : null}
                onBuilder={setBuilder}
                onDismissProposal={(id) => setProposals((ps) => ps.filter((p) => p.id !== id))}
                onDismissOffer={(id) => setOffers((os) => os.filter((o) => o.stepId !== id))}
                onAdded={(_test, id) => {
                  selectStep(id);
                  setVarsSeq((n) => n + 1);
                }}
              />
              <VariablesPanel refreshKey={varsSeq} />
              <StatusHistory entries={statusLog} />
            </>
          }
          onClose={() =>
            void window.saral
              .confirmCloseRecorder()
              .then((ok) => (ok ? window.saral.closeBuilder().then(() => true) : false))
              .then((closed) => {
                if (!closed) return;
                setBuilder(null);
                setDraft(null);
                setRerun(null);
                setProposals([]);
                setOffers([]);
              })
          }
        />
      )}
    </div>
  );
}
