import { defineProject } from 'vitest/config';
import { unitExclude, unitSetup } from '../../vitest.shared.ts';

export default defineProject({
  test: { name: 'model', environment: 'node', exclude: unitExclude, setupFiles: [unitSetup] },
});
