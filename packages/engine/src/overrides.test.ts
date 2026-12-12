import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemorySecretStore } from '@saral/metadata';
import {
  ConnectionSchema,
  EnvironmentSchema,
  applyOverride,
  parseYaml,
  toYaml,
} from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';
import { ExecutorRegistry, runTest, type StepExecutor } from './index';

/** `assert` stands in for a UI step: its output is the user the connection signs in as. */
const whoAmI: StepExecutor = {
  type: 'assert',
  schema: z.any(),
  async execute(_step, ctx) {
    const c = await ctx.connection('Admin');
    return { output: c.auth === 'oauthJwt' ? c.username : c.auth };
  },
};

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'saral-env-'));
  await saveFile(root, 'saral.project.yaml', 'project', {
    name: 'Env',
    version: 1,
    defaultEnvironment: 'dev',
  });
  await saveFile(root, 'connections/AdminJwt.yaml', 'connection', {
    name: 'AdminJwt',
    auth: 'oauthJwt',
    clientId: 'CID',
    username: 'admin@dev.example',
    certPath: 'server.key',
  });
  await saveFile(root, 'environments/dev.yaml', 'environment', {
    name: 'dev',
    connections: { Admin: 'AdminJwt' },
  });
  await saveFile(root, 'environments/uat.yaml', 'environment', {
    name: 'uat',
    connections: { Admin: 'AdminJwt' },
    overrides: {
      AdminJwt: { username: 'qa@uat.example', loginUrl: 'https://test.salesforce.com' },
    },
  });
  await saveFile(root, 'tests/who.test.yaml', 'test', {
    id: 't_who',
    name: 'Who',
    steps: [{ id: 's_1', type: 'assert', actual: 'x', op: 'equals' }],
  });
  return root;
}

describe('environment overrides', () => {
  it('one test uses a different user per environment, with no change to the test', async () => {
    const root = await project();
    const test = join(root, 'tests/who.test.yaml');
    const before = await readFile(test, 'utf8');
    const opts = {
      registry: new ExecutorRegistry().register(whoAmI),
      secrets: new MemorySecretStore(),
    };
    const dev = await runTest(test, 'dev', opts);
    const uat = await runTest(test, 'uat', opts);
    expect(dev.steps[0]?.output).toBe('admin@dev.example');
    expect(uat.steps[0]?.output).toBe('qa@uat.example');
    expect(await readFile(test, 'utf8')).toBe(before);
  });

  it('round-trips through YAML save and load', async () => {
    const root = await project();
    for (const env of ['dev', 'uat']) {
      const path = `environments/${env}.yaml`;
      const loaded = await loadFile(root, path, 'environment');
      await saveFile(root, `${path}.copy.yaml`, 'environment', loaded);
      expect(await loadFile(root, `${path}.copy.yaml`, 'environment')).toEqual(loaded);
    }
    const uat = await loadFile(root, 'environments/uat.yaml', 'environment');
    expect(uat.overrides?.['AdminJwt']?.username).toBe('qa@uat.example');
    // A file without overrides gains no `overrides` key on save.
    expect(await readFile(join(root, 'environments/dev.yaml'), 'utf8')).not.toContain('overrides');
  });

  it('rejects secrets and keys that do not fit the auth type', () => {
    expect(() =>
      parseYaml(
        'name: x\noverrides:\n  A:\n    clientSecret: nope\n',
        EnvironmentSchema,
        'environments/x.yaml',
      ),
    ).toThrow(/clientSecret/);
    const cli = ConnectionSchema.parse({ name: 'C', auth: 'sfCli', alias: 'a' });
    expect(applyOverride(cli, { alias: 'b' })).toMatchObject({ alias: 'b' });
    expect(() => applyOverride(cli, { username: 'u@x' })).toThrow(
      /Environment override for connection "C" \(sfCli\)/,
    );
    expect(toYaml(EnvironmentSchema.parse({ name: 'x' }), EnvironmentSchema, 'x')).not.toContain(
      'overrides',
    );
  });
});
