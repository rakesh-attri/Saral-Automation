import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { EnvSecretStore, MemorySecretStore } from '@saral/metadata';
import { ConnectionSchema, type Connection } from '@saral/model';
import { ExecutorRegistry, RunContext, currentUserId, sessionFromBrowser } from './index';

const USER = '005000000000002AAA';

// Integration: needs a real Chromium.
describe('Run as user in a browser', () => {
  let browser: Browser;
  let context: BrowserContext;
  beforeAll(async () => {
    browser = await chromium.launch();
    context = await browser.newContext();
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  it('reads the user from the page and the session from the My Domain sid cookie', async () => {
    const page = await context.newPage();
    await page.setContent(
      `<script>window.$A = { get: (k) => k === '$SObjectType.CurrentUser.Id' ? '${USER}' : null };</script>`,
    );
    expect(await currentUserId(page, 1000)).toBe(USER);
    const plain = await context.newPage();
    await plain.setContent('<p>no Lightning here</p>');
    expect(await currentUserId(plain, 300)).toBeNull();

    await context.addCookies([
      { name: 'sid', value: 'USER_SID', domain: 'acme.my.salesforce.com', path: '/' },
      { name: 'sid', value: 'LIGHTNING_SID', domain: 'acme.lightning.force.com', path: '/' },
    ]);
    expect(await sessionFromBrowser(context, 'https://acme.my.salesforce.com', '62.0')).toEqual({
      instanceUrl: 'https://acme.my.salesforce.com',
      accessToken: 'USER_SID',
      apiVersion: '62.0',
    });
    await expect(
      sessionFromBrowser(context, 'https://other.my.salesforce.com', '62.0'),
    ).rejects.toThrow(/no session/);
  });

  it('the run context gives a Run as user the session of its own browser', async () => {
    const page = await context.newPage();
    await context.addCookies([
      { name: 'sid', value: 'USER_SID', domain: 'acme.my.salesforce.com', path: '/' },
    ]);
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            access_token: 'ADMIN_AT',
            instance_url: 'https://acme.my.salesforce.com',
          }),
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const conns: Record<string, Connection> = {
        Admin: ConnectionSchema.parse({
          name: 'Admin',
          auth: 'oauthClientCredentials',
          clientId: 'CID',
          loginUrl: 'https://acme.my.salesforce.com',
        }),
        AsSales: ConnectionSchema.parse({
          name: 'AsSales',
          auth: 'runAs',
          runAs: { via: 'Admin', user: 'sales@acme.dev' },
        }),
      };
      const ctx = new RunContext({
        test: { id: 't_x', name: 'X', tags: [], steps: [] },
        registry: new ExecutorRegistry(),
        secrets: new EnvSecretStore(new MemorySecretStore(), {
          SARAL_SECRET_ADMIN_CLIENT_SECRET: 'cs',
        }),
        projectRoot: await mkdtemp(join(tmpdir(), 'saral-runas-')),
        settings: {
          autoRetries: 0,
          retryDelayMs: 1,
          headless: true,
          outDir: tmpdir(),
          actionTimeoutMs: 1000,
        },
        resolveConnection: async (n) => {
          const c = conns[n];
          if (!c) throw new Error(n);
          return c;
        },
        // The Saral Recorder hands over its browser, already signed in as the user.
        browser: { connection: 'AsSales', browser: { context, page } },
      });
      const api = await ctx.api('AsSales');
      expect(api.session.accessToken).toBe('USER_SID');
      expect(ctx.redact('token USER_SID')).toBe('token ***');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
