import { defineProject } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineProject({
  plugins: [react()],
  test: {
    name: 'studio',
    environment: 'jsdom',
    setupFiles: ['./renderer/src/test-setup.ts'],
    include: ['**/*.test.{ts,tsx}'],
  },
});
