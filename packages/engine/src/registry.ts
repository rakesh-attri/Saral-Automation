import type { z } from 'zod';
import type { Step } from '@saral/model';
import type { RunContext } from './context';
import type { LocatorUse, StepResult } from './result';

/** What an executor returns. Containers return their children's results. */
export interface StepOutcome {
  /** Value stored by `options.saveTo` and shown in reports (read value, record id, rows…). */
  output?: unknown;
  children?: StepResult[];
  /** A child failed (containers only). */
  failed?: boolean;
  /** Break: end the innermost loop (passed up through non-loop containers). */
  control?: 'break';
  /** The step did not run its children (If with a false condition); shown as skipped. */
  skipped?: string;
  /** Locator that found the element (M12a-5). */
  locator?: LocatorUse;
  /**
   * The step already waited for the page to settle (or its element is gone, like a close
   * button): the runner skips the `after: auto` wait (M12a-5).
   */
  settled?: boolean;
}

export interface StepExecutor<S extends Step = Step> {
  type: S['type'];
  schema: z.ZodType;
  /** Short human summary of a step (reports, logs). */
  describe?(step: S): string;
  execute(step: S, ctx: RunContext): Promise<StepOutcome | undefined>;
}

/** Maps step types to executors. Builder "Add & Run", Studio runs and the CLI share one registry. */
export class ExecutorRegistry {
  private readonly map = new Map<string, StepExecutor>();

  register<S extends Step>(executor: StepExecutor<S>): this {
    if (this.map.has(executor.type))
      throw new Error(`Step type "${executor.type}" is already registered`);
    this.map.set(executor.type, executor as unknown as StepExecutor);
    return this;
  }

  get(type: string): StepExecutor {
    const e = this.map.get(type);
    if (!e) throw new Error(`No executor for step type "${type}"`);
    return e;
  }

  has(type: string): boolean {
    return this.map.has(type);
  }

  types(): string[] {
    return [...this.map.keys()];
  }
}
