import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Step, VariableScope } from '@saral/model';
import type { RunContext } from './context';
import type { StepResult, StepError } from './result';
import { RunStoppedError } from './debug';
import { runWait } from './waits';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Break signals of results, kept out of the serialized result. */
const controls = new WeakMap<StepResult, 'break'>();

/** The Break signal a step result carries, if any (Switch passes its Case's on). */
export function controlOf(result: StepResult): 'break' | undefined {
  return controls.get(result);
}

/** A step failure that keeps the results of the children that ran (loops, While guard). */
export class StepFailure extends Error {
  constructor(
    message: string,
    readonly children: StepResult[],
    name = 'StepFailure',
  ) {
    super(message);
    this.name = name;
  }
}

/** Outcome of a list of steps. */
export interface StepsOutcome {
  results: StepResult[];
  failed: boolean;
  /** A Break ended the list; loops consume it. */
  control?: 'break';
}

/** Result of a step that did not run. */
export function skippedResult(step: Step, note: string, ctx: RunContext): StepResult {
  return {
    id: step.id,
    type: step.type,
    label: ctx.redact(label(step, ctx)),
    status: 'skipped',
    note,
    startedAt: new Date().toISOString(),
    durationMs: 0,
    attempts: 0,
    screenshots: [],
    logs: [],
    children: [],
  };
}

/** Result grouping steps that are not one step (loop iteration, data row, setup test). */
export function groupResult(
  id: string,
  type: string,
  labelText: string,
  startedAt: Date,
  out: { results: StepResult[]; failed: boolean },
  error?: StepError,
): StepResult {
  const failed = out.failed || !!error;
  return {
    id,
    type,
    label: labelText,
    status: failed ? 'failed' : 'passed',
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    attempts: 1,
    screenshots: [],
    logs: [],
    children: out.results,
    ...(error
      ? { error }
      : failed
        ? { error: { name: 'ChildStepFailed', message: 'A child step failed' } }
        : {}),
  };
}

export class StepTimeoutError extends Error {
  constructor(ms: number) {
    super(`Step timed out after ${ms} ms`);
    this.name = 'StepTimeoutError';
  }
}

/** Races `p` against a timer. The underlying work is not cancelled (Playwright has its own timeouts). */
export async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>(
        (_, reject) => (timer = setTimeout(() => reject(new StepTimeoutError(ms)), ms)),
      ),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type Common = {
  waits?: {
    before: string;
    after: string;
    timeoutMs: number;
    pollMs?: number;
    beforeCustom?: unknown;
    afterCustom?: unknown;
  };
  options?: {
    screenshot: 'inherit' | 'never' | 'onFailure' | 'always' | 'beforeAfter';
    continueOnFail: boolean;
    retries: 'inherit' | number;
    disabled: boolean;
    saveTo?: string | undefined;
    saveScope?: VariableScope | undefined;
    screenshotArea?: 'viewport' | 'fullPage' | 'element' | undefined;
  };
};

export function toError(e: unknown, ctx: RunContext): StepError {
  const err = e instanceof Error ? e : new Error(String(e));
  return {
    name: err.name,
    message: ctx.redact(err.message),
    ...(err.stack ? { stack: ctx.redact(err.stack) } : {}),
  };
}

function label(step: Step, ctx: RunContext): string {
  if (step.label) return step.label;
  const ex = ctx.registry.has(step.type) ? ctx.registry.get(step.type) : null;
  return ex?.describe?.(step) ?? step.type;
}

async function screenshot(ctx: RunContext, step: Step, tag: string, into: string[]): Promise<void> {
  const page = await ctx.currentPage();
  if (!page || page.isClosed()) return;
  const dir = join(ctx.settings.outDir, 'screenshots');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${ctx.test.id}-${step.id}-${tag}.png`);
  const area =
    (step as Step & Common).options?.screenshotArea ?? ctx.settings.screenshotArea ?? 'viewport';
  try {
    const el = area === 'element' ? ctx.lastElement : null;
    if (el && (await el.count().catch(() => 0)) > 0)
      await el.first().screenshot({ path, timeout: 10_000 });
    else await page.screenshot({ path, timeout: 10_000, fullPage: area === 'fullPage' });
    into.push(path);
  } catch (e) {
    ctx.log(`screenshot ${step.id} ${tag} failed: ${(e as Error).message}`);
  }
}

/** Runs one step: disabled → skip; before wait; execute (timeout, retries); after wait; screenshots. */
/** Before a read or assert: at most this long for Lightning idle (M12a-5). */
const READ_IDLE_MS = 1000;

/** Messages Playwright gives when the page, context or browser it drove is gone. */
const GONE =
  /Target (page, context or browser|closed)|has been closed|Browser closed|browser has disconnected|Session closed|Target crashed|page crashed/i;

/** Whether a step failed because its browser closed or crashed (not because of the page). */
async function browserGone(ctx: RunContext, e: unknown): Promise<boolean> {
  if (!GONE.test(String((e as Error)?.message ?? e))) return false;
  const page = await ctx.currentPage().catch(() => undefined);
  return !page || page.isClosed() || !page.context().browser()?.isConnected();
}

export async function runStep(original: Step, ctx: RunContext): Promise<StepResult> {
  // Edit and continue: a step changed while the run was paused runs as edited.
  let step = ctx.control ? ctx.control.effective(original) : original;
  let c = step as Step & Common;
  const startedAt = new Date();
  const result: StepResult = {
    id: step.id,
    type: step.type,
    label: ctx.redact(label(step, ctx)),
    status: 'passed',
    startedAt: startedAt.toISOString(),
    durationMs: 0,
    attempts: 0,
    screenshots: [],
    logs: [],
    children: [],
  };
  const logsBefore = ctx.logs.length;
  const finish = () => {
    result.durationMs = Date.now() - startedAt.getTime();
    result.logs = ctx.logs.slice(logsBefore);
    ctx.emit({ kind: 'stepEnd', stepId: step.id, result, callDepth: ctx.callDepth });
    return result;
  };

  // Leaves: options.disabled; containers (group, Page Context): disabled.
  if (c.options?.disabled || (step as { disabled?: boolean }).disabled) {
    ctx.emit({ kind: 'stepStart', stepId: step.id, callDepth: ctx.callDepth });
    result.status = 'skipped';
    return finish();
  }
  // Debugger: breakpoints, Run to here and stepping pause here; Stop ends the run.
  if (ctx.control) {
    try {
      await ctx.control.before(step, result.label, ctx.pausedView());
    } catch (e) {
      if (!(e instanceof RunStoppedError)) throw e;
      ctx.emit({ kind: 'stepStart', stepId: step.id, callDepth: ctx.callDepth });
      result.status = 'skipped';
      result.note = 'Not run: the run was stopped';
      return finish();
    }
    // The step may have been edited while paused.
    step = ctx.control.effective(original);
    c = step as Step & Common;
  }
  ctx.emit({ kind: 'stepStart', stepId: step.id, callDepth: ctx.callDepth });

  const executor = ctx.registry.get(step.type);
  const isContainer = 'steps' in step;
  // Inherit: the test's Evidence (run options > test > plan > project > on failure).
  const own = c.options?.screenshot ?? 'never';
  const shot = own === 'inherit' ? (ctx.settings.screenshots ?? 'onFailure') : own;
  const retries = isContainer
    ? 0
    : c.options?.retries === undefined || c.options.retries === 'inherit'
      ? ctx.settings.autoRetries
      : c.options.retries;
  const timeoutMs = c.waits?.timeoutMs ?? 30_000;
  // Reads and asserts change nothing and retry until they hold: before them, a short Lightning
  // idle wait is enough (M12a-5: a check right after a page load must not wait for every
  // background request).
  const readsOnly =
    step.type === 'ui.action' &&
    ['read', 'assert', 'readAttribute', 'assertState', 'assertTable'].includes(step.interaction);
  const waitFor = async (phase: 'before' | 'after') => {
    if (!c.waits) return;
    await runWait(await ctx.currentPage(), {
      mode: c.waits[phase] as never,
      custom: (phase === 'before' ? c.waits.beforeCustom : c.waits.afterCustom) as never,
      timeoutMs:
        phase === 'before' && readsOnly && c.waits.before === 'auto'
          ? Math.min(timeoutMs, READ_IDLE_MS)
          : timeoutMs,
      ...(c.waits.pollMs ? { pollMs: c.waits.pollMs } : {}),
      text: (e) => ctx.text(e),
      signal: ctx.stepSignal,
    });
  };

  // Step scope: a frame that lives while this step runs.
  ctx.vars.pushFrame('step');
  if (!isContainer) ctx.lastElement = null;
  ctx.control?.enter();
  try {
    await attempts();
  } finally {
    ctx.control?.exit();
    ctx.vars.popFrame('step');
  }
  if (result.status === 'failed' && result.error && result.error.name !== 'ChildStepFailed') {
    ctx.errors.push(`${result.label}: ${result.error.message}`);
    await ctx.control?.failed(step, result.label, result.error, ctx.pausedView());
  }
  return finish();

  async function attempts(): Promise<void> {
    if (shot === 'beforeAfter') await screenshot(ctx, step, 'before', result.screenshots);
    for (let attempt = 1; ; attempt++) {
      result.attempts = attempt;
      try {
        // Opening the browser (login) has its own timeouts and is not part of the step's.
        const conn = (step as { connection?: unknown }).connection;
        if (step.type.startsWith('ui.') && typeof conn === 'string') await ctx.browser(conn);
        const t0 = Date.now();
        await waitFor('before');
        const t1 = Date.now();
        const run = executor.execute(step, ctx);
        const outcome = (isContainer ? await run : await withTimeout(run, timeoutMs)) ?? {};
        const t2 = Date.now();
        // A dialog this step raised did not match its Handle Dialog step.
        const dialogError = isContainer ? null : ctx.takeDialogError();
        if (dialogError) throw dialogError;
        if (outcome.children) result.children = outcome.children;
        if (outcome.locator) result.locator = outcome.locator;
        if (outcome.control) controls.set(result, outcome.control);
        if (outcome.skipped && !outcome.failed) {
          result.status = 'skipped';
          result.note = outcome.skipped;
          delete result.error;
          break;
        }
        if (outcome.output !== undefined) {
          // Password variables never reach results; saveTo keeps the real value.
          result.output = ctx.redactValue(outcome.output);
          if (c.options?.saveTo)
            ctx.setVar(c.options.saveTo, outcome.output, c.options.saveScope ?? 'test');
        }
        if (outcome.failed) {
          result.status = 'failed';
          result.error = { name: 'ChildStepFailed', message: 'A child step failed' };
          break;
        }
        // An auto after-wait is skipped when the step settled the page itself.
        if (!(outcome.settled && c.waits?.after === 'auto')) await waitFor('after');
        if (!isContainer)
          result.timing = { waitMs: t1 - t0 + (Date.now() - t2), actionMs: t2 - t1 };
        result.status = 'passed';
        delete result.error;
        break;
      } catch (e) {
        if (e instanceof StepFailure) result.children = e.children;
        result.status = 'failed';
        result.error = toError((isContainer ? null : ctx.takeDialogError()) ?? e, ctx);
        // The browser went away under the step: say so plainly, and do not retry (M12a-5).
        if (!isContainer && (await browserGone(ctx, e))) {
          result.error = {
            name: 'BrowserClosed',
            message: `The browser closed while step "${result.label}" was running`,
          };
          break;
        }
        if (attempt > retries) break;
        ctx.log(`${step.id}: attempt ${attempt} failed (${result.error.message}); retrying`);
        await sleep(ctx.settings.retryDelayMs);
      }
    }
    if (
      shot === 'always' ||
      shot === 'beforeAfter' ||
      (shot === 'onFailure' && result.status === 'failed' && !isContainer)
    )
      await screenshot(
        ctx,
        step,
        result.status === 'failed' ? 'failure' : 'after',
        result.screenshots,
      );
  }
}

/**
 * Runs steps in order. After a failed step it stops unless the step has `continueOnFail` or the
 * test's error mode is `continue` (the test still fails); a Break stops it too. Steps after the
 * stop are reported as skipped, except a Finally, which always runs. If / Else if / Else chains:
 * a branch runs only when no earlier branch of its chain ran.
 */
export async function runSteps(steps: Step[], ctx: RunContext): Promise<StepsOutcome> {
  const results: StepResult[] = [];
  let failed = false;
  let control: 'break' | undefined;
  let stopNote: string | null = null;
  /** null: no open If chain; else whether a branch of it already ran. */
  let chainRan: boolean | null = null;
  for (const step of steps) {
    const branch = step.type === 'elseIf' || step.type === 'else';
    const stopped = ctx.control?.stopped ?? false;
    if (stopped && stopNote === null) {
      stopNote = 'Not run: the run was stopped';
      failed = true;
    }
    if (stopNote !== null && (step.type !== 'finally' || stopped)) {
      results.push(skippedResult(step, stopNote, ctx));
      continue;
    }
    if (branch && chainRan === null) {
      const r = skippedResult(step, '', ctx);
      r.status = 'failed';
      delete r.note;
      r.error = { name: 'ControlFlowError', message: 'Else if / Else must follow an If step' };
      results.push(r);
      failed = true;
      stopNote = 'Not run: an earlier step failed';
      continue;
    }
    if (branch && chainRan) {
      results.push(skippedResult(step, 'An earlier branch ran', ctx));
      continue;
    }
    const r = await runStep(step, ctx);
    results.push(r);
    if (step.type === 'if') chainRan = r.status !== 'skipped';
    else if (step.type === 'elseIf') chainRan = (chainRan ?? false) || r.status !== 'skipped';
    else chainRan = null;
    if (r.status === 'failed') {
      failed = true;
      if (!(step as Step & Common).options?.continueOnFail && ctx.onError !== 'continue')
        stopNote = 'Not run: an earlier step failed';
    }
    const c = controls.get(r);
    if (c === 'break' && stopNote === null) {
      control = 'break';
      stopNote = 'Not run: Break';
    }
  }
  return { results, failed, ...(control ? { control } : {}) };
}
