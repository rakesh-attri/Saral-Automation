import { defineProject } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { unitExclude, unitSetup } from '../../vitest.shared.ts';

export default defineProject({
  plugins: [react()],
  test: {
    name: 'studio',
    environment: 'jsdom',
    setupFiles: [unitSetup, './renderer/src/test-setup.ts'],
    include: ['**/*.test.{ts,tsx}'],
    exclude: unitExclude,
  },
});
