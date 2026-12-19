import { LogoMark } from '../components/ui/LogoMark';
import { useEffect, useState, type FormEvent } from 'react';
import type { AppInfo, HelpAction, ProjectSnapshot } from '../../../shared/ipc';
import { HelpMenu } from '../components/HelpMenu';
import { CloneForm } from '../components/GitPanel';
import { GettingStarted } from '../components/GettingStarted';

interface Props {
  onOpened: (p: ProjectSnapshot) => void;
  /** A Help menu item was chosen (*Setup guide…* opens the guide). */
  onHelp?: (a: HelpAction) => void;
}

export function Welcome({ onOpened, onHelp }: Props) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.saral
      .getAppInfo()
      .then(setInfo)
      .catch((e: unknown) => setError(String(e)));
    window.saral
      .recentProjects()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);

  const run = (p: Promise<ProjectSnapshot | null>) => {
    setError(null);
    p.then((s) => s && onOpened(s)).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  };

  const create = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) run(window.saral.pickAndCreateProject(name));
  };

  return (
    <main className="welcome">
      <header className="welcome-header">
        <h1 className="brand-title">
          <LogoMark size={36} />
          SaralAutomation Studio
        </h1>
        {onHelp && <HelpMenu onSelect={onHelp} />}
      </header>
      {info && (
        <p className="muted" data-testid="app-info">
          v{info.version} · Electron {info.versions.electron} · {info.platform}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <GettingStarted />
      {onHelp && (
        <p>
          <button className="primary" onClick={() => onHelp('setupGuide')}>
            Start the Setup guide
          </button>{' '}
          <span className="muted">Five minutes from a new project to your first test.</span>
        </p>
      )}
      <section>
        <h2>New project</h2>
        <form onSubmit={create}>
          <input
            aria-label="Project name"
            placeholder="Project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" disabled={!name.trim()}>
            Create…
          </button>
        </form>
      </section>
      <section>
        <h2>Open project</h2>
        <button onClick={() => run(window.saral.pickAndOpenProject())}>Open folder…</button>
        {recent.length > 0 && (
          <ul className="recent" aria-label="Recent projects">
            {recent.map((r) => (
              <li key={r}>
                <button className="link" onClick={() => run(window.saral.openProject(r))}>
                  {r}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2>Clone project</h2>
        <CloneForm onOpened={(s) => s && onOpened(s)} />
      </section>
    </main>
  );
}
