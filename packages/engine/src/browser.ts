import { chromium, type BrowserContext, type Page } from 'playwright';
import { redact, type OrgSession } from '@saral/metadata';

export interface LaunchOptions {
  /** Persistent profile dir; keeps cookies between launches. */
  userDataDir: string;
  headless?: boolean;
  /** Path opened after login. */
  startPath?: string;
  timeoutMs?: number;
}

export interface LoggedInBrowser {
  context: BrowserContext;
  page: Page;
}

export const LIGHTNING_HOME = '/lightning/page/home';

/** frontdoor.jsp URL that turns a session id into browser cookies (no password typing). */
export function frontdoorUrl(session: OrgSession, startPath = LIGHTNING_HOME): string {
  const url = new URL('/secur/frontdoor.jsp', session.instanceUrl);
  url.searchParams.set('sid', session.accessToken);
  url.searchParams.set('retURL', startPath);
  return url.toString();
}

/** Launches Chromium with a persistent context and logs in through frontdoor.jsp. */
export async function launchLoggedIn(
  session: OrgSession,
  opts: LaunchOptions,
): Promise<LoggedInBrowser> {
  const timeout = opts.timeoutMs ?? 60_000;
  const startPath = opts.startPath ?? LIGHTNING_HOME;
  const context = await chromium.launchPersistentContext(opts.userDataDir, {
    headless: opts.headless ?? false,
    viewport: null,
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(frontdoorUrl(session, startPath), { timeout });
    if (startPath.startsWith('/lightning')) {
      await page.waitForURL(/\/lightning\//, { timeout });
      await page.locator('one-app-nav-bar, .slds-global-header').first().waitFor({ timeout });
    }
    return { context, page };
  } catch (e) {
    await context.close();
    // No `cause`: the original message can contain the session id; we rethrow a redacted copy.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      `Browser login failed: ${redact(String((e as Error).message), [session.accessToken])}`,
    );
  }
}
