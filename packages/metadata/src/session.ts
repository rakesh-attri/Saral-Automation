import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { Connection as SfConnection } from 'jsforce';
import { secretRefOf, type Connection } from '@saral/model';
import { buildJwtAssertion } from './crypto';
import { sfOrgDisplay, type SfCliOrg } from './sfCli';
import { redact, type SecretStore } from './secrets';
import { ConnectionError } from './errors';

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
  /** Override for tests; defaults to running `sf org display`. */
  sfOrgDisplay?: (alias: string) => Promise<SfCliOrg>;
}

export interface Connected {
  session: OrgSession;
  conn: SfConnection;
}

export { ConnectionError };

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
    signal: AbortSignal.timeout(60_000),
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

/** API connection for a session obtained elsewhere (e.g. a browser signed in as a Run as user). */
export function connectedFromSession(session: OrgSession): Connected {
  return {
    session,
    conn: new SfConnection({
      instanceUrl: session.instanceUrl,
      accessToken: session.accessToken,
      version: session.apiVersion,
    }),
  };
}

/** Gets a session for any supported connection type and returns a session + jsforce connection. */
export async function connect(
  c: Connection,
  secrets: SecretStore,
  opts: ConnectOptions = {},
): Promise<Connected> {
  const ref = secretRefOf(c);
  const fetchImpl = opts.fetch ?? fetch;
  switch (c.auth) {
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
      const clientSecret = await secrets.get(ref, 'clientSecret');
      const t = await requestToken(
        c.loginUrl,
        {
          grant_type: 'refresh_token',
          client_id: c.clientId,
          refresh_token: refreshToken,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
        },
        fetchImpl,
      );
      return sessionFrom(c, t.instance_url, t.access_token);
    }
    case 'oauthClientCredentials': {
      const clientSecret = await requireSecret(
        secrets,
        ref,
        'clientSecret',
        'Edit the connection to set the consumer secret.',
      );
      const t = await requestToken(
        c.loginUrl,
        { grant_type: 'client_credentials', client_id: c.clientId, client_secret: clientSecret },
        fetchImpl,
      );
      return sessionFrom(c, t.instance_url, t.access_token);
    }
    case 'sfCli': {
      const org = await (opts.sfOrgDisplay ?? sfOrgDisplay)(c.alias);
      return sessionFrom(c, org.instanceUrl, org.accessToken);
    }
    case 'runAs':
      // The session comes from the browser after signing in through the admin connection.
      throw new ConnectionError(
        `"${c.name}" runs as ${c.runAs.user} through "${c.runAs.via}": connect "${c.runAs.via}" and sign in as the user in a browser (the Engine and the Saral Recorder do this)`,
      );
    case 'web':
      throw new ConnectionError(
        `"${c.name}" is a web connection to ${c.url}; it has no Salesforce API`,
      );
  }
}
