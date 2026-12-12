import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EnvSecretStore, MemorySecretStore } from '@saral/metadata';
import { flattenResults, runTestCase } from '@saral/engine';
import { TestCaseSchema, toYaml } from '@saral/model';
import { builtinRegistry } from './index';

const SECRET = 'Sup3r-Secret!';

const test = TestCaseSchema.parse({
  id: 't_pw',
  name: 'Password',
  parameters: { pwd: { type: 'password', key: 'LeadPortal' }, user: 'ann' },
  steps: [
    {
      id: 's_1',
      type: 'setValues',
      values: [{ name: 'login', expr: '{user}:{pwd}' }],
    },
    { id: 's_2', type: 'assert', actual: '{pwd}', op: 'matches', expected: '^Sup3r' },
    { id: 's_3', type: 'assert', actual: '{login}', op: 'equals', expected: 'wrong' },
  ],
});

async function run(secrets: MemorySecretStore | EnvSecretStore) {
  const outDir = await mkdtemp(join(tmpdir(), 'saral-pw-'));
  const r = await runTestCase(test, {
    registry: builtinRegistry(),
    projectRoot: outDir,
    outDir,
    secrets,
    retryDelayMs: 1,
    onError: 'continue',
  });
  return { r, json: await readFile(join(outDir, 'result.json'), 'utf8') };
}

describe('Password variables', () => {
  it('come from the keychain, work in expressions, and show *** in logs and results', async () => {
    const store = new MemorySecretStore();
    await store.set('variables', 'LeadPortal', SECRET);
    const { r, json } = await run(store);
    const all = flattenResults(r.steps);
    expect(all.find((s) => s.id === 's_2')?.status).toBe('passed');
    expect(all.find((s) => s.id === 's_1')?.output).toEqual({ login: 'ann:***' });
    expect(all.find((s) => s.id === 's_3')?.error?.message).toContain('ann:***');
    expect(r.variables['login']).toBe('ann:***');
    expect(json).not.toContain(SECRET);
    expect(json).toContain('***');
    // The test file holds only the key.
    const yaml = toYaml(test, TestCaseSchema);
    expect(yaml).toContain('type: password');
    expect(yaml).not.toContain(SECRET);
  });

  it('SARAL_SECRET_VARIABLES_<KEY> wins; a missing value fails the step that uses it', async () => {
    const env = new EnvSecretStore(new MemorySecretStore(), {
      SARAL_SECRET_VARIABLES_LEAD_PORTAL: SECRET,
    });
    expect(flattenResults((await run(env)).r.steps)[1]?.status).toBe('passed');
    const { r } = await run(new MemorySecretStore());
    expect(flattenResults(r.steps)[0]?.error?.message).toMatch(
      /Password variable pwd: no keychain entry "variables\/LeadPortal" and no SARAL_SECRET_VARIABLES_LEAD_PORTAL/,
    );
  });

  it('literal values are refused where a password is declared', () => {
    expect(() =>
      TestCaseSchema.parse({ ...test, parameters: { pwd: { type: 'password', value: 'x' } } }),
    ).toThrow();
  });
});
