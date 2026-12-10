import { defineProject } from 'vitest/config';
import { unitExclude, unitSetup } from '../../vitest.shared.ts';

export default defineProject({
  test: {
    name: 'steps',
    environment: 'node',
    exclude: unitExclude,
    setupFiles: [unitSetup],
    testTimeout: 60_000,
  },
});
