import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTestCase, type TestResult } from '@saral/engine';
import { MemorySecretStore } from '@saral/metadata';
import { TestCaseSchema } from '@saral/model';
import { builtinRegistry } from './index';

/** Runs browserless steps through the real engine and registry. */
export async function runSteps(
  steps: unknown[],
  env: Record<string, unknown> = {},
): Promise<TestResult> {
  return runTestCase(TestCaseSchema.parse({ id: 't_unit', name: 'Unit', steps }), {
    registry: builtinRegistry(),
    projectRoot: await mkdtemp(join(tmpdir(), 'saral-steps-')),
    secrets: new MemorySecretStore(),
    variables: { env },
    retryDelayMs: 1,
  });
}
