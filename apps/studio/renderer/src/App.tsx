import { useCallback, useEffect, useState } from 'react';
import type { HelpAction, ProjectSnapshot } from '../../shared/ipc';
import { Welcome } from './screens/Welcome';
import { Workspace } from './screens/Workspace';
import { RecorderApp } from './recorder/RecorderApp';
import { SetupGuide, type GuideResult } from './components/onboarding/SetupGuide';
import { HelpDialogs } from './components/HelpMenu';
import { FIRST_TEST_PRESET, type NewTestPreset } from './components/NewTestDialog';
import './styles.css';

export function App() {
  // The Docked Recorder window loads the same renderer at #recorder.
  if (window.location.hash === '#recorder') return <RecorderApp />;
  return <StudioApp />;
}

function StudioApp() {
  const [project, setProject] = useState<ProjectSnapshot | null>(null);
  /** The Setup guide is open (first run, Help → Setup guide…, Welcome). */
  const [guide, setGuide] = useState(false);
  const [help, setHelp] = useState<HelpAction | null>(null);
  const [preset, setPreset] = useState<NewTestPreset | null>(null);

  useEffect(() => {
    window.saral
      .getOnboarding()
      .then((o) => o.show && setGuide(true))
      .catch(() => undefined);
  }, []);

  const onHelp = useCallback((a: HelpAction) => {
    if (a === 'setupGuide') {
      setHelp(null);
      setGuide(true);
    } else setHelp(a);
  }, []);
  // The native Help menu sends the same actions.
  useEffect(() => window.saral.onHelpEvent(onHelp), [onHelp]);

  const closeGuide = (status: 'done' | 'skipped') => {
    setGuide(false);
    void window.saral.setOnboarding(status).catch(() => undefined);
    // The guide may have added a connection: read the project again so Studio shows it.
    if (project)
      void window.saral
        .openProject(project.root)
        .then(setProject)
        .catch(() => undefined);
  };
  const finish = (r: GuideResult) => {
    if (r.recordFirst) setPreset({ ...FIRST_TEST_PRESET, connection: r.connection });
    closeGuide('done');
  };

  return (
    <>
      {project ? (
        // Hidden, not unmounted, while the Setup guide is open: open tabs and runs stay.
        <div className="workspace-host" hidden={guide}>
          <Workspace
            key={project.root}
            project={project}
            onClose={() => setProject(null)}
            onReload={setProject}
            onHelp={onHelp}
            newTestPreset={preset}
          />
        </div>
      ) : (
        !guide && <Welcome onOpened={setProject} onHelp={onHelp} />
      )}
      {guide && (
        <SetupGuide
          project={project}
          onProject={setProject}
          onFinish={finish}
          onSkip={() => closeGuide('skipped')}
        />
      )}
      <HelpDialogs
        action={help}
        onClose={() => setHelp(null)}
        onSetupGuide={() => onHelp('setupGuide')}
        projectName={project?.name ?? null}
      />
    </>
  );
}
