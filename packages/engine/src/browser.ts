import { chromium, firefox, type BrowserContext, type BrowserType, type Page } from 'playwright';
import type { BrowserName, BrowserPermissions } from '@saral/model';
import { redact, type OrgSession } from '@saral/metadata';
import {
  grantAll,
  permissionLaunch,
  withDefaultPermissions,
  writeChromiumContentSettings,
} from './permissions';

export interface LaunchOptions {
  /** Persistent profile dir; keeps cookies between launches. One dir per browser. */
  userDataDir: string;
  /** Default `chromium` (Playwright's bundled build). */
  browser?: BrowserName;
  headless?: boolean;
  /** Path opened after login. */
  startPath?: string;
  /** Wait for the Lightning shell after login. Default: when `startPath` is a Lightning path. */
  waitForLightning?: boolean;
  timeoutMs?: number;
  /** Record a video of every page into this folder. */
  videoDir?: string;
  /** Browser options, proxy and remote grid (plans, project, CLI). */
  extras?: LaunchExtras | undefined;
}

/** Browser options, proxy and remote grid, already resolved (secrets read). */
export interface LaunchExtras {
  args?: string[];
  prefs?: Record<string, string | number | boolean>;
  viewport?: { width: number; height: number };
  slowMoMs?: number;
  proxy?: { server: string; bypass?: string; username?: string; password?: string };
  /** Remote browser: a Playwright WebSocket endpoint, or Chromium over CDP (Selenium Grid 4). */
  remote?: { protocol: 'playwright' | 'cdp'; endpoint: string; headers?: Record<string, string> };
  /** Browser permissions (project); unset ones use the defaults (notifications blocked). */
  permissions?: Partial<BrowserPermissions> | undefined;
}

export interface LoggedInBrowser {
  context: BrowserContext;
  page: Page;
}

export const LIGHTNING_HOME = '/lightning/page/home';
/**
 * Classic mode start page: the UI switcher opens Salesforce Classic, then its home page. Salesforce
 * remembers the choice for the user until a Lightning-mode connection switches back.
 */
export const CLASSIC_HOME = '/ltng/switcher?destination=classic&referrer=%2Fhome%2Fhome.jsp';

/** frontdoor.jsp URL that turns a session id into browser cookies (no password typing). */
export function frontdoorUrl(session: OrgSession, startPath = LIGHTNING_HOME): string {
  const url = new URL('/secur/frontdoor.jsp', session.instanceUrl);
  url.searchParams.set('sid', session.accessToken);
  url.searchParams.set('retURL', startPath);
  return url.toString();
}

/** Browser names `SARAL_BROWSER` accepts. */
const BROWSER_NAMES: readonly BrowserName[] = ['chromium', 'chrome', 'edge', 'firefox'];

/**
 * Browser override from the `SARAL_BROWSER` env var (CI, cross-browser runs): wins over the
 * project setting. Undefined when unset; an unknown name fails loudly.
 */
export function browserFromEnv(env: NodeJS.ProcessEnv = process.env): BrowserName | undefined {
  const v = env['SARAL_BROWSER']?.trim();
  if (!v) return undefined;
  if (!(BROWSER_NAMES as readonly string[]).includes(v))
    throw new Error(`SARAL_BROWSER="${v}": use one of ${BROWSER_NAMES.join(', ')}`);
  return v as BrowserName;
}

/** Playwright browser type and channel for a browser name (default: SARAL_BROWSER, else Chromium). */
export function browserEngine(name: BrowserName = browserFromEnv() ?? 'chromium'): {
  type: BrowserType;
  channel?: string;
} {
  switch (name) {
    case 'chromium':
      return { type: chromium };
    case 'chrome':
      return { type: chromium, channel: 'chrome' };
    case 'edge':
      return { type: chromium, channel: 'msedge' };
    case 'firefox':
      return { type: firefox };
  }
}

/** Profile folder name for a connection: Chromium keeps the plain name; others add the browser. */
export function profileName(connection: string, browser: BrowserName = 'chromium'): string {
  return browser === 'chromium' ? connection : `${connection}.${browser}`;
}

/** Window size for headless runs, the same on every browser. */
export const HEADLESS_VIEWPORT = { width: 1366, height: 900 } as const;

/** Debug ports held by browsers this process opened (test hook below). */
const debugPortsInUse = new Set<number>();

/**
 * Test hook: `SARAL_DEBUG_PORT` opens a remote-debugging port on Chromium-family browsers, so a
 * Studio end-to-end test can attach to the Saral Recorder's browser and act like a user. A second
 * browser open at the same time (a run's fresh browser) gets the next free port (M12a-5).
 */
function debugPort(browser: BrowserName | undefined): number | null {
  const base = Number(process.env['SARAL_DEBUG_PORT']?.trim() ?? '');
  if (!base || (browser ?? browserFromEnv() ?? 'chromium') === 'firefox') return null;
  let port = base;
  while (debugPortsInUse.has(port)) port++;
  // Reserved now, not once the launch finishes: browsers launched at the same time (a plan's
  // workers) would all take the same port and fail to bind it (K07).
  debugPortsInUse.add(port);
  return port;
}

/** Opens a persistent context in the chosen browser (no login). */
export async function launchPersistent(opts: {
  userDataDir: string;
  browser?: BrowserName | undefined;
  headless?: boolean | undefined;
  videoDir?: string | undefined;
  extras?: LaunchExtras | undefined;
}): Promise<BrowserContext> {
  const { type, channel } = browserEngine(opts.browser);
  const x = opts.extras ?? {};
  const browserName = opts.browser ?? browserFromEnv() ?? 'chromium';
  const perms = permissionLaunch(browserName, withDefaultPermissions(x.permissions));
  const headless = opts.headless ?? false;
  const viewport = x.viewport ?? (headless ? HEADLESS_VIEWPORT : null);
  const video = opts.videoDir
    ? { recordVideo: { dir: opts.videoDir, size: { ...(x.viewport ?? HEADLESS_VIEWPORT) } } }
    : {};
  const proxy = x.proxy ? { proxy: x.proxy } : {};
  if (x.remote) {
    // Remote grid / cloud service: a fresh context on the remote browser (no local profile).
    const remote =
      x.remote.protocol === 'cdp'
        ? await chromium.connectOverCDP(x.remote.endpoint, { headers: x.remote.headers ?? {} })
        : await type.connect(x.remote.endpoint, { headers: x.remote.headers ?? {} });
    const context = await remote.newContext({
      viewport: viewport ?? HEADLESS_VIEWPORT,
      ...video,
      ...proxy,
    });
    context.on('close', () => void remote.close().catch(() => undefined));
    // No local profile or launch switches on a remote browser: only Allow can be applied.
    await grantAll(context, perms.grant);
    return context;
  }
  let port: number | null = null;
  try {
    port = debugPort(opts.browser);
    const debug = port ? [`--remote-debugging-port=${port}`] : [];
    const args = [...debug, ...perms.args, ...(x.args ?? [])];
    if (type !== firefox)
      await writeChromiumContentSettings(opts.userDataDir, perms.chromiumContentSettings);
    // Firefox: permission prefs first, so the project's own Browser options prefs win.
    const firefoxPrefs = type === firefox ? { ...perms.firefoxPrefs, ...(x.prefs ?? {}) } : {};
    const context = await type.launchPersistentContext(opts.userDataDir, {
      headless,
      // Headed: the real window. Headless: one fixed size for every browser. Their own defaults
      // differ (Chrome 758, Edge 750, Firefox 1366 wide) and narrow ones fall below Lightning's
      // 768 px breakpoint, where pages render differently (lazy sections, folded tabs).
      viewport,
      ...(channel ? { channel } : {}),
      ...video,
      ...proxy,
      ...(args.length ? { args } : {}),
      ...(Object.keys(firefoxPrefs).length ? { firefoxUserPrefs: firefoxPrefs } : {}),
      ...(x.slowMoMs ? { slowMo: x.slowMoMs } : {}),
    });
    if (port) {
      const held = port;
      context.on('close', () => debugPortsInUse.delete(held));
    }
    await grantAll(context, perms.grant);
    return context;
  } catch (e) {
    if (port) debugPortsInUse.delete(port);
    const msg = (e as Error).message;
    if (/Executable doesn't exist|is not found at|distribution .* is not found/i.test(msg))
      throw new Error(
        `${opts.browser ?? 'chromium'} is not installed: ${
          channel
            ? `install ${opts.browser === 'edge' ? 'Microsoft Edge' : 'Google Chrome'}`
            : `run "npx playwright install ${opts.browser ?? 'chromium'}"`
        }`,
        { cause: e },
      );
    throw e;
  }
}

/** Launches the chosen browser with a persistent context and logs in through frontdoor.jsp. */
export async function launchLoggedIn(
  session: OrgSession,
  opts: LaunchOptions,
): Promise<LoggedInBrowser> {
  const timeout = opts.timeoutMs ?? 60_000;
  const startPath = opts.startPath ?? LIGHTNING_HOME;
  const context = await launchPersistent(opts);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    // Not `load`: Chrome's headless load event can stall on Lightning's long-lived requests; the
    // shell wait below is the real readiness check.
    await page.goto(frontdoorUrl(session, startPath), { timeout, waitUntil: 'domcontentloaded' });
    if (opts.waitForLightning ?? startPath.startsWith('/lightning')) {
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

/** Cookies saved from an earlier login (Session reuse). */
export interface SessionCookies {
  instanceUrl: string;
  cookies: Parameters<BrowserContext['addCookies']>[0];
}

/**
 * Session reuse: opens the browser with cookies saved from an earlier login and checks that the
 * Lightning shell loads. Returns null (browser closed) when the session expired or was logged
 * out, so the caller logs in through frontdoor instead.
 */
export async function launchWithCookies(
  saved: SessionCookies,
  opts: LaunchOptions,
): Promise<LoggedInBrowser | null> {
  const timeout = Math.min(opts.timeoutMs ?? 20_000, 20_000);
  const startPath = opts.startPath ?? LIGHTNING_HOME;
  const context = await launchPersistent(opts);
  try {
    await context.addCookies(saved.cookies);
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(new URL(startPath, saved.instanceUrl).toString(), {
      timeout,
      waitUntil: 'domcontentloaded',
    });
    if (opts.waitForLightning ?? startPath.startsWith('/lightning')) {
      await page.waitForURL(/\/lightning\//, { timeout });
      await page.locator('one-app-nav-bar, .slds-global-header').first().waitFor({ timeout });
    }
    if (/\/(login|secur\/login|\?startURL)/i.test(new URL(page.url()).pathname))
      throw new Error('login');
    return { context, page };
  } catch {
    await context.close().catch(() => undefined);
    return null;
  }
}
