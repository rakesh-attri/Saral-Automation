import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { secretRefOf, type Connection } from '@saral/model';
import { createPkce } from './crypto';
import { ConnectionError, requestToken, type FetchLike } from './session';
import type { SecretStore } from './secrets';

type WebConnection = Extract<Connection, { auth: 'oauthWeb' }>;

export interface AuthorizeWebOptions {
  /** Opens the authorize URL in the user's browser (Electron: shell.openExternal). */
  openExternal: (url: string) => Promise<void> | void;
  timeoutMs?: number;
  fetch?: FetchLike;
}

export const redirectUri = (port: number) => `http://localhost:${port}/callback`;

export function buildAuthorizeUrl(
  c: WebConnection,
  p: { state: string; challenge: string },
): string {
  const url = new URL('/services/oauth2/authorize', c.loginUrl);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: c.clientId,
    redirect_uri: redirectUri(c.callbackPort),
    scope: 'api refresh_token web',
    state: p.state,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

const page = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>SaralAutomation</title><p>${msg}</p>`;

/** Waits for one `/callback` hit on the local redirect server and returns the auth code. */
export function waitForCallback(
  port: number,
  state: string,
  timeoutMs: number,
): { code: Promise<string>; ready: Promise<void>; close: () => void } {
  let server: Server | undefined;
  let timer: NodeJS.Timeout | undefined;
  const close = () => {
    if (timer) clearTimeout(timer);
    server?.close();
  };
  let onReady!: () => void;
  let onReadyErr!: (e: Error) => void;
  const ready = new Promise<void>((res, rej) => {
    onReady = res;
    onReadyErr = rej;
  });
  const code = new Promise<string>((resolve, reject) => {
    const fail = (e: Error) => {
      close();
      reject(e);
    };
    server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', `http://localhost:${port}`);
      if (u.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const err = u.searchParams.get('error');
      const got = u.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html' });
      if (err) {
        res.end(page('Authorization failed. You can close this tab.'));
        fail(new ConnectionError(`Authorization denied: ${err}`));
      } else if (u.searchParams.get('state') !== state) {
        res.end(page('State mismatch. You can close this tab.'));
        fail(new ConnectionError('OAuth state mismatch'));
      } else if (!got) {
        res.end(page('No code received.'));
        fail(new ConnectionError('No authorization code received'));
      } else {
        res.end(page('Connected to SaralAutomation. You can close this tab.'));
        close();
        resolve(got);
      }
    });
    server.on('error', (e) => {
      onReadyErr(e);
      fail(new ConnectionError(`Cannot listen on port ${port}: ${e.message}`));
    });
    server.listen(port, '127.0.0.1', onReady);
    timer = setTimeout(
      () => fail(new ConnectionError('Timed out waiting for authorization')),
      timeoutMs,
    );
  });
  code.catch(() => undefined); // callers await it; avoid unhandled rejection before they attach
  return { code, ready, close };
}

/**
 * OAuth Web Server flow with PKCE and a local redirect. Stores the refresh token in the keychain.
 */
export async function authorizeWeb(
  c: WebConnection,
  secrets: SecretStore,
  opts: AuthorizeWebOptions,
): Promise<void> {
  const pkce = createPkce();
  const state = randomBytes(16).toString('hex');
  const cb = waitForCallback(c.callbackPort, state, opts.timeoutMs ?? 5 * 60_000);
  await cb.ready;
  try {
    await opts.openExternal(buildAuthorizeUrl(c, { state, challenge: pkce.challenge }));
  } catch (e) {
    cb.close();
    throw e;
  }
  const code = await cb.code;
  const clientSecret = await secrets.get(secretRefOf(c), 'clientSecret');
  const t = await requestToken(
    c.loginUrl,
    {
      grant_type: 'authorization_code',
      code,
      client_id: c.clientId,
      redirect_uri: redirectUri(c.callbackPort),
      code_verifier: pkce.verifier,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    },
    opts.fetch,
  );
  if (!t.refresh_token)
    throw new ConnectionError('No refresh token returned; add the refresh_token scope to the app');
  await secrets.set(secretRefOf(c), 'refreshToken', t.refresh_token);
}
