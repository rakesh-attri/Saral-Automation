import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Step, VariableScope } from '@saral/model';
import type { RunContext } from './context';
import type { StepResult, StepError } from './result';
import { runWait } from './waits';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
    screenshot: 'never' | 'onFailure' | 'always' | 'beforeAfter';
    continueOnFail: boolean;
    retries: 'inherit' | number;
    disabled: boolean;
    saveTo?: string | undefined;
    saveScope?: VariableScope | undefined;
  };
};

function toError(e: unknown, ctx: RunContext): StepError {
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
  try {
    await page.screenshot({ path, timeout: 10_000 });
    into.push(path);
  } catch (e) {
    ctx.log(`screenshot ${step.id} ${tag} failed: ${(e as Error).message}`);
  }
}

/** Runs one step: disabled → skip; before wait; execute (timeout, retries); after wait; screenshots. */
export async function runStep(step: Step, ctx: RunContext): Promise<StepResult> {
  const c = step as Step & Common;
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
  ctx.emit({ kind: 'stepStart', stepId: step.id });
  const finish = () => {
    result.durationMs = Date.now() - startedAt.getTime();
    result.logs = ctx.logs.slice(logsBefore);
    ctx.emit({ kind: 'stepEnd', stepId: step.id, result });
    return result;
  };

  // Leaves: options.disabled; containers (group, Page Context): disabled.
  if (c.options?.disabled || (step as { disabled?: boolean }).disabled) {
    result.status = 'skipped';
    return finish();
  }

  const executor = ctx.registry.get(step.type);
  const isContainer = 'steps' in step;
  const shot = c.options?.screenshot ?? 'never';
  const retries = isContainer
    ? 0
    : c.options?.retries === undefined || c.options.retries === 'inherit'
      ? ctx.settings.autoRetries
      : c.options.retries;
  const timeoutMs = c.waits?.timeoutMs ?? 30_000;
  const waitFor = async (phase: 'before' | 'after') => {
    if (!c.waits) return;
    await runWait(await ctx.currentPage(), {
      mode: c.waits[phase] as never,
      custom: (phase === 'before' ? c.waits.beforeCustom : c.waits.afterCustom) as never,
      timeoutMs,
      ...(c.waits.pollMs ? { pollMs: c.waits.pollMs } : {}),
      text: (e) => ctx.text(e),
    });
  };

  // Step scope: a frame that lives while this step runs.
  ctx.vars.pushFrame('step');
  try {
    await attempts();
  } finally {
    ctx.vars.popFrame('step');
  }
  return finish();

  async function attempts(): Promise<void> {
    if (shot === 'beforeAfter') await screenshot(ctx, step, 'before', result.screenshots);
    for (let attempt = 1; ; attempt++) {
      result.attempts = attempt;
      try {
        await waitFor('before');
        const run = executor.execute(step, ctx);
        const outcome = (isContainer ? await run : await withTimeout(run, timeoutMs)) ?? {};
        // A dialog this step raised did not match its Handle Dialog step.
        const dialogError = isContainer ? null : ctx.takeDialogError();
        if (dialogError) throw dialogError;
        if (outcome.children) result.children = outcome.children;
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
        await waitFor('after');
        result.status = 'passed';
        delete result.error;
        break;
      } catch (e) {
        result.status = 'failed';
        result.error = toError((isContainer ? null : ctx.takeDialogError()) ?? e, ctx);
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
 * Runs steps in order; stops at the first failure unless the step has `continueOnFail` or the
 * test's error mode is `continue` (the test still fails).
 */
export async function runSteps(
  steps: Step[],
  ctx: RunContext,
): Promise<{ results: StepResult[]; failed: boolean }> {
  const results: StepResult[] = [];
  let failed = false;
  for (const step of steps) {
    const r = await runStep(step, ctx);
    results.push(r);
    if (r.status === 'failed') {
      failed = true;
      if (!(step as Step & Common).options?.continueOnFail && ctx.onError !== 'continue') break;
    }
  }
  return { results, failed };
}
