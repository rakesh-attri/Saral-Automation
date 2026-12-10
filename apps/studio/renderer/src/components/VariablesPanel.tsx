import { useEffect, useState } from 'react';
import type { BuilderVariablesDto } from '../../../shared/ipc';

/** Short display text for a value (lists and records as JSON, long text cut). */
export function showValue(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s === undefined ? '' : s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

/**
 * Variables panel (Saral Recorder): the session's variables with their scope and value, and the
 * last step's output. Password variables show ***. Refreshes when `refreshKey` changes.
 */
export function VariablesPanel({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<BuilderVariablesDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    window.saral
      .builderVariables()
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return (
    <details className="variables-panel" open>
      <summary>Variables{data ? ` (${data.variables.length})` : ''}</summary>
      {error && <p className="error">{error}</p>}
      {data && data.variables.length === 0 && <p className="muted small">No variables yet.</p>}
      {data && data.variables.length > 0 && (
        <table aria-label="Variables">
          <thead>
            <tr>
              <th>Name</th>
              <th>Scope</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {data.variables.map((v) => (
              <tr key={v.name}>
                <td>
                  <code>{v.name}</code>
                </td>
                <td>{v.scope}</td>
                <td>{showValue(v.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data?.lastOutput && (
        <p className="small" aria-label="Last step output">
          Last step output (<code>{data.lastOutput.stepId}</code>):{' '}
          {showValue(data.lastOutput.value)}
        </p>
      )}
    </details>
  );
}
