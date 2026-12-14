// Bundles the CLI, the workspace packages and pure-JS dependencies into dist/saral.mjs.
import { build } from 'esbuild';

// Native modules and Playwright stay external (declared in package.json); the rest is bundled.
const externals = ['playwright', 'playwright-core', 'better-sqlite3', 'keytar', 'electron'];
await build({
  entryPoints: ['src/bin.ts'],
  outfile: 'dist/saral.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: externals,
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});
console.log('dist/saral.mjs');
