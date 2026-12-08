import { useState } from 'react';
import type { ProjectSnapshot } from '../../shared/ipc';
import { Welcome } from './screens/Welcome';
import { Workspace } from './screens/Workspace';
import './styles.css';

export function App() {
  const [project, setProject] = useState<ProjectSnapshot | null>(null);
  return project ? (
    <Workspace project={project} onClose={() => setProject(null)} onReload={setProject} />
  ) : (
    <Welcome onOpened={setProject} />
  );
}
