import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    // Workspace packages ship TS source; bundle them (and their deps) into main.
    // jsforce, playwright and keytar (native, rebuilt for Electron) stay external.
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@saral/model',
          '@saral/metadata',
          '@saral/engine',
          '@saral/locators',
          '@saral/recorder',
          '@saral/steps',
          '@saral/reporter',
          'zod',
          'yaml',
        ],
      }),
    ],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'main/index.ts') } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'preload/index.ts') },
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'renderer'),
    plugins: [react()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'renderer/index.html') } } },
  },
});
