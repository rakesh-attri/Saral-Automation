import { mkdtemp } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemorySecretStore, type Connected } from '@saral/metadata';
import { ConnectionSchema } from '@saral/model';
import { ExecutorRegistry, RunContext } from './index';
import type { SessionStore } from './sessions';

// A stand-in for a Lightning home page: what launchWithCookies waits for.
let server: Server;
let url = '';
beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Home</title><one-app-nav-bar>Sales</one-app-nav-bar>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('saved session reuse (B15)', () => {
  it('takes the API session from the reused browser, with no second login', async () => {
    const sid = {
      name: 'sid',
      value: '00Dx0000000TEST!SID',
      domain: '127.0.0.1',
      path: '/',
      expires: -1,
      httpOnly: true,
      secure: false,
      sameSite: 'Lax' as const,
    };
    const sessions = {
      load: vi.fn(async () => ({ instanceUrl: url, state: { cookies: [sid], origins: [] } })),
      save: vi.fn(async () => undefined),
      drop: vi.fn(async () => undefined),
    } as unknown as SessionStore;
    const openApi = vi.fn(async () => ({}) as Connected);
    const ctx = new RunContext({
      test: { id: 't_x', name: 'X', tags: [], steps: [] },
      registry: new ExecutorRegistry(),
      secrets: new MemorySecretStore(),
      projectRoot: await mkdtemp(join(tmpdir(), 'saral-reuse-')),
      settings: {
        autoRetries: 0,
        retryDelayMs: 1,
        headless: true,
        outDir: await mkdtemp(join(tmpdir(), 'saral-reuse-out-')),
        actionTimeoutMs: 1000,
        sessions,
      },
      resolveConnection: async () =>
        ConnectionSchema.parse({ name: 'Dev', auth: 'sfCli', alias: 'dev' }),
      openApi,
    });
    try {
      const b = await ctx.browser('Dev');
      // The browser came from the saved session, not from an API login…
      expect(b.page.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/lightning\//);
      // …and the API session is the browser's own: no CLI / OAuth login, which took the first
      // API step past its time limit (and, done in the background, slowed the browsers).
      const api = await ctx.api('Dev');
      expect(api.session).toMatchObject({ instanceUrl: url, accessToken: sid.value });
      expect(openApi).not.toHaveBeenCalled();
      expect(ctx.redact(`token ${sid.value}`)).toBe('token ***');
    } finally {
      await ctx.close();
    }
  }, 60_000);
});
