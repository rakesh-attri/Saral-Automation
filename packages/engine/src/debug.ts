import type { Step } from '@saral/model';
import type { StepError } from './result';

/** Why a debug run stopped at a step. */
export type PauseReason = 'breakpoint' | 'runTo' | 'step' | 'pause' | 'failure';

/** What the debugger shows while paused. */
export interface PauseInfo {
  testId: string;
  stepId: string;
  label: string;
  reason: PauseReason;
  /** Pause on failure: the step's error (the step already ran). */
  error?: StepError;
  /** Call Test nesting of the paused step (0 = the test itself). */
  callDepth: number;
}

export type DebugCommand =
  | { kind: 'continue' }
  | { kind: 'stepOver' }
  | { kind: 'stepInto' }
  | { kind: 'runTo'; stepId: string };

/** Variables of a paused run, as the Variables panel lists them (secrets masked). */
export interface PausedVariables {
  variables: { name: string; scope: string; value: unknown }[];
}

/** The part of a run context the debugger reads while paused. */
export interface PausedContext {
  testId: string;
  callDepth: number;
  variables(): PausedVariables['variables'];
  setVariable(name: string, value: unknown): void;
}

export class RunStoppedError extends Error {
  constructor() {
    super('The run was stopped');
    this.name = 'RunStopped';
  }
}

/**
 * Stop and debug control for one run (all its tests, data rows and Call Tests share it).
 * Breakpoints and Run to here pause before a step runs; Step over pauses at the next step at the
 * same or an outer level, Step into at the very next step (inside a container or a Reusable
 * test's call). Pause on failure pauses after a failed step. Edit and continue replaces a leaf
 * step that has not started yet in this run (same id and type).
 */
export class RunControl {
  readonly breakpoints = new Set<string>();
  pauseOnFailure = false;
  private stoppedFlag = false;
  private mode: 'run' | 'stepInto' | 'stepOver' | 'pause' = 'run';
  private overDepth = 0;
  private runTo: string | null = null;
  private depth = 0;
  private resume: (() => void) | null = null;
  private pausedAt: { info: PauseInfo; ctx: PausedContext } | null = null;
  private readonly started = new Set<string>();
  private readonly patches = new Map<string, Step>();
  private readonly stopListeners = new Set<() => void | Promise<void>>();
  /** Called when the run pauses and when it resumes (`null`). */
  onPause?: (info: PauseInfo | null) => void;

  constructor(
    opts: { breakpoints?: Iterable<string>; pauseOnFailure?: boolean; runTo?: string } = {},
  ) {
    for (const b of opts.breakpoints ?? []) this.breakpoints.add(b);
    this.pauseOnFailure = opts.pauseOnFailure ?? false;
    // Step back: a new run that pauses at the step before the one it was paused at.
    this.runTo = opts.runTo ?? null;
  }

  get stopped(): boolean {
    return this.stoppedFlag;
  }

  get paused(): PauseInfo | null {
    return this.pausedAt?.info ?? null;
  }

  /** Stops the run: the paused step and every later step are not run; browsers close. */
  async stop(): Promise<void> {
    if (this.stoppedFlag) return;
    this.stoppedFlag = true;
    this.release();
    for (const l of [...this.stopListeners]) await Promise.resolve(l()).catch(() => undefined);
  }

  /** Registers work to do on stop (close a run's browsers); returns an unregister function. */
  onStop(listener: () => void | Promise<void>): () => void {
    this.stopListeners.add(listener);
    return () => this.stopListeners.delete(listener);
  }

  setBreakpoints(ids: Iterable<string>): void {
    this.breakpoints.clear();
    for (const id of ids) this.breakpoints.add(id);
  }

  /** Pauses before the next step that starts. */
  requestPause(): void {
    if (!this.pausedAt) this.mode = 'pause';
  }

  /** Resumes a paused run. Returns false when it was not paused. */
  command(cmd: DebugCommand): boolean {
    if (!this.pausedAt) return false;
    this.runTo = null;
    switch (cmd.kind) {
      case 'continue':
        this.mode = 'run';
        break;
      case 'stepInto':
        this.mode = 'stepInto';
        break;
      case 'stepOver':
        this.mode = 'stepOver';
        this.overDepth = this.depth;
        break;
      case 'runTo':
        this.mode = 'run';
        this.runTo = cmd.stepId;
    }
    this.release();
    return true;
  }

  /** Variables of the paused run (secrets masked); null when not paused. */
  variables(): PausedVariables['variables'] | null {
    return this.pausedAt?.ctx.variables() ?? null;
  }

  /** Changes a variable of the paused run (test scope). */
  setVariable(name: string, value: unknown): void {
    if (!this.pausedAt) throw new Error('The run is not paused');
    this.pausedAt.ctx.setVariable(name, value);
  }

  /**
   * Edit and continue: the step runs as `step` from now on. Only a step without child steps that
   * has not started yet in this run, with the same id and type, can be replaced.
   */
  patch(step: Step, original: Step): void {
    if (step.id !== original.id || step.type !== original.type)
      throw new Error('Edit and continue keeps the step id and type');
    if ('steps' in step || 'steps' in original)
      throw new Error('Edit and continue works on steps without child steps');
    if (this.started.has(step.id))
      throw new Error('This step already ran in this run: rerun the test to apply the change');
    this.patches.set(step.id, step);
  }

  /** The step to run: an edit-and-continue replacement, else the step itself. */
  effective(step: Step): Step {
    return this.patches.get(step.id) ?? step;
  }

  /** Before a step runs: pauses when a breakpoint, Run to here or stepping says so. */
  async before(step: Step, label: string, ctx: PausedContext): Promise<void> {
    if (this.stoppedFlag) throw new RunStoppedError();
    let reason: PauseReason | null = null;
    if (this.runTo === step.id) reason = 'runTo';
    else if (this.breakpoints.has(step.id)) reason = 'breakpoint';
    else if (this.mode === 'pause') reason = 'pause';
    else if (this.mode === 'stepInto') reason = 'step';
    else if (this.mode === 'stepOver' && this.depth <= this.overDepth) reason = 'step';
    if (reason)
      await this.wait(
        { testId: ctx.testId, stepId: step.id, label, reason, callDepth: ctx.callDepth },
        ctx,
      );
    if (this.stoppedFlag) throw new RunStoppedError();
    this.started.add(step.id);
  }

  /** After a failed step (last attempt): Pause on failure. */
  async failed(step: Step, label: string, error: StepError, ctx: PausedContext): Promise<void> {
    if (!this.pauseOnFailure || this.stoppedFlag) return;
    await this.wait(
      {
        testId: ctx.testId,
        stepId: step.id,
        label,
        reason: 'failure',
        error,
        callDepth: ctx.callDepth,
      },
      ctx,
    );
  }

  /** Nesting around a step's execution (Step over runs a container or call as one step). */
  enter(): void {
    this.depth++;
  }

  exit(): void {
    this.depth--;
  }

  private wait(info: PauseInfo, ctx: PausedContext): Promise<void> {
    this.mode = 'run';
    this.runTo = null;
    this.pausedAt = { info, ctx };
    return new Promise<void>((resolve) => {
      this.resume = resolve;
      this.onPause?.(info);
    });
  }

  private release(): void {
    const r = this.resume;
    this.resume = null;
    if (this.pausedAt) {
      this.pausedAt = null;
      this.onPause?.(null);
    }
    r?.();
  }
}
