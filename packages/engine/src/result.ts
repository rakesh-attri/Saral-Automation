import type { ResolvedEvidence } from '@saral/model';

export type StepStatus = 'passed' | 'failed' | 'skipped';

export interface StepError {
  name: string;
  message: string;
  stack?: string;
}

/**
 * Which locator found the step's element (M12a-5). `matchedIndex` is the position in a Smart
 * locator's or a page-object element's ranked list; above 0 the primary failed and a Fallback
 * locator matched (Locator healed).
 */
export interface LocatorUse {
  strategy: string;
  matchedIndex?: number;
  healed?: boolean;
  /** The locator that matched, in words: `role button "Add task"`. */
  matched?: string;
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
  /** Locator that found the element (UI steps; M12a-5). */
  locator?: LocatorUse;
  /**
   * Step timing (leaf steps, M12a-5): time spent in the before / after waits and in the action
   * itself (finding the element and acting on it), for the last attempt.
   */
  timing?: { waitMs: number; actionMs: number };
  /** Why a step was skipped (branch not taken, an earlier step failed…). */
  note?: string;
  logs: string[];
  children: StepResult[];
}

/**
 * Failure summary (M12a-5): why a test failed, in one place, so no screen ever shows a bare
 * "Run failed". `step`: a step failed (its error and screenshot); `browserClosed`: the browser
 * closed or crashed, during step `stepId` when there was one; `timeout` / `engine`: the run
 * failed outside any step.
 */
export interface FailureSummary {
  kind: 'step' | 'browserClosed' | 'timeout' | 'engine';
  /** The sentence to show: `Step "Save" failed: Company is required`. */
  text: string;
  stepId?: string;
  label?: string;
  message: string;
  screenshot?: string;
}

/** The first failed step that failed on its own (not a container failing for a child). */
function firstFailedLeaf(steps: readonly StepResult[]): StepResult | null {
  for (const s of steps) {
    if (s.status !== 'failed') continue;
    const inner = firstFailedLeaf(s.children);
    if (inner) return inner;
    if (s.error && s.error.name !== 'ChildStepFailed') return s;
  }
  return null;
}

const GONE_TEXT =
  /browser closed|has been closed|browser has disconnected|Target crashed|page crashed|Target (page, context or browser|closed)/i;

/** Failure summary of a test result; undefined when it passed. */
export function failureSummary(
  r: Pick<TestResult, 'status' | 'steps' | 'error' | 'stopped'>,
): FailureSummary | undefined {
  if (r.status !== 'failed') return undefined;
  const leaf = firstFailedLeaf(r.steps);
  if (leaf?.error) {
    const shot = leaf.screenshots[leaf.screenshots.length - 1];
    const base = {
      stepId: leaf.id,
      label: leaf.label,
      message: leaf.error.message,
      ...(shot ? { screenshot: shot } : {}),
    };
    if (leaf.error.name === 'BrowserClosed')
      return { kind: 'browserClosed', text: leaf.error.message, ...base };
    return { kind: 'step', text: `Step "${leaf.label}" failed: ${leaf.error.message}`, ...base };
  }
  const message = r.error?.message ?? (r.stopped ? 'The run was stopped' : 'no step failed');
  if (GONE_TEXT.test(message))
    return { kind: 'browserClosed', text: `The browser closed: ${message}`, message };
  if (/timed? ?out|Timeout|watchdog/i.test(message))
    return { kind: 'timeout', text: `The test timed out outside its steps: ${message}`, message };
  return { kind: 'engine', text: `Saral could not run the test: ${message}`, message };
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
  /** Evidence this test ran with: each value and where it came from (M12a-6). */
  evidence?: ResolvedEvidence;
  /** The run was stopped before the test finished. */
  stopped?: boolean;
  /** Plan runs: Test Instance label, Plan Folder path, tags, worker and attempts (M11). */
  instance?: string;
  folder?: string;
  tags?: string[];
  worker?: number;
  /** Runs of this test in this run (1 + retries used). */
  attempts?: number;
  /** Setup / teardown tests of a plan or folder. */
  phase?: 'setup' | 'test' | 'teardown';
  sla?: { expectedMs?: number; maxMs?: number; breached: boolean; slow: boolean };
  /** Test Cycles: the outcome in each cycle it ran (`failed`, `passed`, `notRun`). */
  cycleHistory?: string[];
  /** Why the test failed: the failing step, or the cause outside the steps (M12a-5). */
  failure?: FailureSummary;
}

/** One pass of a plan run (Test Cycles): which tests ran and what they did. */
export interface CycleSummary {
  cycle: number;
  runId: string;
  outDir: string;
  tests: string[];
  totals: { tests: number; passed: number; failed: number; notRun: number };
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
  /** Parallel workers used. */
  workers?: number;
  /** Plan runs: the plan name and its Test Cycles (Consolidated report). */
  plan?: string;
  cycles?: CycleSummary[];
  /** Tag definitions of the plan (report grouping by owner / area). */
  tagDefinitions?: Record<string, { owner?: string; area?: string; description?: string }>;
}

/** Depth-first list of all step results. */
export function flattenResults(steps: StepResult[]): StepResult[] {
  return steps.flatMap((s) => [s, ...flattenResults(s.children)]);
}
