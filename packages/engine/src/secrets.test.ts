import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { EnvSecretStore, MemorySecretStore } from '@saral/metadata';
import { ConnectionSchema, TestCaseSchema, type Step } from '@saral/model';
import { ExecutorRegistry, runTestCase, type StepExecutor } from './index';

const SECRET = 'env-only-client-secret-42';
const env = { SARAL_SECRET_CC_CLIENT_SECRET: SECRET };
const cc = ConnectionSchema.parse({
  name: 'CC',
  auth: 'oauthClientCredentials',
  clientId: 'CID',
  loginUrl: 'https://acme.my.salesforce.com',
});

afterEach(() => vi.unstubAllGlobals());

/** `setValues` stands in for any step: it reads the secret, logs it, and fails with it. */
const leaky: StepExecutor = {
  type: 'setValues',
  schema: z.any(),
  async execute(_step, ctx) {
    const v = await ctx.secrets.get('CC', 'clientSecret');
    ctx.log(`using ${v}`);
    throw new Error(`rejected ${v}`);
  },
};

/** `assert` stands in for an API step: it connects through the run's connection. */
const apiStep: StepExecutor = {
  type: 'assert',
  schema: z.any(),
  async execute(_step, ctx) {
    const { session } = await ctx.api('CC');
    return { output: session.instanceUrl };
  },
};

async function run(steps: unknown[]) {
  const root = await mkdtemp(join(tmpdir(), 'saral-secrets-'));
  return runTestCase(TestCaseSchema.parse({ id: 't_sec', name: 'Secrets', steps }), {
    registry: new ExecutorRegistry().register(leaky).register(apiStep),
    projectRoot: root,
    secrets: new EnvSecretStore(new MemorySecretStore(), env),
    connections: { CC: cc },
    retryDelayMs: 1,
  });
}

describe('secrets from env vars in a run', () => {
  it('keychain empty + env var set → the connection resolves', async () => {
    const f = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ access_token: 'AT_9', instance_url: 'https://acme.my.salesforce.com' }),
        ),
    );
    vi.stubGlobal('fetch', f);
    const r = await run([{ id: 's_1', type: 'assert', actual: 'x', op: 'equals' }]);
    expect(r.status).toBe('passed');
    expect(r.steps[0]?.output).toBe('https://acme.my.salesforce.com');
    const body = new URLSearchParams(
      String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect(body.get('client_secret')).toBe(SECRET);
  });

  it('a secret read during a run appears in no log or result', async () => {
    const r = await run([{ id: 's_1', type: 'setValues', values: [{ name: 'a', expr: '1' }] }]);
    expect(r.status).toBe('failed');
    expect(r.steps[0]?.logs).toEqual(['using ***']);
    expect(r.steps[0]?.error?.message).toBe('rejected ***');
    const onDisk = await readFile(join(r.outDir, 'result.json'), 'utf8');
    expect(onDisk).not.toContain(SECRET);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it('a rejected env secret is not in the step error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: 'invalid_client', error_description: `no ${SECRET}` }),
            { status: 400 },
          ),
      ),
    );
    const r = await run([{ id: 's_1', type: 'assert', actual: 'x', op: 'equals' }] as Step[]);
    expect(r.steps[0]?.error?.message).toMatch(/invalid_client/);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
});
