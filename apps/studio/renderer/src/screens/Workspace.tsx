import { useEffect, useState } from 'react';
import type { DraftStep } from '@saral/recorder';
import type { BuilderStateDto, ProjectSnapshot } from '../../../shared/ipc';
import { ProjectExplorer } from '../components/ProjectExplorer';
import { TestViewer } from '../components/TestViewer';
import { EMPTY_SELECTION, single, type TreeSelection } from '../components/StepTree';
import { ErrorList } from '../components/ErrorList';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { MetadataExplorer } from '../components/MetadataExplorer';
import { BuilderPanel, type ExistingStep } from '../components/BuilderPanel';
import { BuilderRecording, MAX_PROPOSALS, type SaveOffer } from '../components/BuilderRecording';
import type { NavProposal } from '@saral/recorder/navigation';
import { NewTestDialog } from '../components/NewTestDialog';
import { VariablesPanel } from '../components/VariablesPanel';
import { ValidateProjectResults } from '../components/ValidateProject';
import type { FileKind, ProjectProblem, Usage } from '@saral/model';
import { DataFileViewer } from '../components/DataFileViewer';
import { UsageList } from '../components/MetadataExplorer';

interface Props {
  project: ProjectSnapshot;
  onClose: () => void;
  onReload: (p: ProjectSnapshot) => void;
}

const CONNECTIONS = '::connections';
const METADATA_EXPLORER = '::metadata-explorer';

export function Workspace({ project, onClose, onReload }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [newTest, setNewTest] = useState(false);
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
  const [launchConn, setLaunchConn] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [proposals, setProposals] = useState<NavProposal[]>([]);
  const [offers, setOffers] = useState<SaveOffer[]>([]);
  /** Find Usages of a Reusable test or a data file (project explorer). */
  const [usages, setUsages] = useState<{ title: string; list: Usage[] | null } | null>(null);
  const dataFiles = project.files.filter((f) => f.kind === 'data').map((f) => f.path);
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
        case 'status':
          setMessage({ text: e.message, ...(e.error ? { error: true } : {}) });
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
      .catch(() => setConnections([]));
  }, [project.root]);

  const reload = () => window.saral.openProject(project.root).then(onReload);

  const launch = async (conn: string, relPath: string) => {
    setMessage({ text: `Launching Saral Recorder on ${conn}…` });
    try {
      setBuilder(await window.saral.launchBuilder(project.root, conn, relPath));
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
    // Keep the Builder pointed at the test the user is looking at.
    if (builder && path && project.files.find((f) => f.path === path)?.kind === 'test')
      void window.saral.builderSetTest(path).then(setBuilder);
  };
  const findFileUsages = (path: string, k: FileKind) => {
    setUsages({ title: path, list: null });
    window.saral
      .findUsages(
        project.root,
        k === 'data' ? { kind: 'dataFile', path } : { kind: 'reusableTest', path },
      )
      .then(
        (list) => setUsages({ title: path, list }),
        (e: unknown) => {
          setUsages(null);
          setMessage({ text: String(e), error: true });
        },
      );
  };
  /** Find Usages: open the file, with the step selected in a test. */
  const openStep = (path: string, stepId: string | null) => {
    if (path !== selected) selectFile(path);
    if (stepId) select(single(stepId));
  };

  return (
    <div className={`workspace${builder ? ' with-builder' : ''}`}>
      <header>
        <strong>{project.name}</strong>
        <span className="muted">{project.root}</span>
        <span className="spacer" />
        <button onClick={() => setNewTest(true)}>New Test</button>
        {kind === 'test' && selected && !builder && (
          <>
            <select
              aria-label="Saral Recorder connection"
              value={launchConn}
              onChange={(e) => setLaunchConn(e.target.value)}
            >
              {connections.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <button disabled={!launchConn} onClick={() => void launch(launchConn, selected)}>
              Launch Saral Recorder
            </button>
          </>
        )}
        <button onClick={() => setSelected(CONNECTIONS)}>Connections</button>
        <button onClick={() => setSelected(METADATA_EXPLORER)}>Metadata Explorer</button>
        <button
          onClick={() => {
            setProblems(null);
            setValidating(true);
            window.saral
              .validateProject(project.root)
              .then(setProblems)
              .catch((e: unknown) => {
                setValidating(false);
                setMessage({ text: String(e), error: true });
              });
          }}
        >
          Validate Project
        </button>
        <button onClick={() => void reload()}>Reload</button>
        <button onClick={() => void closeProject()}>Close project</button>
      </header>
      <aside>
        <ProjectExplorer
          files={project.files}
          selected={selected}
          onSelect={selectFile}
          dirty={dirty}
          recovered={new Set(recovered)}
          onFindUsages={findFileUsages}
        />
      </aside>
      <section className="editor">
        {message && (
          <p
            role={message.error ? 'alert' : 'status'}
            className={message.error ? 'error' : 'muted'}
          >
            {message.text}
          </p>
        )}
        {recoveredNotice && recovered.length > 0 && (
          <div className="draft-banner" role="status" aria-label="Recovered changes">
            <span>
              Unsaved changes were recovered for {recovered.length} test
              {recovered.length === 1 ? '' : 's'}: {recovered.join(', ')}. Open a test to restore or
              discard them.
            </span>
            <button onClick={() => setRecoveredNotice(false)}>Dismiss</button>
          </div>
        )}
        {newTest ? (
          <NewTestDialog
            root={project.root}
            onCancel={() => setNewTest(false)}
            onCreated={(rel, l) => {
              setNewTest(false);
              void reload().then(() => {
                selectFile(rel);
                if (l) void launch(l.connection, rel);
              });
            }}
          />
        ) : selected === CONNECTIONS ? (
          <ConnectionsPanel
            root={project.root}
            onFilesChanged={() => void reload()}
            onOpenStep={openStep}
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
          />
        ) : selected && kind === 'data' ? (
          <DataFileViewer
            key={selected}
            root={project.root}
            path={selected}
            onFindUsages={() => findFileUsages(selected, 'data')}
          />
        ) : selected ? (
          <p className="muted">
            {selected} — viewer for this file type comes in a later milestone.
          </p>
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
      {builder && (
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
            </>
          }
          onClose={() =>
            void window.saral.closeBuilder().then(() => {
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
