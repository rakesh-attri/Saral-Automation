import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: 'steps', environment: 'node', testTimeout: 60_000 } });
