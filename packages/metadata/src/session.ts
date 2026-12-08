import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { Connection as SfConnection } from 'jsforce';
import { secretRefOf, type Connection } from '@saral/model';
import { buildJwtAssertion } from './crypto';
import { redact, type SecretStore } from './secrets';

/** Everything the engine needs to drive a logged-in browser or call APIs. */
export interface OrgSession {
  instanceUrl: string;
  accessToken: string;
  apiVersion: string;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface ConnectOptions {
  /** Project root; relative `certPath` is resolved against it. */
  projectRoot?: string;
  fetch?: FetchLike;
}

export interface Connected {
  session: OrgSession;
  conn: SfConnection;
}

export class ConnectionError extends Error {
  override name = 'ConnectionError';
}

interface TokenResponse {
  access_token: string;
  instance_url: string;
  refresh_token?: string;
}

/** POSTs a form to `<loginUrl>/services/oauth2/token`; error text never includes the form body. */
export async function requestToken(
  loginUrl: string,
  form: Record<string, string>,
  fetchImpl: FetchLike = fetch,
): Promise<TokenResponse> {
  const url = new URL('/services/oauth2/token', loginUrl).toString();
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // non-JSON error page; handled below
  }
  if (!res.ok || typeof body.access_token !== 'string' || typeof body.instance_url !== 'string') {
    const reason =
      typeof body.error_description === 'string'
        ? `${String(body.error)}: ${body.error_description}`
        : `HTTP ${res.status}`;
    throw new ConnectionError(`Token request failed (${redact(reason, Object.values(form))})`);
  }
  return body as unknown as TokenResponse;
}

async function requireSecret(
  secrets: SecretStore,
  ref: string,
  key: string,
  hint: string,
): Promise<string> {
  const v = await secrets.get(ref, key);
  if (!v) throw new ConnectionError(`No ${key} in the keychain for "${ref}". ${hint}`);
  return v;
}

function sessionFrom(c: Connection, instanceUrl: string, accessToken: string): Connected {
  const session = { instanceUrl, accessToken, apiVersion: c.apiVersion };
  return {
    session,
    conn: new SfConnection({ instanceUrl, accessToken, version: c.apiVersion }),
  };
}

/** Logs in with any supported connection type and returns a session + jsforce connection. */
export async function connect(
  c: Connection,
  secrets: SecretStore,
  opts: ConnectOptions = {},
): Promise<Connected> {
  const ref = secretRefOf(c);
  const fetchImpl = opts.fetch ?? fetch;
  switch (c.auth) {
    case 'password': {
      const password = await requireSecret(
        secrets,
        ref,
        'password',
        'Edit the connection to set it.',
      );
      const token = (await secrets.get(ref, 'securityToken')) ?? '';
      const conn = new SfConnection({ loginUrl: c.loginUrl, version: c.apiVersion });
      try {
        await conn.login(c.username, password + token);
      } catch (e) {
        throw new ConnectionError(
          `Login failed for ${c.username}: ${redact(String((e as Error).message), [password, token])}`,
        );
      }
      if (!conn.accessToken) throw new ConnectionError('Login returned no session');
      return {
        session: {
          instanceUrl: conn.instanceUrl,
          accessToken: conn.accessToken,
          apiVersion: c.apiVersion,
        },
        conn,
      };
    }
    case 'oauthJwt': {
      let key = await secrets.get(ref, 'privateKey');
      if (!key) {
        const path = isAbsolute(c.certPath)
          ? c.certPath
          : resolve(opts.projectRoot ?? '.', c.certPath);
        try {
          key = await readFile(path, 'utf8');
        } catch {
          throw new ConnectionError(`Cannot read private key at ${c.certPath}`);
        }
      }
      const assertion = buildJwtAssertion(
        { clientId: c.clientId, username: c.username, audience: new URL(c.loginUrl).origin },
        key,
      );
      const t = await requestToken(
        c.loginUrl,
        { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion },
        fetchImpl,
      );
      return sessionFrom(c, t.instance_url, t.access_token);
    }
    case 'oauthWeb': {
      const refreshToken = await requireSecret(
        secrets,
        ref,
        'refreshToken',
        'Click "Authorize…" to sign in through the browser.',
      );
      const t = await requestToken(
        c.loginUrl,
        { grant_type: 'refresh_token', client_id: c.clientId, refresh_token: refreshToken },
        fetchImpl,
      );
      return sessionFrom(c, t.instance_url, t.access_token);
    }
  }
}
