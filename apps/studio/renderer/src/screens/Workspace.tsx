import { useEffect, useState } from 'react';
import type { DraftStep } from '@saral/recorder';
import type { BuilderStateDto, ProjectSnapshot } from '../../../shared/ipc';
import { ProjectExplorer } from '../components/ProjectExplorer';
import { TestViewer } from '../components/TestViewer';
import { ErrorList } from '../components/ErrorList';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { OrgBrowser } from '../components/OrgBrowser';
import { BuilderPanel } from '../components/BuilderPanel';
import { BuilderRecording, MAX_PROPOSALS, type SaveOffer } from '../components/BuilderRecording';
import type { NavProposal } from '@saral/recorder/navigation';
import { NewTestDialog } from '../components/NewTestDialog';

interface Props {
  project: ProjectSnapshot;
  onClose: () => void;
  onReload: (p: ProjectSnapshot) => void;
}

const CONNECTIONS = '::connections';
const ORG_BROWSER = '::org-browser';

export function Workspace({ project, onClose, onReload }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [newTest, setNewTest] = useState(false);
  const [builder, setBuilder] = useState<BuilderStateDto | null>(null);
  const [draft, setDraft] = useState<DraftStep | null>(null);
  const [draftSeq, setDraftSeq] = useState(0);
  const [stepId, setStepId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [connections, setConnections] = useState<string[]>([]);
  const [launchConn, setLaunchConn] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [proposals, setProposals] = useState<NavProposal[]>([]);
  const [offers, setOffers] = useState<SaveOffer[]>([]);
  const kind = project.files.find((f) => f.path === selected)?.kind;

  useEffect(() => {
    void window.saral.builderState().then((s) => s?.root === project.root && setBuilder(s));
    return window.saral.onBuilderEvent((e) => {
      switch (e.kind) {
        case 'draft':
          setDraft(e.draft);
          setDraftSeq((n) => n + 1);
          break;
        case 'closed':
          setBuilder(null);
          setDraft(null);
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
          setStepId(e.stepId);
          setVersion((v) => v + 1);
          setMessage({ text: e.status });
          break;
        case 'testChanged':
          setVersion((v) => v + 1);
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
    setMessage({ text: `Launching Builder on ${conn}…` });
    try {
      setBuilder(await window.saral.launchBuilder(project.root, conn, relPath));
      setMessage(null);
    } catch (e) {
      setMessage({ text: String((e as Error).message ?? e), error: true });
    }
  };

  const selectStep = (id: string | null) => {
    setStepId(id);
    if (builder) void window.saral.builderSetCursor(id);
  };

  const selectFile = (path: string | null) => {
    setSelected(path);
    setStepId(null);
    // Keep the Builder pointed at the test the user is looking at.
    if (builder && path && project.files.find((f) => f.path === path)?.kind === 'test')
      void window.saral.builderSetTest(path).then(setBuilder);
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
              aria-label="Builder connection"
              value={launchConn}
              onChange={(e) => setLaunchConn(e.target.value)}
            >
              {connections.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <button disabled={!launchConn} onClick={() => void launch(launchConn, selected)}>
              Launch Builder
            </button>
          </>
        )}
        <button onClick={() => setSelected(CONNECTIONS)}>Connections</button>
        <button onClick={() => setSelected(ORG_BROWSER)}>Org Browser</button>
        <button onClick={() => void reload()}>Reload</button>
        <button onClick={onClose}>Close project</button>
      </header>
      <aside>
        <ProjectExplorer files={project.files} selected={selected} onSelect={selectFile} />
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
          <ConnectionsPanel root={project.root} onFilesChanged={() => void reload()} />
        ) : selected === ORG_BROWSER ? (
          <OrgBrowser root={project.root} />
        ) : selected && kind === 'test' ? (
          <TestViewer
            key={selected}
            root={project.root}
            path={selected}
            version={version}
            recording={builder?.relPath === selected}
            selectedId={stepId}
            onSelect={selectStep}
          />
        ) : selected ? (
          <p className="muted">
            {selected} — viewer for this file type comes in a later milestone.
          </p>
        ) : (
          <p className="muted">Select a test in the explorer.</p>
        )}
        {project.errors.length > 0 && (
          <ErrorList title="Project problems" errors={project.errors} />
        )}
      </section>
      {builder && (
        <BuilderPanel
          key={draftSeq}
          builder={builder}
          draft={draft}
          selectedStepId={builder.relPath === selected ? stepId : null}
          onAdded={(_test, id) => {
            setStepId(id);
            setVersion((v) => v + 1);
          }}
          recording={
            <BuilderRecording
              builder={builder}
              proposals={proposals}
              offers={offers}
              selectedStepId={builder.relPath === selected ? stepId : null}
              onBuilder={setBuilder}
              onDismissProposal={(id) => setProposals((ps) => ps.filter((p) => p.id !== id))}
              onDismissOffer={(id) => setOffers((os) => os.filter((o) => o.stepId !== id))}
              onAdded={(_test, id) => {
                setStepId(id);
                setVersion((v) => v + 1);
              }}
            />
          }
          onClose={() =>
            void window.saral.closeBuilder().then(() => {
              setBuilder(null);
              setDraft(null);
              setProposals([]);
              setOffers([]);
            })
          }
        />
      )}
    </div>
  );
}
