import { fileURLToPath } from 'node:url';
import { configDefaults } from 'vitest/config';

/** Unit projects skip browser-driven tests; those run in vitest.integration.config.ts. */
export const unitExclude = [...configDefaults.exclude, '**/*.int.test.ts'];
/** Makes any browser launch in a unit test fail with a pointer to the integration project. */
export const unitSetup = fileURLToPath(new URL('./scripts/vitest-unit-setup.ts', import.meta.url));
