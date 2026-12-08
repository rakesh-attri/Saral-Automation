export type StepStatus = 'passed' | 'failed' | 'skipped';

export interface StepError {
  name: string;
  message: string;
  stack?: string;
}

/** Per-step result (structured; reporters and the Studio run view render it). */
export interface StepResult {
  id: string;
  type: string;
  label: string;
  status: StepStatus;
  startedAt: string;
  durationMs: number;
  attempts: number;
  error?: StepError;
  /** Absolute paths of screenshots taken for this step. */
  screenshots: string[];
  output?: unknown;
  logs: string[];
  children: StepResult[];
}

export interface TestResult {
  testId: string;
  name: string;
  file: string | null;
  environment: string | null;
  status: 'passed' | 'failed';
  startedAt: string;
  durationMs: number;
  steps: StepResult[];
  /** Effective variables at the end of the run (secrets never stored as variables). */
  variables: Record<string, unknown>;
  error?: StepError;
  outDir: string;
}

/** Depth-first list of all step results. */
export function flattenResults(steps: StepResult[]): StepResult[] {
  return steps.flatMap((s) => [s, ...flattenResults(s.children)]);
}
