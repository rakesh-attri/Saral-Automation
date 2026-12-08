import { useState } from 'react';
import type { ReloadMode } from '@saral/model';
import type { ReloadResultDto } from '../../../shared/ipc';

interface Props {
  root: string;
  conn: string;
  onClose: (result: ReloadResultDto | null) => void;
}

const OPTIONS: { mode: ReloadMode; label: string; hint: string }[] = [
  { mode: 'reconnect', label: 'Reconnect only', hint: 'New session; keep all cached metadata.' },
  {
    mode: 'changed',
    label: 'Refresh changed',
    hint: 'Drop objects, layouts and components modified since the last sync (LastModifiedDate).',
  },
  { mode: 'all', label: 'Refresh all', hint: 'Clear the cache for this org and fetch again.' },
];

export function ReloadCacheDialog({ root, conn, onClose }: Props) {
  const [mode, setMode] = useState<ReloadMode>('changed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReloadResultDto | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await window.saral.reloadMetadata(root, conn, mode));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop">
      <div role="dialog" aria-label="Reload Cache" className="dialog">
        <h3>Reload Cache — {conn}</h3>
        {OPTIONS.map((o) => (
          <label key={o.mode} className="radio">
            <input
              type="radio"
              name="reload-mode"
              checked={mode === o.mode}
              onChange={() => setMode(o.mode)}
              disabled={busy}
            />
            <span>
              <strong>{o.label}</strong>
              <br />
              <span className="muted">{o.hint}</span>
            </span>
          </label>
        ))}
        {error && <p className="error">{error}</p>}
        {result && (
          <p role="status">
            Done.{' '}
            {result.invalidated.length
              ? `Refreshed: ${result.invalidated.join(', ')}.`
              : 'No cached objects changed.'}
          </p>
        )}
        <div className="dialog-buttons">
          <button onClick={() => onClose(result)} disabled={busy}>
            {result ? 'Close' : 'Cancel'}
          </button>
          <button onClick={() => void run()} disabled={busy}>
            {busy ? 'Reloading…' : 'Reload'}
          </button>
        </div>
      </div>
    </div>
  );
}
