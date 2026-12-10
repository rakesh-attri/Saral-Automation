import { describe, expect, it } from 'vitest';
import { ConnectionSchema, applyOverride } from '@saral/model';
import { id15, loginAsPath, resolveRunAsUser, type QueryConnection } from './index';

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

  it('Experience Cloud site user: finds the site and builds the site log-in-as path', async () => {
    const NET = '0DB000000000001AAA';
    const admin = {
      query: (q: string) =>
        Promise.resolve({
          records: q.includes('FROM Organization')
            ? [{ Id: ORG }]
            : q.includes('FROM Network')
              ? q.includes("'Partners'")
                ? [{ Id: NET, UrlPathPrefix: 'partners' }]
                : []
              : [{ Id: USER, Username: 'p@x', IsActive: true }],
        }),
    };
    const t = await resolveRunAsUser(admin, { via: 'Admin', user: 'p@x', site: 'Partners' });
    expect(t.site).toEqual({ name: 'Partners', networkId: NET, pathPrefix: 'partners' });
    const u = new URL(loginAsPath(t), 'https://x');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      oid: ORG,
      retURL: '/',
      sunetworkid: NET,
      sunetworkuserid: USER,
    });
    await expect(
      resolveRunAsUser(admin, { via: 'Admin', user: 'p@x', site: 'Nope' }),
    ).rejects.toThrow(/no Experience Cloud site "Nope"/);
    expect(
      ConnectionSchema.parse({
        name: 'Portal',
        auth: 'runAs',
        runAs: { via: 'Admin', user: 'p@x', site: 'Partners' },
      }),
    ).toMatchObject({ runAs: { site: 'Partners' } });
  });
});
