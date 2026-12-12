import type { ProjectProblem } from '@saral/model';

/** Validate Project results; a click opens the file, with the step selected in a test. */
export function ValidateProjectResults({
  problems,
  onOpen,
  onClose,
}: {
  problems: ProjectProblem[] | null;
  onOpen: (path: string, stepId: string | null) => void;
  onClose: () => void;
}) {
  return (
    <section className="problems" aria-label="Validate Project">
      <header className="toolbar">
        <strong>Validate Project</strong>
        <span className="muted">
          {problems === null
            ? ' · checking…'
            : problems.length === 0
              ? ' · no problems'
              : ` · ${problems.length} problem${problems.length === 1 ? '' : 's'}`}
        </span>
        <span className="spacer" />
        <button onClick={onClose}>Close</button>
      </header>
      {problems && problems.length > 0 && (
        <ul>
          {problems.map((p, i) => (
            <li key={`${p.path}:${p.stepId ?? ''}:${i}`}>
              <button className="node" onClick={() => onOpen(p.path, p.stepId)}>
                <code>
                  {p.path}
                  {p.line ? `:${p.line}` : ''}
                </code>
                {p.stepId && <code> {p.stepId}</code>} <span className="muted">[{p.kind}]</span>{' '}
                {p.message}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
