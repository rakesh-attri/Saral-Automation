import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Dialog, Page } from 'playwright';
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
  type Step,
  type TestCase,
  type VariableScope,
} from '@saral/model';
import { launchLoggedIn, profileName, type LoggedInBrowser } from './browser';
import { launchAsUser, resolveRunAsUser, sessionFromBrowser } from './runAs';
import { evaluate, evaluateText, type ExprFunction } from './expr';
import type { ExecutorRegistry } from './registry';
import type { StepResult } from './result';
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
}

export interface RunEvent {
  kind: 'stepStart' | 'stepEnd' | 'log';
  stepId?: string;
  result?: StepResult;
  message?: string;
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
  /** Override metadata loading (tests, Builder sharing an open cache). */
  openMetadata?: (connection: string) => Promise<MetadataService>;
  /** Runs a list of child steps; provided by the runner. */
  runSteps?: (
    steps: Step[],
    ctx: RunContext,
  ) => Promise<{ results: StepResult[]; failed: boolean }>;
}

interface ConnState {
  connected?: Promise<Connected> | undefined;
  metadata?: Promise<MetadataService> | undefined;
  browser?: Promise<LoggedInBrowser> | undefined;
  ownsBrowser: boolean;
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
  /** Connection of the active page. */
  activeConnection: string | null = null;
  private readonly conns = new Map<string, ConnState>();
  private readonly secretValues = new Set<string>();
  private readonly init: ContextInit;
  /** Failure from a Handle Dialog answer, reported by the step that raised the dialog. */
  private dialogError: Error | null = null;
  logs: string[] = [];

  constructor(init: ContextInit) {
    this.init = init;
    this.test = init.test;
    this.vars = init.variables ?? new VariableStore();
    this.registry = init.registry;
    // Every secret the run reads (keychain or SARAL_SECRET_* env var) is masked in logs and results.
    this.secrets = observedSecretStore(init.secrets, (v) => this.secretValues.add(v));
    this.projectRoot = init.projectRoot;
    this.settings = init.settings;
    if (init.browser) {
      const name = this.connectionName(init.browser.connection);
      this.conns.set(name, { browser: Promise.resolve(init.browser.browser), ownsBrowser: false });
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
        return v;
      },
      testName: this.test.name,
      environment: this.init.environment ?? null,
      testPath: this.init.testPath ?? null,
      now: () => new Date(),
      env: process.env,
      ...(this.init.functions ? { functions: this.init.functions } : {}),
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
      const launch = {
        userDataDir: dir,
        headless: this.settings.headless,
        ...(this.settings.browser ? { browser: this.settings.browser } : {}),
      };
      let b: LoggedInBrowser;
      if (c.auth === 'runAs') {
        const admin = await this.api(c.runAs.via);
        const target = await resolveRunAsUser(admin.conn, c.runAs);
        this.log(`sign in as ${target.username} through ${c.runAs.via}`);
        b = await launchAsUser(admin, target, launch);
      } else {
        b = await launchLoggedIn((await this.api(alias)).session, launch);
      }
      b.page.setDefaultTimeout(this.settings.actionTimeoutMs);
      trackLightning(b.page);
      return b;
    })();
    s.browser.catch(() => (s.browser = undefined));
    return s.browser;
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

  runSteps(steps: Step[]): Promise<{ results: StepResult[]; failed: boolean }> {
    if (!this.init.runSteps) throw new Error('Context has no runner');
    return this.init.runSteps(steps, this);
  }

  /** Closes browsers this context launched. */
  async close(): Promise<void> {
    for (const s of this.conns.values()) {
      if (!s.ownsBrowser || !s.browser) continue;
      const b = await s.browser.catch(() => null);
      await b?.context.close().catch(() => undefined);
    }
    if (this.init.openMetadata) return; // caller owns those caches
    for (const s of this.conns.values()) {
      const m = await s.metadata?.catch(() => null);
      m?.cache.close();
    }
  }
}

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
