import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Dialog, Locator, Page } from 'playwright';
import {
  connect,
  connectedFromSession,
  observedSecretStore,
  openMetadataService,
  redact,
  secretEnvName,
  type Connected,
  type MetadataService,
  type SecretStore,
} from '@saral/metadata';
import {
  PASSWORD_SECRET_REF,
  isPasswordVariable,
  type BrowserName,
  type Connection,
  type PageContext,
  type PageObject,
  type Step,
  type TestCase,
  type VariableScope,
} from '@saral/model';
import {
  CLASSIC_HOME,
  launchLoggedIn,
  launchPersistent,
  launchWithCookies,
  type LaunchExtras,
  profileName,
  type LoggedInBrowser,
} from './browser';
import { loadFile } from '@saral/model/node';
import type { RunControl } from './debug';
import type { SessionStore } from './sessions';
import { launchAsUser, resolveRunAsUser, sessionFromBrowser } from './runAs';
import { evaluate, evaluateText, type ExprFunction } from './expr';
import type { ExecutorRegistry } from './registry';
import type { StepResult } from './result';
import type { StepsOutcome } from './runner';
import { VariableStore } from './variables';
import { trackLightning } from './waits';

export interface RunSettings {
  /** Retries for steps whose `options.retries` is `inherit`. Default 0. */
  autoRetries: number;
  retryDelayMs: number;
  headless: boolean;
  /** Browser to launch; default `chromium`. */
  browser?: BrowserName;
  /** Persistent browser profile; default `<outDir>/profile/<connection>`. */
  userDataDir?: string;
  outDir: string;
  /** Default action timeout inside steps. */
  actionTimeoutMs: number;
  /** After a failed step, for tests whose `onError` is `inherit` (or unset). Default `skip`. */
  onError?: 'skip' | 'continue';
  /** Playwright trace: kept for failed tests (`onFailure`), every test, or never (default). */
  trace?: 'off' | 'onFailure' | 'always';
  /** Video of the browser: kept for failed tests, every test, or never (default). */
  video?: 'off' | 'onFailure' | 'always';
  /** Screenshots of steps whose screenshot setting is `inherit` (default `onFailure`). */
  screenshots?: 'never' | 'onFailure' | 'always' | 'beforeAfter';
  /** Screenshot area of steps that set none (default `viewport`). */
  screenshotArea?: 'viewport' | 'fullPage' | 'element';
  /** Session reuse: saved browser sessions per connection. */
  sessions?: SessionStore;
  /** Browser options, proxy, remote grid. */
  launch?: LaunchExtras;
}

export interface RunEvent {
  kind: 'stepStart' | 'stepEnd' | 'log';
  stepId?: string;
  result?: StepResult;
  message?: string;
  /** Call Test nesting of the step (0 = the test itself). */
  callDepth?: number;
}

export interface ContextInit {
  test: TestCase;
  /** Environment name (`EnvironmentName()`). */
  environment?: string | null;
  /** Test file relative to the project root, with `/` (`TestPath()`). */
  testPath?: string | null;
  registry: ExecutorRegistry;
  secrets: SecretStore;
  projectRoot: string;
  /** Page-object loader (tests, Studio unsaved edits); default reads `pageobjects/**` from disk. */
  pageObjects?: (path: string) => Promise<PageObject>;
  settings: RunSettings;
  /** Resolves a connection name used by a step (after env alias mapping). */
  resolveConnection: (name: string) => Promise<Connection>;
  /** Alias (as used in tests) → connection name, from the environment. */
  connectionAliases?: Record<string, string>;
  variables?: VariableStore;
  functions?: Record<string, ExprFunction>;
  onEvent?: (e: RunEvent) => void;
  /** Re-use an existing browser (Builder "Add & Run") instead of launching one. */
  browser?: { connection: string; browser: LoggedInBrowser };
  /** Run from step: variables (lower-case name → step) only the left-out steps set. */
  skippedVariables?: Record<string, string>;
  /** Override metadata loading (tests, Builder sharing an open cache). */
  openMetadata?: (connection: string) => Promise<MetadataService>;
  /** Override API sessions (unit tests with a fake connection). */
  openApi?: (connection: string) => Promise<Connected>;
  /** Runs a list of child steps; provided by the runner. */
  runSteps?: (steps: Step[], ctx: RunContext) => Promise<StepsOutcome>;
  /**
   * Logged-in browsers and API sessions to use (shared by the rows of a data-driven run or by a
   * caller and its Call Tests). Default: a new pool, closed with the context.
   */
  pool?: SessionPool;
  /** Records to delete when the run ends (shared with Call Tests). Default: a new registry. */
  cleanup?: CleanupRegistry;
  /** Log lines (shared with Call Tests so the call step shows them). */
  logs?: string[];
  /** Secret values to mask (shared with Call Tests). */
  secretValues?: Set<string>;
  /** Call Test nesting depth (guard against a test calling itself). */
  callDepth?: number;
  /** Stop and debug control of the run. */
  control?: RunControl;
  /** Errors of failed steps so far (shared with Call Tests; `TestErrors()`). */
  errors?: string[];
  /** Salesforce record ids the run created or stored (shared with Call Tests; reports). */
  recordIds?: Set<string>;
}

interface ConnState {
  connected?: Promise<Connected> | undefined;
  metadata?: Promise<MetadataService> | undefined;
  browser?: Promise<LoggedInBrowser> | undefined;
  ownsBrowser: boolean;
}

/**
 * Logged-in browsers, API sessions and metadata caches per connection name. One pool can serve
 * several run contexts: the rows of a data-driven run and Call Tests with `session: shared`.
 */
export class SessionPool {
  readonly conns = new Map<string, ConnState>();
  /** Browser launches so far (reports and tests check reuse). */
  launches = 0;

  /** Closes the browsers it launched and, unless the caller owns them, the metadata caches. */
  async close(closeMetadata = true): Promise<void> {
    for (const s of this.conns.values()) {
      if (!s.ownsBrowser || !s.browser) continue;
      const b = await s.browser.catch(() => null);
      await b?.context.close().catch(() => undefined);
    }
    if (closeMetadata)
      for (const s of this.conns.values()) {
        const m = await s.metadata?.catch(() => null);
        m?.cache.close();
      }
    this.conns.clear();
  }
}

/** A record to delete when the test (or data row) ends. */
export interface CleanupEntry {
  connection: string;
  id: string;
}

/** Records registered for cleanup (Salesforce Create, Bulk Load insert, Register Cleanup…). */
export class CleanupRegistry {
  readonly entries: CleanupEntry[] = [];
  /** Every id ever registered (kept after the cleanup ran; reports list them). */
  readonly seen: CleanupEntry[] = [];

  register(connection: string, ids: readonly string[]): void {
    for (const id of ids)
      if (id) {
        this.entries.push({ connection, id });
        this.seen.push({ connection, id });
      }
  }

  /**
   * Deletes the registered records in reverse order (children before parents), in batches of
   * up to 200 per connection run. A failed delete is logged, never thrown.
   */
  async run(ctx: RunContext): Promise<void> {
    const todo = this.entries.splice(0).reverse();
    let i = 0;
    while (i < todo.length) {
      const conn = todo[i]?.connection ?? '';
      const batch: string[] = [];
      while (i < todo.length && todo[i]?.connection === conn && batch.length < 200)
        batch.push(todo[i++]?.id ?? '');
      try {
        const api = (await ctx.api(conn)).conn;
        const res = await api.request<
          { id?: string; success: boolean; errors?: { message?: string }[] }[]
        >({
          method: 'DELETE',
          url: `/services/data/v${api.version}/composite/sobjects?ids=${batch.join(',')}&allOrNone=false`,
        });
        const rows = Array.isArray(res) ? res : [];
        const ok = rows.filter((r) => r.success).length;
        ctx.log(`cleanup: deleted ${ok} of ${batch.length} record(s) through ${conn}`);
        for (const r of rows)
          if (!r.success)
            ctx.log(
              `cleanup: ${r.id ?? '?'} not deleted: ${(r.errors ?? []).map((e) => e.message).join('; ')}`,
            );
      } catch (e) {
        ctx.log(`cleanup through ${conn} failed: ${(e as Error).message}`);
      }
    }
  }
}

/** Everything a step executor can use. One per test run. */
export class RunContext {
  readonly test: TestCase;
  readonly vars: VariableStore;
  readonly registry: ExecutorRegistry;
  readonly secrets: SecretStore;
  readonly projectRoot: string;
  readonly settings: RunSettings;
  /** Page context of the innermost `ui.pageContext`. */
  pageContext: PageContext | null = null;
  /**
   * Stop for the step the Saral Recorder is running (Save & Run → Stop, M12a-5): waits end and
   * the step acts no more once it is aborted.
   */
  stepSignal: AbortSignal | undefined;
  /**
   * The Saral Recorder runs one step on the page the user is on (Save & Run): a UI Page Context
   * that is already showing skips its own idle wait; the step's waits cover it (M12a-5).
   */
  recorderStep = false;

  /** Throws when the running step was stopped (call before acting on the page). */
  throwIfStopped(): void {
    if (this.stepSignal?.aborted) throw new Error('Stopped');
  }
  /** Connection of the active page. */
  activeConnection: string | null = null;
  readonly pool: SessionPool;
  private readonly ownsPool: boolean;
  private readonly conns: Map<string, ConnState>;
  private readonly secretValues: Set<string>;
  private readonly init: ContextInit;
  readonly cleanup: CleanupRegistry;
  readonly callDepth: number;
  /** Failure from a Handle Dialog answer, reported by the step that raised the dialog. */
  private dialogError: Error | null = null;
  logs: string[];
  readonly control: RunControl | undefined;
  /** Messages of the steps that failed so far (`TestErrors()`). */
  readonly errors: string[];
  readonly recordIds: Set<string>;
  /** Element the last UI step acted on (screenshot area `element`). */
  lastElement: Locator | null = null;
  private readonly poCache = new Map<string, { mtime: number; po: Promise<PageObject> }>();
  private unStop: (() => void) | null = null;

  constructor(init: ContextInit) {
    this.init = init;
    this.test = init.test;
    this.pool = init.pool ?? new SessionPool();
    this.ownsPool = !init.pool;
    this.conns = this.pool.conns;
    this.secretValues = init.secretValues ?? new Set<string>();
    this.cleanup = init.cleanup ?? new CleanupRegistry();
    this.logs = init.logs ?? [];
    this.callDepth = init.callDepth ?? 0;
    this.control = init.control;
    this.errors = init.errors ?? [];
    this.recordIds = init.recordIds ?? new Set<string>();
    // Stop closes the browsers this context launched, so a running step ends quickly.
    if (this.control && this.ownsPool)
      this.unStop = this.control.onStop(() => this.pool.close(!init.openMetadata));
    this.vars = init.variables ?? new VariableStore();
    this.registry = init.registry;
    // Every secret the run reads (keychain or SARAL_SECRET_* env var) is masked in logs and results.
    this.secrets = observedSecretStore(init.secrets, (v) => this.secretValues.add(v));
    this.projectRoot = init.projectRoot;
    this.settings = init.settings;
    if (init.browser) {
      const name = this.connectionName(init.browser.connection);
      if (!this.conns.get(name)?.browser)
        this.conns.set(name, {
          browser: Promise.resolve(init.browser.browser),
          ownsBrowser: false,
        });
      this.activeConnection = name;
      trackLightning(init.browser.browser.page);
    }
  }

  /** What to do after a failed step: the test's own setting, else the run's. */
  get onError(): 'skip' | 'continue' {
    const own = this.test.onError;
    return own && own !== 'inherit' ? own : (this.settings.onError ?? 'skip');
  }

  // ---- expressions -------------------------------------------------------------------------

  private scope() {
    return {
      lookup: (n: string) => {
        const v = this.vars.get(n);
        if (v instanceof MissingPassword) throw new Error(v.message);
        const by = v === undefined ? this.init.skippedVariables?.[n.toLowerCase()] : undefined;
        if (by)
          throw new Error(
            `Variable "${n}" is not set: Run from here skipped "${by}", the step that sets it. Run the whole test, or start from that step.`,
          );
        return v;
      },
      testName: this.test.name,
      environment: this.init.environment ?? null,
      testPath: this.init.testPath ?? null,
      now: () => new Date(),
      env: process.env,
      errors: () => this.errors,
      browser: this.settings.browser ?? 'chromium',
      ...(this.init.functions ? { functions: this.init.functions } : {}),
    };
  }

  /** What the debugger reads and changes while this context is paused. */
  pausedView() {
    return {
      testId: this.test.id,
      callDepth: this.callDepth,
      variables: () =>
        this.vars
          .entries()
          .map((e) => ({ ...e, value: this.redactValue(e.value) }))
          .map((e) => ({ ...e, value: e.value instanceof MissingPassword ? '***' : e.value })),
      setVariable: (name: string, value: unknown) => this.setVar(name, value, 'test'),
    };
  }

  /** Evaluates a value template (raw value when the template is a single `{…}`). */
  value(template: string): unknown {
    return evaluate(template, this.scope());
  }

  text(template: string): string {
    return evaluateText(template, this.scope());
  }

  setVar(name: string, value: unknown, scope: VariableScope = 'test'): void {
    this.vars.set(name, value, scope);
    // Record ids stored in variables (Save → LeadId, Salesforce Create) go to the report.
    if (typeof value === 'string' && SF_ID.test(value) && /id$/i.test(name))
      this.recordIds.add(value);
  }

  // ---- logging / redaction -----------------------------------------------------------------

  log(message: string): void {
    const m = this.redact(message);
    this.logs.push(m);
    this.init.onEvent?.({ kind: 'log', message: m });
  }

  emit(e: RunEvent): void {
    this.init.onEvent?.(e);
  }

  redact(text: string): string {
    return redact(text, [...this.secretValues]);
  }

  /** `redact` through strings inside lists and objects (step outputs, result variables). */
  redactValue<T>(value: T): T {
    if (this.secretValues.size === 0) return value;
    const walk = (v: unknown): unknown =>
      typeof v === 'string'
        ? this.redact(v)
        : Array.isArray(v)
          ? v.map(walk)
          : v && typeof v === 'object' && !(v instanceof Date)
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
            : v;
    return walk(value) as T;
  }

  /**
   * Password variables: replaces each `{ type: password, key }` declaration in the variables with
   * the value from the secret store (keychain or `SARAL_SECRET_VARIABLES_<KEY>`), which is then
   * masked like every other secret. A missing value fails the first expression that uses it.
   */
  async resolvePasswords(): Promise<void> {
    for (const { name, scope, value } of this.vars.declared())
      if (isPasswordVariable(value)) {
        const secret = await this.secrets.get(PASSWORD_SECRET_REF, value.key);
        this.vars.set(name, secret ?? new MissingPassword(name, value.key), scope);
      }
  }

  // ---- connections -------------------------------------------------------------------------

  /** Maps a test-level alias to the connection name via the environment. */
  connectionName(alias: string): string {
    return this.init.connectionAliases?.[alias] ?? alias;
  }

  /** Connection definition for a test alias (environment mapping and override applied). */
  connection(alias: string): Promise<Connection> {
    return this.init.resolveConnection(this.connectionName(alias));
  }

  private state(alias: string): ConnState {
    const name = this.connectionName(alias);
    let s = this.conns.get(name);
    if (!s) this.conns.set(name, (s = { ownsBrowser: true }));
    return s;
  }

  /** API session + jsforce connection (cached per connection). */
  api(alias: string): Promise<Connected> {
    const s = this.state(alias);
    s.connected ??= (async () => {
      if (this.init.openApi) return this.init.openApi(this.connectionName(alias));
      const c = await this.connection(alias);
      if (c.auth === 'runAs') {
        // Run as user: the user's own session, taken from their signed-in browser.
        const [b, admin] = await Promise.all([this.browser(alias), this.api(c.runAs.via)]);
        const session = await sessionFromBrowser(
          b.context,
          admin.session.instanceUrl,
          c.apiVersion,
        );
        this.secretValues.add(session.accessToken);
        return connectedFromSession(session);
      }
      const conn = await connect(c, this.secrets, { projectRoot: this.projectRoot });
      this.secretValues.add(conn.session.accessToken);
      return conn;
    })();
    s.connected.catch(() => (s.connected = undefined));
    return s.connected;
  }

  metadata(alias: string): Promise<MetadataService> {
    const s = this.state(alias);
    s.metadata ??= (async () => {
      if (this.init.openMetadata) return this.init.openMetadata(this.connectionName(alias));
      const c = await this.connection(alias);
      // Same org: a Run as user connection reads metadata through its admin connection.
      if (c.auth === 'runAs') return this.metadata(c.runAs.via);
      return (await openMetadataService(c, this.secrets, { projectRoot: this.projectRoot }))
        .service;
    })();
    s.metadata.catch(() => (s.metadata = undefined));
    return s.metadata;
  }

  /** Logged-in browser for the connection (launches through frontdoor on first use). */
  browser(alias: string): Promise<LoggedInBrowser> {
    const s = this.state(alias);
    s.browser ??= (async () => {
      const c = await this.connection(alias);
      const dir =
        this.settings.userDataDir ??
        join(
          this.settings.outDir,
          'profile',
          profileName(this.connectionName(alias), this.settings.browser),
        );
      await mkdir(dir, { recursive: true });
      const video = this.settings.video ?? 'off';
      const launch = {
        userDataDir: dir,
        headless: this.settings.headless,
        ...(this.settings.browser ? { browser: this.settings.browser } : {}),
        ...(video !== 'off' ? { videoDir: join(this.settings.outDir, 'videos') } : {}),
        ...(this.settings.launch ? { extras: this.settings.launch } : {}),
      };
      let b: LoggedInBrowser | null = null;
      this.pool.launches++;
      const name = this.connectionName(alias);
      const browserName = this.settings.browser ?? 'chromium';
      const sessions = c.auth === 'runAs' || c.auth === 'web' ? undefined : this.settings.sessions;
      this.log(`open browser for ${name}`);
      const t0 = Date.now();
      let reusedFrom: string | null = null;
      if (sessions) {
        const saved = await sessions.load(name, browserName);
        reusedFrom = saved?.instanceUrl ?? null;
        if (saved) {
          b = await launchWithCookies(
            { instanceUrl: saved.instanceUrl, cookies: saved.state.cookies },
            launch,
          );
          if (b) this.log(`reused the saved session for ${name} (${Date.now() - t0} ms)`);
          else {
            this.log(`saved session for ${name} expired: logging in again`);
            await sessions.drop(name, browserName);
          }
        }
      }
      if (b) {
        // Reused: no API session was opened for the login. Take it from the browser's own session
        // (as Run as does), so the first API step does not spend its time limit on a CLI or OAuth
        // login (B15). No extra process: two workers logging in at once slowed the browsers.
        const st = this.state(alias);
        if (!st.connected && reusedFrom) {
          const live = b;
          const instanceUrl = reusedFrom;
          st.connected = sessionFromBrowser(live.context, instanceUrl, c.apiVersion).then(
            (session) => {
              this.secretValues.add(session.accessToken);
              return connectedFromSession(session);
            },
          );
          st.connected.catch(() => (st.connected = undefined));
        }
      } else if (c.auth === 'web') {
        const context = await launchPersistent(launch);
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto(c.url, { waitUntil: 'domcontentloaded' });
        this.log(`opened ${c.url}`);
        b = { context, page };
      } else if (c.auth === 'runAs') {
        const admin = await this.api(c.runAs.via);
        const target = await resolveRunAsUser(admin.conn, c.runAs);
        this.log(`sign in as ${target.username} through ${c.runAs.via}`);
        b = await launchAsUser(admin, target, launch);
      } else {
        const session = (await this.api(alias)).session;
        b = await launchLoggedIn(
          session,
          c.ui === 'classic'
            ? { ...launch, startPath: CLASSIC_HOME, waitForLightning: false }
            : launch,
        );
        this.log(`logged in to ${name} (${Date.now() - t0} ms)`);
        if (sessions)
          await sessions
            .save(name, browserName, session.instanceUrl, b.context)
            .catch((e: unknown) => this.log(`session not saved: ${(e as Error).message}`));
      }
      if ((this.settings.trace ?? 'off') !== 'off')
        await b.context.tracing
          .start({ screenshots: true, snapshots: true, sources: false })
          .then(() => b?.context.tracing.startChunk())
          .catch((e: unknown) => this.log(`trace not started: ${(e as Error).message}`));
      b.page.setDefaultTimeout(this.settings.actionTimeoutMs);
      trackLightning(b.page);
      return b;
    })();
    s.browser.catch(() => (s.browser = undefined));
    return s.browser;
  }

  /**
   * A Page object by project path, validated; cached until the file changes (the Saral Recorder
   * adds elements while its session runs).
   */
  async pageObject(path: string): Promise<PageObject> {
    if (this.init.pageObjects) return this.init.pageObjects(path);
    const mtime = (await stat(join(this.projectRoot, path)).catch(() => null))?.mtimeMs ?? 0;
    const hit = this.poCache.get(path);
    if (hit && hit.mtime === mtime) return hit.po;
    const po = loadFile(this.projectRoot, path, 'pageObject');
    po.catch(() => this.poCache.delete(path));
    this.poCache.set(path, { mtime, po });
    return po;
  }

  /** Whether the connection is a Web connection (no Salesforce API or metadata). */
  async isWebConnection(alias: string): Promise<boolean> {
    // An injected browser (Saral Recorder, tests) may have no connection file: not a web one.
    if (this.init.openMetadata) return false;
    return (await this.connection(alias).catch(() => null))?.auth === 'web';
  }

  /** Makes the connection's browser the active page. */
  async useConnection(alias: string): Promise<Page> {
    const b = await this.browser(alias);
    this.activeConnection = this.connectionName(alias);
    return b.page;
  }

  /** The active page, if a browser is open. */
  async currentPage(): Promise<Page | undefined> {
    if (!this.activeConnection) return undefined;
    const b = await this.conns.get(this.activeConnection)?.browser?.catch(() => undefined);
    return b?.page;
  }

  /**
   * UI Window: makes `page` (a window of the active connection's browser) the page UI steps act
   * on. Returns the page that was active.
   */
  async switchPage(page: Page): Promise<Page> {
    if (!this.activeConnection) throw new Error('No active UI connection');
    const b = await this.conns.get(this.activeConnection)?.browser;
    if (!b) throw new Error('No browser is open');
    const before = b.page;
    if (page !== before) {
      page.setDefaultTimeout(this.settings.actionTimeoutMs);
      trackLightning(page);
      b.page = page;
    }
    return before;
  }

  async requirePage(): Promise<Page> {
    const p = await this.currentPage();
    if (!p) throw new Error('No browser is open: add a UI Connect or UI Page Context step first');
    return p;
  }

  /** Connection to use for UI work: the active one. */
  requireActiveConnection(): string {
    if (!this.activeConnection) throw new Error('No active UI connection');
    return this.activeConnection;
  }

  // ---- dialogs -----------------------------------------------------------------------------

  /**
   * Handle Dialog: answers the next native dialog on `page`. `check` runs synchronously when the
   * dialog opens and returns an error to fail the raising step with (the dialog is then dismissed).
   */
  handleNextDialog(
    page: Page,
    check: (d: Dialog) => Error | null,
    answer: (d: Dialog) => Promise<void>,
  ): void {
    page.once('dialog', (d) => {
      const err = check(d);
      if (err) {
        this.dialogError = err;
        void d.dismiss().catch(() => undefined);
        return;
      }
      answer(d).catch((e: unknown) => {
        this.dialogError = e instanceof Error ? e : new Error(String(e));
      });
    });
  }

  /** The pending Handle Dialog failure, once. */
  takeDialogError(): Error | null {
    const e = this.dialogError;
    this.dialogError = null;
    return e;
  }

  // ---- children ----------------------------------------------------------------------------

  runSteps(steps: Step[]): Promise<StepsOutcome> {
    if (!this.init.runSteps) throw new Error('Context has no runner');
    return this.init.runSteps(steps, this);
  }

  /**
   * Context for a called test: same variables, logs, secrets and cleanup registry; the caller's
   * pool (`shared`) or a new one (`new`, closed with the child).
   */
  child(test: TestCase, opts: { testPath: string | null; session: 'shared' | 'new' }): RunContext {
    const init: ContextInit = { ...this.init };
    delete init.pool;
    const c = new RunContext({
      ...init,
      test,
      testPath: opts.testPath,
      variables: this.vars,
      logs: this.logs,
      secretValues: this.secretValues,
      cleanup: this.cleanup,
      errors: this.errors,
      recordIds: this.recordIds,
      callDepth: this.callDepth + 1,
      ...(opts.session === 'shared' ? { pool: this.pool } : {}),
    });
    if (opts.session === 'shared') {
      c.activeConnection = this.activeConnection;
      c.pageContext = this.pageContext;
    }
    return c;
  }

  /**
   * Ends the trace of every browser this run uses: saved to `<outDir>/trace-<connection>.zip`
   * when `keep`, dropped otherwise. A browser that stays open (data rows) starts a new chunk.
   */
  async finishTrace(keep: boolean, more: boolean): Promise<string[]> {
    if ((this.settings.trace ?? 'off') === 'off') return [];
    const out: string[] = [];
    for (const [name, s] of this.conns) {
      if (!s.ownsBrowser) continue;
      const b = await s.browser?.catch(() => null);
      if (!b) continue;
      const path = join(this.settings.outDir, `trace-${name.replace(/[^\w.-]/g, '_')}.zip`);
      try {
        await b.context.tracing.stopChunk(keep ? { path } : {});
        if (keep) out.push(path);
        if (more) await b.context.tracing.startChunk();
      } catch (e) {
        this.log(`trace not saved: ${(e as Error).message}`);
      }
    }
    return out;
  }

  /** Closes browsers this context launched (when it owns its pool). */
  async close(): Promise<void> {
    this.unStop?.();
    if (!this.ownsPool) return;
    // With openMetadata the caller owns those caches.
    await this.pool.close(!this.init.openMetadata);
  }
}

/** A Salesforce record id (15 or 18 characters). */
const SF_ID = /^(?=.*\d)[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** Value of a Password variable with no keychain entry and no env var. */
export class MissingPassword {
  readonly message: string;
  constructor(name: string, key: string) {
    this.message =
      `Password variable ${name}: no keychain entry "${PASSWORD_SECRET_REF}/${key}" and no ` +
      secretEnvName(PASSWORD_SECRET_REF, key);
  }
  toString(): string {
    return '***';
  }
}
