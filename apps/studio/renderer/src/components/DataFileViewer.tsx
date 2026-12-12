import { useEffect, useState } from 'react';
import { toText } from '@saral/engine/expr';
import type { DataPreviewDto } from '../../../shared/ipc';

/** Data file viewer: a read-only table of a file under `data/` (first rows), sheet picker for xlsx. */
export function DataFileViewer({
  root,
  path,
  onFindUsages,
}: {
  root: string;
  path: string;
  onFindUsages?: (() => void) | undefined;
}) {
  const [sheet, setSheet] = useState<string | null>(null);
  const [data, setData] = useState<DataPreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    window.saral
      .dataPreview(root, path, sheet)
      .then((d) => {
        if (!live) return;
        setError(null);
        setData(d);
      })
      .catch((e: unknown) => live && setError(String((e as Error).message ?? e)));
    return () => {
      live = false;
    };
  }, [root, path, sheet]);

  return (
    <article className="data-viewer" aria-label="Data file">
      <h2>{path.split('/').pop()}</h2>
      <p className="muted">
        {path}
        {data && ` · ${data.total} row${data.total === 1 ? '' : 's'}`}
        {data && data.rows.length < data.total && ` (first ${data.rows.length} shown)`}
      </p>
      <div className="tree-toolbar" role="toolbar" aria-label="Data file actions">
        {data && data.sheets.length > 0 && (
          <label>
            Sheet{' '}
            <select
              aria-label="Sheet"
              value={data.sheet ?? ''}
              onChange={(e) => setSheet(e.target.value)}
            >
              {data.sheets.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        {onFindUsages && <button onClick={onFindUsages}>Find Usages</button>}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <table aria-label="Data preview" className="data-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              {data.columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r, i) => (
              <tr key={i}>
                <td className="muted">{i + 1}</td>
                {data.columns.map((c) => (
                  <td key={c}>{toText(r[c] ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </article>
  );
}
