import { describe, expect, it, vi } from 'vitest';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { ConnectionSchema } from '@saral/model';
import {
  MemorySecretStore,
  buildAuthorizeUrl,
  buildJwtAssertion,
  connect,
  pkceChallenge,
  redact,
  requestToken,
  sfOrgDisplay,
  storeSecrets,
  storedSecretKeys,
  waitForCallback,
} from './index';

const okToken = (extra: object = {}) =>
  vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          access_token: 'AT_123',
          instance_url: 'https://x.my.salesforce.com',
          ...extra,
        }),
        { status: 200 },
      ),
  );

describe('crypto', () => {
  it('PKCE S256 matches RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('builds a verifiable RS256 JWT with Salesforce claims', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = buildJwtAssertion(
      { clientId: 'CID', username: 'u@x', audience: 'https://login.salesforce.com', now: 1000 },
      privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    );
    const [h = '', p = '', s = ''] = jwt.split('.');
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({
      iss: 'CID',
      sub: 'u@x',
      aud: 'https://login.salesforce.com',
      exp: 1180,
    });
    const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url');
    expect(ok).toBe(true);
  });
});

describe('secrets', () => {
  it('stores only keys valid for the auth type and reports which are present', async () => {
    const store = new MemorySecretStore();
    const c = ConnectionSchema.parse({ name: 'A', auth: 'oauthWeb', clientId: 'CID' });
    await storeSecrets(c, store, { refreshToken: 'rt', clientSecret: 'cs', privateKey: 'nope' });
    expect([...store.data.keys()].sort()).toEqual(['A:clientSecret', 'A:refreshToken']);
    expect(await storedSecretKeys(c, store)).toEqual(['refreshToken', 'clientSecret']);
    await storeSecrets(c, store, { clientSecret: '' });
    expect(await storedSecretKeys(c, store)).toEqual(['refreshToken']);
  });

  it('redacts sid and known secret values', () => {
    expect(redact('https://x/secur/frontdoor.jsp?sid=00D!abc&retURL=/x')).toBe(
      'https://x/secur/frontdoor.jsp?sid=***&retURL=/x',
    );
    expect(redact('bad pass hunter2', ['hunter2'])).toBe('bad pass ***');
  });
});

describe('token flows', () => {
  it('requestToken surfaces error_description without leaking the form', async () => {
    const f = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'expired' }), {
          status: 400,
        }),
    );
    await expect(
      requestToken('https://login.salesforce.com', { refresh_token: 'SECRET_RT' }, f),
    ).rejects.toThrow('invalid_grant: expired');
  });

  it('oauthWeb connect uses the keychain refresh token', async () => {
    const store = new MemorySecretStore();
    await store.set('W', 'refreshToken', 'RT');
    const f = okToken();
    const c = ConnectionSchema.parse({ name: 'W', auth: 'oauthWeb', clientId: 'CID' });
    const { session } = await connect(c, store, { fetch: f });
    expect(session).toEqual({
      instanceUrl: 'https://x.my.salesforce.com',
      accessToken: 'AT_123',
      apiVersion: '62.0',
    });
    const body = new URLSearchParams(
      String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('RT');
  });

  it('oauthWeb connect without a refresh token asks to authorize', async () => {
    const c = ConnectionSchema.parse({ name: 'W', auth: 'oauthWeb', clientId: 'CID' });
    await expect(connect(c, new MemorySecretStore())).rejects.toThrow(/Authorize/);
  });

  it('oauthJwt connect posts a jwt-bearer assertion', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const store = new MemorySecretStore();
    await store.set(
      'J',
      'privateKey',
      privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    );
    const f = okToken();
    const c = ConnectionSchema.parse({
      name: 'J',
      auth: 'oauthJwt',
      clientId: 'CID',
      username: 'u@x',
      certPath: 'certs/server.key',
      loginUrl: 'https://test.salesforce.com',
    });
    await connect(c, store, { fetch: f });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://test.salesforce.com/services/oauth2/token');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(body.get('assertion')?.split('.')).toHaveLength(3);
  });

  it('client credentials posts client_id/secret to the My Domain token endpoint', async () => {
    const store = new MemorySecretStore();
    await store.set('CC', 'clientSecret', 'CS');
    const f = okToken();
    const c = ConnectionSchema.parse({
      name: 'CC',
      auth: 'oauthClientCredentials',
      clientId: 'CID',
      loginUrl: 'https://acme.my.salesforce.com',
    });
    await connect(c, store, { fetch: f });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://acme.my.salesforce.com/services/oauth2/token');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('client_credentials');
    expect(body.get('client_secret')).toBe('CS');
  });

  it('client credentials fails clearly without a stored secret', async () => {
    const c = ConnectionSchema.parse({
      name: 'CC',
      auth: 'oauthClientCredentials',
      clientId: 'CID',
      loginUrl: 'https://acme.my.salesforce.com',
    });
    await expect(connect(c, new MemorySecretStore())).rejects.toThrow(/No clientSecret/);
  });

  it('sfCli connect uses the CLI session', async () => {
    const c = ConnectionSchema.parse({ name: 'S', auth: 'sfCli', alias: 'saral-dev' });
    const display = vi.fn(async () => ({
      accessToken: 'AT',
      instanceUrl: 'https://a.my.salesforce.com',
    }));
    const { session } = await connect(c, new MemorySecretStore(), { sfOrgDisplay: display });
    expect(display).toHaveBeenCalledWith('saral-dev');
    expect(session).toEqual({
      instanceUrl: 'https://a.my.salesforce.com',
      accessToken: 'AT',
      apiVersion: '62.0',
    });
  });
});

describe('sfOrgDisplay', () => {
  const exec = (stdout: string, stderr = '', code = 0) =>
    vi.fn(async () => ({ stdout, stderr, code }));

  it('parses sf org display --json', async () => {
    const e = exec(
      JSON.stringify({
        status: 0,
        result: { accessToken: '00Dx!x', instanceUrl: 'https://a', username: 'u' },
      }),
    );
    await expect(sfOrgDisplay('dev', e)).resolves.toEqual({
      accessToken: '00Dx!x',
      instanceUrl: 'https://a',
      username: 'u',
    });
    expect(e).toHaveBeenCalledWith('sf', ['org', 'display', '--target-org', 'dev', '--json']);
  });

  it('strips ANSI colours from sf output', async () => {
    const coloured = `[97m${JSON.stringify({ status: 0, result: { accessToken: '00Dx!AQ.t', instanceUrl: 'https://a' } })}[39m`;
    await expect(sfOrgDisplay('dev', exec(coloured))).resolves.toMatchObject({
      accessToken: '00Dx!AQ.t',
    });
  });

  it('falls back to show-access-token when org display hides the token', async () => {
    const hidden = JSON.stringify({
      status: 0,
      result: { accessToken: '[REDACTED]', instanceUrl: 'https://a' },
    });
    const token = JSON.stringify({ status: 0, result: { accessToken: '00Dx!AQ.real' } });
    const e = vi
      .fn()
      .mockResolvedValueOnce({ stdout: hidden, stderr: '', code: 0 })
      .mockResolvedValueOnce({ stdout: token, stderr: '', code: 0 });
    await expect(sfOrgDisplay('dev', e)).resolves.toMatchObject({
      accessToken: '00Dx!AQ.real',
      instanceUrl: 'https://a',
    });
    expect(e).toHaveBeenLastCalledWith('sf', [
      'org',
      'auth',
      'show-access-token',
      '--target-org',
      'dev',
      '--json',
    ]);
  });

  it('explains a missing session and a missing CLI', async () => {
    await expect(
      sfOrgDisplay(
        'dev',
        exec(JSON.stringify({ status: 1, message: 'No authorization found' }), '', 1),
      ),
    ).rejects.toThrow(/sf org login web --alias dev/);
    await expect(
      sfOrgDisplay('dev', exec('', "'sf' is not recognized as an internal or external command", 1)),
    ).rejects.toThrow(/Install the Salesforce CLI/);
  });

  it('rejects unsafe aliases before running anything', async () => {
    const e = exec('{}');
    await expect(sfOrgDisplay('dev & calc', e)).rejects.toThrow(/Invalid/);
    expect(e).not.toHaveBeenCalled();
  });
});

describe('oauth web callback', () => {
  const c = ConnectionSchema.parse({
    name: 'W',
    auth: 'oauthWeb',
    clientId: 'CID',
    callbackPort: 1717,
  });

  it('authorize URL carries PKCE and local redirect', () => {
    if (c.auth !== 'oauthWeb') throw new Error();
    const u = new URL(buildAuthorizeUrl(c, { state: 'st', challenge: 'ch' }));
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe('http://localhost:1717/callback');
    expect(u.searchParams.get('state')).toBe('st');
  });

  it('resolves the code on a matching state', async () => {
    const cb = waitForCallback(47811, 'good', 5000);
    await cb.ready;
    await fetch('http://127.0.0.1:47811/callback?code=CODE1&state=good');
    await expect(cb.code).resolves.toBe('CODE1');
  });

  it('rejects on state mismatch and on error param', async () => {
    const a = waitForCallback(47812, 'good', 5000);
    await a.ready;
    await fetch('http://127.0.0.1:47812/callback?code=X&state=bad');
    await expect(a.code).rejects.toThrow('state mismatch');
    const b = waitForCallback(47813, 'good', 5000);
    await b.ready;
    await fetch('http://127.0.0.1:47813/callback?error=access_denied&state=good');
    await expect(b.code).rejects.toThrow('access_denied');
  });
});
