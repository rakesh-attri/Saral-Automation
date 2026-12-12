import type { StepExecutor } from '@saral/engine';
import type { SfRegisterCleanupStep } from '@saral/model';
import { idList } from '../sf-api';
import { describe, schema } from './schema';

/** Registers records (made in the UI, say) to delete when the test ends. Output: the ids. */
export const sfRegisterCleanup: StepExecutor<SfRegisterCleanupStep> = {
  type: 'sf.registerCleanup',
  schema,
  describe,
  execute(step, ctx) {
    const ids = idList(ctx.value(step.ids));
    if (ids.length === 0) throw new Error('Register Cleanup: no record ids');
    ctx.cleanup.register(step.connection, ids);
    ctx.log(`registered ${ids.length} record(s) for cleanup`);
    return Promise.resolve({ output: ids });
  },
};
