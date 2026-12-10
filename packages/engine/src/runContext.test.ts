import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemorySecretStore } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { ExecutorRegistry, runTest, type StepExecutor } from './index';

/** `setValues` stands in for any step: it evaluates its expressions through the run context. */
const evalStep: StepExecutor = {
  type: 'setValues',
  schema: z.any(),
  async execute(step, ctx) {
    const s = step as { values: { name: string; expr: string }[] };
    return Promise.resolve({ output: s.values.map((v) => ctx.value(v.expr)) });
  },
};

describe('run-introspection functions with a run context', () => {
  it('EnvironmentName and TestPath return the selected environment and the test path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-introspect-'));
    await saveFile(root, 'saral.project.yaml', 'project', { name: 'P', version: 1 });
    await saveFile(root, 'environments/uat.yaml', 'environment', { name: 'uat' });
    await saveFile(root, 'tests/lead/Who.test.yaml', 'test', {
      id: 't_who',
      name: 'Who',
      steps: [
        {
          id: 's_1',
          type: 'setValues',
          values: [
            { name: 'env', expr: '{EnvironmentName()}' },
            { name: 'path', expr: '{TestPath()}' },
          ],
        },
      ],
    });
    const r = await runTest(join(root, 'tests', 'lead', 'Who.test.yaml'), 'uat', {
      registry: new ExecutorRegistry().register(evalStep),
      secrets: new MemorySecretStore(),
    });
    expect(r.steps[0]?.output).toEqual(['uat', 'tests/lead/Who.test.yaml']);
  });
});
