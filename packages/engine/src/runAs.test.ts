import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { EnvSecretStore, MemorySecretStore } from '@saral/metadata';
import { ConnectionSchema, applyOverride, type Connection } from '@saral/model';
import {
  ExecutorRegistry,
  RunContext,
  currentUserId,
  id15,
  loginAsPath,
  resolveRunAsUser,
  sessionFromBrowser,
  type QueryConnection,
} from './index';

const ORG = '00D000000000001AAA';
const USER = '005000000000002AAA';

function fakeAdmin(users: Record<string, unknown>[]): QueryConnection & { soql: string[] } {
  const soql: string[] = [];
  return {
    soql,
    query: (q: string) => {
      soql.push(q);
      return Promise.resolve({
        records: q.includes('FROM Organization') ? [{ Id: ORG }] : users,
      });
    },
  };
}

describe('Run as user connections', () => {
  it('validate, and refuse their own name as the admin connection', () => {
    const c = ConnectionSchema.parse({
      name: 'AsSales',
      auth: 'runAs',
      runAs: { via: 'AdminDev', user: 'sales@acme.dev' },
    });
    expect(c).toMatchObject({ auth: 'runAs', runAs: { via: 'AdminDev', user: 'sales@acme.dev' } });
    expect(() =>
      ConnectionSchema.parse({ name: 'A', auth: 'runAs', runAs: { via: 'A', user: 'u' } }),
    ).toThrow(/different admin connection/);
    expect(() =>
      ConnectionSchema.parse({ name: 'A', auth: 'runAs', runAs: { via: 'B' } }),
    ).toThrow();
  });

  it('an environment override can change only the user', () => {
    const c = ConnectionSchema.parse({
      name: 'AsSales',
      auth: 'runAs',
      runAs: { via: 'AdminDev', user: 'dev.sales@acme.dev' },
    });
    expect(applyOverride(c, { runAs: { user: 'uat.sales@acme.dev' } })).toMatchObject({
      runAs: { via: 'AdminDev', user: 'uat.sales@acme.dev' },
    });
  });
});

describe('resolveRunAsUser', () => {
  it('finds an active user by username (quoted safely) or id', async () => {
    const admin = fakeAdmin([{ Id: USER, Username: "o'neil@acme.dev", IsActive: true }]);
    expect(await resolveRunAsUser(admin, { via: 'Admin', user: " o'neil@acme.dev " })).toEqual({
      orgId: ORG,
      userId: USER,
      username: "o'neil@acme.dev",
    });
    expect(admin.soql[1]).toBe(
      "SELECT Id, Username, IsActive FROM User WHERE Username = 'o\\'neil@acme.dev' LIMIT 1",
    );
    const byId = fakeAdmin([{ Id: USER, Username: 'u@x', IsActive: true }]);
    await resolveRunAsUser(byId, { via: 'Admin', user: USER });
    expect(byId.soql[1]).toContain(`WHERE Id = '${USER}'`);
  });

  it('fails for a missing or inactive user', async () => {
    await expect(resolveRunAsUser(fakeAdmin([]), { via: 'Admin', user: 'x@y' })).rejects.toThrow(
      'Run as user: no user "x@y" in the org of "Admin"',
    );
    await expect(
      resolveRunAsUser(fakeAdmin([{ Id: USER, Username: 'x@y', IsActive: false }]), {
        via: 'Admin',
        user: 'x@y',
      }),
    ).rejects.toThrow('x@y is not active');
  });

  it('builds the log-in-as path to the start page', () => {
    const u = new URL(loginAsPath({ orgId: ORG, userId: USER, username: 'u' }), 'https://x');
    expect(u.pathname).toBe('/servlet/servlet.su');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      oid: ORG,
      suorgadminid: USER,
      retURL: '/',
      targetURL: '/lightning/page/home',
    });
    expect(id15(USER)).toBe('005000000000002');
  });
});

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
