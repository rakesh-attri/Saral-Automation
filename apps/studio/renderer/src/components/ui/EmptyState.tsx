import type { ReactNode } from 'react';

/**
 * Empty state (M12a-4): what a panel shows when it has nothing yet. One sentence and one button
 * for the next action.
 */
export function EmptyState(props: {
  title: string;
  children: ReactNode;
  action: string;
  onAction: () => void;
  label?: string;
}) {
  return (
    <section className="empty-state" role="note" aria-label={props.label ?? props.title}>
      <h3>{props.title}</h3>
      <p className="muted">{props.children}</p>
      <button type="button" className="primary" onClick={props.onAction}>
        {props.action}
      </button>
    </section>
  );
}
