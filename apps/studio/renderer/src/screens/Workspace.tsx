import { useState } from 'react';
import type { ProjectSnapshot } from '../../../shared/ipc';
import { ProjectExplorer } from '../components/ProjectExplorer';
import { TestViewer } from '../components/TestViewer';
import { ErrorList } from '../components/ErrorList';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { OrgBrowser } from '../components/OrgBrowser';

interface Props {
  project: ProjectSnapshot;
  onClose: () => void;
  onReload: (p: ProjectSnapshot) => void;
}

const CONNECTIONS = '::connections';
const ORG_BROWSER = '::org-browser';

export function Workspace({ project, onClose, onReload }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const kind = project.files.find((f) => f.path === selected)?.kind;
  return (
    <div className="workspace">
      <header>
        <strong>{project.name}</strong>
        <span className="muted">{project.root}</span>
        <span className="spacer" />
        <button onClick={() => setSelected(CONNECTIONS)}>Connections</button>
        <button onClick={() => setSelected(ORG_BROWSER)}>Org Browser</button>
        <button onClick={() => void window.saral.openProject(project.root).then(onReload)}>
          Reload
        </button>
        <button onClick={onClose}>Close project</button>
      </header>
      <aside>
        <ProjectExplorer files={project.files} selected={selected} onSelect={setSelected} />
      </aside>
      <section className="editor">
        {selected === CONNECTIONS ? (
          <ConnectionsPanel
            root={project.root}
            onFilesChanged={() => void window.saral.openProject(project.root).then(onReload)}
          />
        ) : selected === ORG_BROWSER ? (
          <OrgBrowser root={project.root} />
        ) : selected && kind === 'test' ? (
          <TestViewer key={selected} root={project.root} path={selected} />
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
    </div>
  );
}
