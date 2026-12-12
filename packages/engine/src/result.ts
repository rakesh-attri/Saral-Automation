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
  /** Why a step was skipped (branch not taken, an earlier step failed…). */
  note?: string;
  logs: string[];
  children: StepResult[];
}

/** One row of a data-driven run. */
export interface RowResult {
  /** 1-based row number after the filter. */
  index: number;
  /** The row's columns (secrets masked). */
  values: Record<string, unknown>;
  status: 'passed' | 'failed';
  durationMs: number;
  error?: StepError;
  variables: Record<string, unknown>;
  /** Salesforce record ids this row created or stored. */
  recordIds?: string[];
  traces?: string[];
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
  /** Data-driven runs: one entry per row (`steps` then holds one result per row). */
  rows?: RowResult[];
  /** Browser the test ran in. */
  browser?: string;
  /** Salesforce record ids the test created or stored in `…Id` variables. */
  recordIds?: string[];
  /** Playwright traces kept for this test (`npx playwright show-trace <file>`). */
  traces?: string[];
  videos?: string[];
  /** The run was stopped before the test finished. */
  stopped?: boolean;
}

/** Recorder refusals logged while a test was recorded (Saral Recorder status history). */
export interface RecorderRefusal {
  at: string;
  /** Test file the Saral Recorder was recording into, project-relative. */
  test: string;
  reason: string;
  /** Field the user aimed at, when known (`Lead.LastName`). */
  field?: string;
}

/** One run of one or more tests (Run view, `saral run`): what the reports render. */
export interface RunReport {
  runId: string;
  /** What was run: a test, a folder, a selection. */
  title: string;
  projectRoot: string;
  startedAt: string;
  durationMs: number;
  environment: string | null;
  browser: string;
  headless: boolean;
  status: 'passed' | 'failed' | 'stopped';
  totals: { tests: number; passed: number; failed: number; notRun: number };
  tests: TestResult[];
  host: { os: string; node: string; saral: string };
  /** Recorder refusals per test file (count), from the Saral Recorder status history. */
  recorderRefusals?: Record<string, number>;
  /** Reports merged into this one (Consolidate reports). */
  mergedFrom?: string[];
  /** Folder holding run.json and the reports. */
  outDir: string;
}

/** Depth-first list of all step results. */
export function flattenResults(steps: StepResult[]): StepResult[] {
  return steps.flatMap((s) => [s, ...flattenResults(s.children)]);
}
