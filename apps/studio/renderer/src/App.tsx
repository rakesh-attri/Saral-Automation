import { useEffect, useState } from 'react';
import type { AppInfo } from '../../shared/ipc';

export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.saral
      .getAppInfo()
      .then(setInfo)
      .catch((e: unknown) => setError(String(e)));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>SaralAutomation Studio</h1>
      {error && <p role="alert">{error}</p>}
      {info ? (
        <p data-testid="app-info">
          v{info.version} · Electron {info.versions.electron} · {info.platform}
        </p>
      ) : (
        <p>Loading…</p>
      )}
    </main>
  );
}
