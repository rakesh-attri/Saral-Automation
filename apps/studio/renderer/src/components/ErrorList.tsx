import type { ModelErrorDto } from '../../../shared/ipc';

export function ErrorList({ title, errors }: { title: string; errors: ModelErrorDto[] }) {
  return (
    <div className="problems" role="region" aria-label={title}>
      <h3>{title}</h3>
      <ul>
        {errors.flatMap((e) =>
          e.issues.map((i, n) => (
            <li key={`${e.file}-${n}`}>
              <code>
                {e.file}:{i.line}:{i.column}
              </code>{' '}
              {i.path && <span className="muted">{i.path} </span>}
              {i.message}
            </li>
          )),
        )}
      </ul>
    </div>
  );
}
