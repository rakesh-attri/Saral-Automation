import { useState } from 'react';
import type { ProjectSnapshot } from '../../shared/ipc';
import { Welcome } from './screens/Welcome';
import { Workspace } from './screens/Workspace';
import { RecorderApp } from './recorder/RecorderApp';
import './styles.css';

export function App() {
  const [project, setProject] = useState<ProjectSnapshot | null>(null);
  // The Docked Recorder window loads the same renderer at #recorder.
  if (window.location.hash === '#recorder') return <RecorderApp />;
  return project ? (
    <Workspace project={project} onClose={() => setProject(null)} onReload={setProject} />
  ) : (
    <Welcome onOpened={setProject} />
  );
}
