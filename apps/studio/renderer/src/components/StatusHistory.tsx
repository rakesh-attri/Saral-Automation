/** One line of the Saral Recorder status history; refusals carry the field. */
export interface StatusEntry {
  at: string;
  text: string;
  error: boolean;
  refusal?: { test: string; field?: string };
}

export function StatusHistory({
  entries,
  open = false,
}: {
  entries: StatusEntry[];
  /** Start expanded (the Docked Recorder's Status history dialog). */
  open?: boolean;
}) {
  const refusals = entries.filter((e) => e.refusal).length;
  return (
    <details className="status-history" aria-label="Status history" open={open}>
      <summary>
        Status history ({entries.length}) · Recorder refusals: {refusals}
      </summary>
      <ol>
        {[...entries].reverse().map((e, i) => (
          <li key={i} className={e.error ? 'error' : undefined}>
            <span className="muted">{e.at}</span>{' '}
            {e.refusal && (
              <strong>Refused{e.refusal.field ? ` (${e.refusal.field})` : ''}: </strong>
            )}
            {e.text}
          </li>
        ))}
      </ol>
    </details>
  );
}
