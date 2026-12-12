// Setup file for every unit Vitest project: unit tests must not start a browser. Tests that need
// one are named `*.int.test.ts` and run in the integration project (vitest.integration.config.ts).
import { createRequire } from 'node:module';
import { join } from 'node:path';

// `import.meta.dirname`, not `import.meta.url`: under jsdom the URL is not a file: URL.
const engineDir = join(import.meta.dirname, '../packages/engine');
const require = createRequire(join(engineDir, 'package.json'));
// Same module instance the tests import: Playwright is external, so Node's module cache is shared.
const pw = require(require.resolve('playwright', { paths: [engineDir] })) as Record<
  string,
  Record<string, unknown>
>;

const LAUNCHERS = [
  'launch',
  'launchPersistentContext',
  'launchServer',
  'connect',
  'connectOverCDP',
];
for (const name of ['chromium', 'firefox', 'webkit']) {
  const type = pw[name];
  if (!type) continue;
  for (const m of LAUNCHERS)
    type[m] = () =>
      Promise.reject(
        new Error(
          `Unit tests must not launch ${name}. Use a fake page, or name the file *.int.test.ts ` +
            'so it runs in the integration project (pnpm test:integration).',
        ),
      );
}
