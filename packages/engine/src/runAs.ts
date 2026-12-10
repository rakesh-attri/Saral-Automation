import type { BrowserContext, Page } from 'playwright';
import { redact, type Connected, type OrgSession } from '@saral/metadata';
import type { RunAs } from '@saral/model';
import {
  LIGHTNING_HOME,
  launchLoggedIn,
  type LaunchOptions,
  type LoggedInBrowser,
} from './browser';

/** The user a Run as user connection signs in as. */
export interface RunAsTarget {
  orgId: string;
  userId: string;
  username: string;
  /** Experience Cloud site to open as the user (its Network id and URL path prefix). */
  site?: { name: string; networkId: string; pathPrefix: string };
}

/** What `resolveRunAsUser` needs from the admin connection (jsforce `Connection`). */
export interface QueryConnection {
  query(soql: string): PromiseLike<{ records: unknown[] }>;
}

const USER_ID = /^005[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;
const soqlString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** 15-character form, for comparing 15- and 18-character ids. */
export const id15 = (id: string) => id.slice(0, 15);

/** Looks up the org id and the active user (by username or `005…` id) with the admin connection. */
export async function resolveRunAsUser(admin: QueryConnection, runAs: RunAs): Promise<RunAsTarget> {
  const user = runAs.user.trim();
  const where = USER_ID.test(user) ? `Id = ${soqlString(user)}` : `Username = ${soqlString(user)}`;
  const [org, users] = await Promise.all([
    admin.query('SELECT Id FROM Organization LIMIT 1'),
    admin.query(`SELECT Id, Username, IsActive FROM User WHERE ${where} LIMIT 1`),
  ]);
  const orgId = (org.records[0] as { Id?: string } | undefined)?.Id;
  const u = users.records[0] as { Id: string; Username: string; IsActive: boolean } | undefined;
  if (!orgId) throw new Error(`Run as user: cannot read the org id through "${runAs.via}"`);
  if (!u) throw new Error(`Run as user: no user "${user}" in the org of "${runAs.via}"`);
  if (!u.IsActive) throw new Error(`Run as user: ${u.Username} is not active`);
  const target: RunAsTarget = { orgId, userId: u.Id, username: u.Username };
  if (runAs.site) {
    const nets = await admin
      .query(`SELECT Id, UrlPathPrefix FROM Network WHERE Name = ${soqlString(runAs.site)} LIMIT 1`)
      .then(
        (r) => r,
        () => ({ records: [] }),
      );
    const n = nets.records[0] as { Id: string; UrlPathPrefix: string | null } | undefined;
    if (!n)
      throw new Error(
        `Run as user: no Experience Cloud site "${runAs.site}" (Digital Experiences must be enabled)`,
      );
    target.site = { name: runAs.site, networkId: n.Id, pathPrefix: n.UrlPathPrefix ?? '' };
  }
  return target;
}

/**
 * Salesforce's "log in as user" path, opened with the admin's browser session. It needs Setup →
 * Login Access Policies → "Administrators Can Log in as Any User" (or the user granting access).
 */
export function loginAsPath(t: RunAsTarget, startPath = LIGHTNING_HOME): string {
  // Experience Cloud: "log in to the site as user" goes through the same servlet with the site.
  if (t.site)
    return `/servlet/servlet.su?${new URLSearchParams({
      oid: t.orgId,
      retURL: '/',
      sunetworkid: t.site.networkId,
      sunetworkuserid: t.userId,
    }).toString()}`;
  const q = new URLSearchParams({
    oid: t.orgId,
    suorgadminid: t.userId,
    retURL: '/',
    targetURL: startPath,
  });
  return `/servlet/servlet.su?${q.toString()}`;
}

/** Id of the user the Lightning page belongs to (from the page's own user context). */
export async function currentUserId(page: Page, timeoutMs = 30_000): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const id = await page
      .evaluate(() => {
        const a = (window as unknown as { $A?: { get(k: string): unknown } }).$A;
        const v = a?.get('$SObjectType.CurrentUser.Id');
        return typeof v === 'string' ? v : null;
      })
      .catch(() => null);
    if (id || Date.now() > deadline) return id;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** API session of the browser's signed-in user (the `sid` cookie of the org's My Domain). */
export async function sessionFromBrowser(
  context: BrowserContext,
  instanceUrl: string,
  apiVersion: string,
): Promise<OrgSession> {
  const host = new URL(instanceUrl).hostname;
  const sid = (await context.cookies(instanceUrl)).find(
    (c) => c.name === 'sid' && host.endsWith(c.domain.replace(/^\./, '')),
  );
  if (!sid) throw new Error('Run as user: the browser has no session for the org');
  return { instanceUrl, accessToken: sid.value, apiVersion };
}

/**
 * Opens a browser signed in as the Run as user: frontdoor login with the admin session, then
 * Salesforce's log-in-as-user, then checks the page belongs to that user (never runs as the admin).
 */
export async function launchAsUser(
  admin: Connected,
  target: RunAsTarget,
  opts: LaunchOptions,
): Promise<LoggedInBrowser> {
  const startPath = opts.startPath ?? LIGHTNING_HOME;
  const timeout = opts.timeoutMs ?? 60_000;
  const b = await launchLoggedIn(admin.session, {
    ...opts,
    startPath: loginAsPath(target, startPath),
    waitForLightning: false,
  });
  try {
    await b.page.waitForURL((u) => !/servlet\.su|frontdoor\.jsp/.test(u.pathname), { timeout });
    if (target.site) {
      // The site home page (…/<prefix>/s/), signed in as the member.
      const home = new RegExp(`/${target.site.pathPrefix ? `${target.site.pathPrefix}/` : ''}s/`);
      await b.page.waitForURL((u) => home.test(u.pathname), { timeout });
      const now = await currentUserId(b.page, 15_000);
      if (now && id15(now) !== id15(target.userId))
        throw new Error(`the site page belongs to user ${now}, not ${target.userId}`);
      return b;
    }
    if (!/\/lightning\//.test(b.page.url())) {
      await b.page.goto(new URL(startPath, admin.session.instanceUrl).toString(), {
        timeout,
        waitUntil: 'domcontentloaded',
      });
      await b.page.waitForURL(/\/lightning\//, { timeout });
    }
    await b.page.locator('one-app-nav-bar, .slds-global-header').first().waitFor({ timeout });
    const now = await currentUserId(b.page, timeout);
    if (!now || id15(now) !== id15(target.userId))
      throw new Error(
        `the page belongs to user ${now ?? '(unknown)'}, not ${target.userId}. Check Setup → Login Access Policies → "Administrators Can Log in as Any User"`,
      );
    return b;
  } catch (e) {
    await b.context.close();
    // No `cause`: Playwright messages can hold the frontdoor URL; we rethrow a redacted copy.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      `Run as ${target.username} failed: ${redact((e as Error).message, [admin.session.accessToken])}`,
    );
  }
}
