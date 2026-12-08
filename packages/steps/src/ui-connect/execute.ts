import { lightningIdle, type StepExecutor } from '@saral/engine';
import type { UiConnectStep } from '@saral/model';
import { describe, schema } from './schema';

/** Opens (or reuses) a browser logged in through frontdoor for the connection and makes it active. */
export const uiConnect: StepExecutor<UiConnectStep> = {
  type: 'ui.connect',
  schema,
  describe,
  async execute(step, ctx) {
    // Warm the metadata cache while the browser logs in; errors surface in the step that needs it.
    ctx.metadata(step.connection).catch(() => undefined);
    const page = await ctx.useConnection(step.connection);
    await lightningIdle(page, { timeoutMs: step.waits.timeoutMs });
    ctx.log(`connected ${step.connection}`);
    return { output: ctx.connectionName(step.connection) };
  },
};
