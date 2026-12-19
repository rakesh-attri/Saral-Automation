import type { FailureSummary } from '@saral/engine';
import { plainMessage } from '../plainMessage';
import { Screenshot } from './RunView';

/**
 * Failure summary (M12a-5): why a run failed, never a bare "Run failed" — the failing step with
 * its error and screenshot (Show step selects it), or the cause outside the steps.
 */
export function FailureSummaryView({
  failure,
  root,
  onShowStep,
}: {
  failure: FailureSummary;
  root: string;
  onShowStep?: ((stepId: string) => void) | undefined;
}) {
  return (
    <div className="failure-summary" role="alert" aria-label="Run failure">
      <p title={failure.text}>{plainMessage(failure.text)}</p>
      {failure.stepId && onShowStep && (
        <button
          type="button"
          className="link"
          onClick={() => failure.stepId && onShowStep(failure.stepId)}
        >
          Show step
        </button>
      )}
      {failure.screenshot && <Screenshot root={root} path={failure.screenshot} />}
    </div>
  );
}
