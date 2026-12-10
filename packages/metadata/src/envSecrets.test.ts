import { describe, expect, it, vi } from 'vitest';
import { ConnectionSchema } from '@saral/model';
import {
  EnvSecretStore,
  MemorySecretStore,
  connect,
  observedSecretStore,
  secretEnvName,
} from './index';

const cc = ConnectionSchema.parse({
  name: 'AdminDev',
  auth: 'oauthClientCredentials',
  clientId: 'CID',
  loginUrl: 'https://acme.my.salesforce.com',
});

const tokenFetch = (status = 200, body: object = {}) =>
  vi.fn(
    async () =>
      new Response(
        JSON.stringify(
          status === 200
            ? { access_token: 'AT_1', instance_url: 'https://acme.my.salesforce.com' }
            : body,
        ),
        { status },
      ),
  );

const sentSecret = (f: ReturnType<typeof tokenFetch>) =>
  new URLSearchParams(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body)).get(
    'client_secret',
  );

describe('secretEnvName', () => {
  it('builds SARAL_SECRET_<REF>_<KEY> in upper snake case', () => {
    expect(secretEnvName('AdminDev', 'clientSecret')).toBe('SARAL_SECRET_ADMINDEV_CLIENT_SECRET');
    expect(secretEnvName('uat.admin-1', 'refreshToken')).toBe(
      'SARAL_SECRET_UAT_ADMIN_1_REFRESH_TOKEN',
    );
    expect(secretEnvName('J', 'privateKey')).toBe('SARAL_SECRET_J_PRIVATE_KEY');
  });
});

describe('EnvSecretStore', () => {
  it('keychain empty + env var set → the connection resolves', async () => {
    const store = new EnvSecretStore(new MemorySecretStore(), {
      SARAL_SECRET_ADMINDEV_CLIENT_SECRET: 'from-env',
    });
    const f = tokenFetch();
    const { session } = await connect(cc, store, { fetch: f });
    expect(session.accessToken).toBe('AT_1');
    expect(sentSecret(f)).toBe('from-env');
  });

  it('both set → the env var wins', async () => {
    const keychain = new MemorySecretStore();
    await keychain.set('AdminDev', 'clientSecret', 'from-keychain');
    const store = new EnvSecretStore(keychain, {
      SARAL_SECRET_ADMINDEV_CLIENT_SECRET: 'from-env',
    });
    const f = tokenFetch();
    await connect(cc, store, { fetch: f });
    expect(sentSecret(f)).toBe('from-env');
  });

  it('env var unset or empty → the keychain is the default', async () => {
    const keychain = new MemorySecretStore();
    await keychain.set('AdminDev', 'clientSecret', 'from-keychain');
    const store = new EnvSecretStore(keychain, { SARAL_SECRET_ADMINDEV_CLIENT_SECRET: '' });
    const f = tokenFetch();
    await connect(cc, store, { fetch: f });
    expect(sentSecret(f)).toBe('from-keychain');
  });

  it('writes and deletes go to the keychain only', async () => {
    const keychain = new MemorySecretStore();
    const env = { SARAL_SECRET_ADMINDEV_CLIENT_SECRET: 'from-env' };
    const store = new EnvSecretStore(keychain, env);
    await store.set('AdminDev', 'clientSecret', 'k');
    expect(await keychain.get('AdminDev', 'clientSecret')).toBe('k');
    await store.delete('AdminDev', 'clientSecret');
    expect(await keychain.get('AdminDev', 'clientSecret')).toBeNull();
    expect(env.SARAL_SECRET_ADMINDEV_CLIENT_SECRET).toBe('from-env');
  });

  it('a rejected env secret never appears in the error', async () => {
    const store = new EnvSecretStore(new MemorySecretStore(), {
      SARAL_SECRET_ADMINDEV_CLIENT_SECRET: 'env-secret-value',
    });
    const f = tokenFetch(400, {
      error: 'invalid_client',
      error_description: 'bad secret env-secret-value',
    });
    const err = await connect(cc, store, { fetch: f }).catch((e: Error) => e);
    expect(String((err as Error).message)).toContain('invalid_client');
    expect(String((err as Error).message)).not.toContain('env-secret-value');
  });
});

describe('observedSecretStore', () => {
  it('reports every value it returns', async () => {
    const seen: string[] = [];
    const inner = new MemorySecretStore();
    await inner.set('A', 'clientSecret', 's1');
    const store = observedSecretStore(inner, (v) => seen.push(v));
    expect(await store.get('A', 'clientSecret')).toBe('s1');
    expect(await store.get('A', 'missing')).toBeNull();
    expect(seen).toEqual(['s1']);
  });
});
