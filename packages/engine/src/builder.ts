import { mkdir } from 'node:fs/promises';
import { connect, redact, type MetadataService, type SecretStore } from '@saral/metadata';
import {
  countPoLocators,
  fieldHandle,
  poLocator,
  findFrame,
  listCandidates,
  resolve,
  tableHandle,
  type LocatorCandidate,
  type StrategyName,
  type Surface,
} from '@saral/locators';
import { loadFile } from '@saral/model/node';
import type {
  BrowserName,
  BrowserPermissions,
  Connection,
  PoLocator,
  FrameScope,
  PageContext,
  Step,
  Target,
  UiActionStep,
  UiPageContextStep,
  VariableScope,
  VariableValue,
} from '@saral/model';
import { activeScope } from '@saral/locators';
import {
  attachRecorder,
  badgeText,
  interpret,
  isQuickAction,
  proposeNavigation,
  targetTitle,
  type AttachedRecorder,
  type DraftStep,
  type QuickAddHandler,
  type QuickAddOffer,
  type NavProposal,
  type NavState,
  type RawCapture,
} from '@saral/recorder';
import type { Frame, Page } from 'playwright';
import { launchLoggedIn, launchPersistent, type LoggedInBrowser } from './browser';
import { MissingPassword, RunContext } from './context';
import { launchAsUser, resolveRunAsUser } from './runAs';
import type { ExprFunction } from './expr';
import type { ExecutorRegistry } from './registry';
import type { StepResult } from './result';
import { runStep, runSteps } from './runner';
import { saveBaseline, saveFailureMessage, waitForSaveOutcome, type SaveBaseline } from './save';
import { peekToasts } from './toasts';

/** A browser window's position and size in screen pixels. */
export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Launch switches that open a Chromium-family window at `b` (Firefox ignores them). */
export function windowArgs(b: WindowBounds | undefined, browser?: BrowserName): string[] {
  if (!b || browser === 'firefox') return [];
  const r = (n: number) => Math.max(0, Math.round(n));
  return [`--window-position=${r(b.x)},${r(b.y)}`, `--window-size=${r(b.width)},${r(b.height)}`];
}

export interface BuilderSessionOptions {
  connection: Connection;
  /** Other connections by name (a Run as user connection's admin connection). */
  resolveConnection?: (name: string) => Promise<Connection>;
  secrets: SecretStore;
  projectRoot: string;
  registry: ExecutorRegistry;
  /** Persistent Chromium profile (keeps the session between launches). */
  userDataDir: string;
  /** Open metadata cache for the connection (shared with Studio's Metadata Explorer). */
  metadata: MetadataService;
  headless?: boolean;
  /** Browser to launch; default `chromium`. */
  browser?: BrowserName;
  startPath?: string;
  /** Docked Recorder: where the browser window opens (screen pixels; Chromium-family browsers). */
  windowBounds?: WindowBounds;
  /** Browser permissions from the project (default: notifications blocked). */
  permissions?: Partial<BrowserPermissions> | undefined;
  outDir: string;
  functions?: Record<string, ExprFunction>;
  onDraft: (draft: DraftStep, capture: RawCapture) => void;
  /** A page change the user may record as `ui.navigate` / `ui.pageContext` (accept / ignore). */
  onNavigation?: (proposal: NavProposal) => void;
  /**
   * A left-click on a button while "Record clicks" is on (never for clicks the engine makes). For a
   * Save button, `saved` resolves with the new/updated record id once the record page shows.
   */
  onRecordedClick?: (draft: DraftStep, saved: Promise<SavedRecord | null> | null) => void;
  onError?: (message: string) => void;
  /** A right-click the recorder refused (Recorder refusal); default: `onError`. */
  onRefusal?: (message: string) => void;
  /** Quick add popover: Save & Run / More options (M12a-2). Drafts of quick actions come through `onDraft` too. */
  onQuickAdd?: QuickAddHandler;
  /** Navigation settle time before a URL change is proposed (ms). */
  navDebounceMs?: number;
}

export interface SavedRecord {
  object: string;
  recordId: string;
}

/** Page change within this time after a recorded click / Add & Run counts as caused by it. */
const ACTION_WINDOW_MS = 8000;
const SAVE_BUTTON = /^save(edit)?$/i;

/** Whether a draft is a Save on a new / edit / clone form (same rule as the ui.action executor). */
export function isSaveDraft(d: Pick<DraftStep, 'target' | 'pageContext'>): boolean {
  return (
    (d.target.kind === 'sfButton' || d.target.kind === 'sfAction') &&
    SAVE_BUTTON.test(d.target.name) &&
    ['new', 'edit', 'clone'].includes(d.pageContext.mode ?? '')
  );
}

export interface DoResult {
  result: StepResult;
  /** Locator strategy that resolved the target, for the status line. */
  status: string;
}

export interface LocatorTest {
  strategy: StrategyName | null;
  count: number;
  message: string;
}

/**
 * One Builder session: a logged-in persistent Chromium with the recorder injected, plus a long-lived
 * run context so "Add & Run" executes steps through the engine in the same browser and variables
 * persist between steps.
 */
/** One row of the Variables panel. */
export interface SessionVariable {
  name: string;
  scope: VariableScope;
  value: unknown;
}

export class BuilderSession {
  readonly browser: LoggedInBrowser;
  readonly ctx: RunContext;
  private readonly recorder: AttachedRecorder;
  private readonly opts: BuilderSessionOptions;
  /** Engine is executing (Add & Run): its own clicks are not recorded. */
  private busyUntil = 0;
  private busy = false;
  /** Stop of the step Save & Run is running (M12a-5). */
  private stopping: AbortController | null = null;
  private lastActionAt = 0;
  /** A recorded click whose interpretation has not finished yet. */
  private clickInFlight: Promise<void> | null = null;
  private nav: NavState | null = null;
  /** Page changes until this time follow a replay (Lightning settling): baseline, not proposals. */
  private settleUntil = 0;
  /** An `/lightning/app/…` URL went by since the last navigation was read. */
  private appOpened = false;
  private navTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private prefixes: Promise<Map<string, string>> | null = null;

  private constructor(
    opts: BuilderSessionOptions,
    browser: LoggedInBrowser,
    recorder: AttachedRecorder,
    ctx: RunContext,
  ) {
    this.opts = opts;
    this.browser = browser;
    this.recorder = recorder;
    this.ctx = ctx;
  }

  static async start(opts: BuilderSessionOptions): Promise<BuilderSession> {
    const resolveConnection = async (n: string): Promise<Connection> => {
      if (n === opts.connection.name) return opts.connection;
      if (!opts.resolveConnection) throw new Error(`Connection "${n}" is not available`);
      return opts.resolveConnection(n);
    };
    await mkdir(opts.userDataDir, { recursive: true });
    const launch = {
      userDataDir: opts.userDataDir,
      headless: opts.headless ?? false,
      ...(opts.browser ? { browser: opts.browser } : {}),
      ...(opts.startPath ? { startPath: opts.startPath } : {}),
      extras: {
        ...(opts.windowBounds ? { args: windowArgs(opts.windowBounds, opts.browser) } : {}),
        ...(opts.permissions ? { permissions: opts.permissions } : {}),
      },
    };
    let browser: LoggedInBrowser;
    let token: string;
    if (opts.connection.auth === 'runAs') {
      // Saral Recorder as another user: sign in through the admin connection, then log in as.
      const admin = await connect(
        await resolveConnection(opts.connection.runAs.via),
        opts.secrets,
        { projectRoot: opts.projectRoot },
      );
      const target = await resolveRunAsUser(admin.conn, opts.connection.runAs);
      browser = await launchAsUser(admin, target, launch);
      token = admin.session.accessToken;
    } else if (opts.connection.auth === 'web') {
      // Web recording: a plain browser at the URL, no Salesforce sign-in (M11).
      const context = await launchPersistent(launch);
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(opts.connection.url, { waitUntil: 'domcontentloaded' });
      browser = { context, page };
      token = '';
    } else {
      const { session } = await connect(opts.connection, opts.secrets, {
        projectRoot: opts.projectRoot,
      });
      browser = await launchLoggedIn(session, launch);
      token = session.accessToken;
    }
    const name = opts.connection.name;
    const ctx = new RunContext({
      test: { id: 't_builder', name: 'Saral Recorder', tags: [], steps: [] },
      registry: opts.registry,
      secrets: opts.secrets,
      projectRoot: opts.projectRoot,
      settings: {
        autoRetries: 0,
        retryDelayMs: 1000,
        headless: opts.headless ?? false,
        ...(opts.browser ? { browser: opts.browser } : {}),
        outDir: opts.outDir,
        actionTimeoutMs: 30_000,
      },
      resolveConnection,
      browser: { connection: name, browser },
      openMetadata: async () => opts.metadata,
      runSteps,
      ...(opts.functions ? { functions: opts.functions } : {}),
    });
    let self: BuilderSession | null = null;
    const recorder = await attachRecorder(
      browser.context,
      async (capture, frame) => {
        try {
          if (capture.action === 'click') {
            await self?.onClick(capture, frame.page());
            return;
          }
          const page = frame.page();
          if (self) {
            self.lastCapturePage = page;
            self.lastCaptureFrame = frame;
          }
          const c = (await self?.withObject(capture)) ?? capture;
          const draft = await interpret(c, {
            metadata: opts.metadata,
            page,
            web: opts.connection.auth === 'web',
          });
          // Capture badge: what was captured, on the element (M12a-2).
          if (capture.action === 'addStep' || isQuickAction(capture.action))
            await recorder.badge(frame, badgeText(draft));
          opts.onDraft(draft, capture);
        } catch (e) {
          const message = redact((e as Error).message, [token]);
          if (isQuickAction(capture.action)) await recorder.quickAddFailed(frame, message);
          opts.onError?.(message);
        }
      },
      (e) => opts.onError?.(e.message),
      // A refused right-click: shown in the panel's status line, nothing is drafted.
      (message) => (opts.onRefusal ?? opts.onError)?.(message),
      opts.onQuickAdd,
      // Stop on the Quick add chip: the step Save & Run is running (M12a-5).
      () => void self?.stopStep(),
    );
    self = new BuilderSession(opts, browser, recorder, ctx);
    await self.watchNavigation();
    return self;
  }

  /** Recorded left-click: only buttons, never the engine's own clicks. */
  private async onClick(capture: RawCapture, page: Page): Promise<void> {
    if (this.busy || Date.now() < this.busyUntil || !this.opts.onRecordedClick) return;
    // The click happened now. Interpreting it reads metadata and can take longer than the
    // navigation debounce, so a navigation proposal waits for it (see emitNav); otherwise the
    // page change the click caused looks typed by the user (seen in Firefox).
    const at = Date.now();
    const done = this.interpretClick(capture, page, at);
    this.clickInFlight = done;
    await done.finally(() => {
      if (this.clickInFlight === done) this.clickInFlight = null;
    });
  }

  private async interpretClick(capture: RawCapture, page: Page, at: number): Promise<void> {
    if (!this.opts.onRecordedClick) return;
    // No live locator candidates: the click has already changed the page.
    const draft = await interpret(await this.withObject(capture), {
      metadata: this.opts.metadata,
      web: this.opts.connection.auth === 'web',
    });
    if (draft.target.kind !== 'sfButton' && draft.target.kind !== 'sfAction') return;
    this.lastActionAt = Math.max(this.lastActionAt, at);
    // The click already happened: the baseline is the page the click was made on.
    const saved = isSaveDraft(draft)
      ? peekToasts(page).then((t) =>
          this.waitForSavedRecord(page, draft, 30_000, {
            url: capture.url,
            toasts: t.length,
            header: /\/lightning\/r\//.test(new URL(capture.url).pathname),
          }),
        )
      : null;
    this.opts.onRecordedClick(draft, saved);
  }

  /**
   * Lightning sometimes shows records as `/lightning/r/{id}/view` (no object): adds the object
   * from the id's key prefix so page contexts stay semantic.
   */
  async normalizeUrl(url: string): Promise<string> {
    const u = new URL(url);
    const m = /^\/lightning\/r\/([a-zA-Z0-9]{15,18})\/(view|edit|clone)\b/.exec(u.pathname);
    if (!m?.[1]) return url;
    this.prefixes ??= this.opts.metadata
      .listObjects()
      .then((os) => new Map(os.flatMap((o) => (o.keyPrefix ? [[o.keyPrefix, o.apiName]] : []))))
      .catch(() => new Map<string, string>());
    const object = (await this.prefixes).get(m[1].slice(0, 3));
    if (!object) return url;
    u.pathname = u.pathname.replace(`/lightning/r/${m[1]}/`, `/lightning/r/${object}/${m[1]}/`);
    return u.toString();
  }

  private async withObject(c: RawCapture): Promise<RawCapture> {
    const url = await this.normalizeUrl(c.url);
    return url === c.url ? c : { ...c, url, frameUrl: c.frameUrl === c.url ? url : c.frameUrl };
  }

  /**
   * After a recorded Save: Save detection (toast, record id in the URL or record header) → the
   * saved record; null when the save failed (the errors go to `onError`) or timed out.
   */
  async waitForSavedRecord(
    page: Page,
    draft: Pick<DraftStep, 'pageContext'>,
    timeoutMs = 30_000,
    base?: SaveBaseline,
  ): Promise<SavedRecord | null> {
    const baseline = base ?? (await saveBaseline(page));
    const out = await waitForSaveOutcome(page, baseline, {
      mode: draft.pageContext.mode ?? undefined,
      timeoutMs,
      stopped: () => this.closed,
    });
    if (!out.ok) {
      if (!this.closed && !page.isClosed()) this.opts.onError?.(saveFailureMessage(out.errors));
      return null;
    }
    if (!out.recordId) return null;
    this.ctx.setVar('LastRecordId', out.recordId);
    return { object: out.object ?? draft.pageContext.object ?? '', recordId: out.recordId };
  }

  // ---- navigation recording -----------------------------------------------------------------

  /** Proposes `ui.navigate` / `ui.pageContext` for main-frame URL changes in every tab. */
  private async watchNavigation(): Promise<void> {
    const ctx = this.browser.context;
    const watch = (p: Page) =>
      p.on('framenavigated', (f) => {
        if (f !== p.mainFrame()) return;
        // Opening an app passes `/lightning/app/…` and redirects to its landing page; the
        // debounce below usually only sees the landing page, so remember the app URL here.
        if (/\/lightning\/app\//.test(f.url())) this.appOpened = true;
        this.scheduleNav(p);
      });
    for (const p of ctx.pages()) watch(p);
    ctx.on('page', (p) => {
      watch(p);
      this.scheduleNav(p);
    });
    // Where the session starts (after login) is the baseline, not a proposal.
    this.nav = (await this.readNav(this.page, false)).state;
  }

  private scheduleNav(p: Page): void {
    if (this.navTimer) clearTimeout(this.navTimer);
    this.navTimer = setTimeout(() => {
      this.navTimer = null;
      void this.emitNav(p);
    }, this.opts.navDebounceMs ?? 600);
  }

  private async emitNav(p: Page): Promise<void> {
    if (this.closed || p.isClosed() || !this.opts.onNavigation) return;
    try {
      // A recorded click still being interpreted decides whether this page change is its result.
      await this.clickInFlight?.catch(() => undefined);
      const causedByAction = this.busy || Date.now() - this.lastActionAt < ACTION_WINDOW_MS;
      const r = await this.readNav(p, causedByAction);
      this.nav = r.state;
      // Right after a replay (or during one) the page is where the replayed steps put it.
      if (this.busy || Date.now() < this.settleUntil) return;
      if (r.proposal) this.opts.onNavigation(r.proposal);
    } catch (e) {
      this.opts.onError?.(`Navigation recording: ${(e as Error).message}`);
    }
  }

  private async readNav(p: Page, causedByAction: boolean) {
    const url = await this.normalizeUrl(p.url());
    if (!/^https?:/.test(url)) return { state: this.nav as NavState, proposal: null };
    const md = this.opts.metadata;
    const appLabel = await p
      .locator('one-appnav .appName, .slds-context-bar .appName')
      .first()
      .textContent({ timeout: 1000 })
      .then((t) => (t ?? '').replace(/\s+/g, ' ').trim())
      .catch(() => '');
    let app: { name: string; label: string } | null = null;
    if (appLabel) {
      const apps = await md.components('app').catch(() => []);
      const hit = apps.find((a) => a.label === appLabel);
      app = hit ? { name: hit.name, label: hit.label } : null;
    }
    const obj = /\/lightning\/o\/(\w+)\/new/.exec(new URL(url).pathname)?.[1];
    const recordTypes =
      obj && new URL(url).searchParams.get('recordTypeId')
        ? await md
            .getObject(obj)
            .then((o) => o.recordTypes.map((r) => ({ id: r.id, name: r.name })))
            .catch(() => [])
        : [];
    const appOpened = this.appOpened;
    // Still on the app URL (the redirect to its landing page is slow): keep it for that page.
    if (!/\/lightning\/app\//.test(new URL(url).pathname)) this.appOpened = false;
    return proposeNavigation(url, {
      prev: this.nav,
      appOpened,
      causedByAction,
      vars: this.ctx.vars.snapshot(),
      recordTypes,
      app,
    });
  }

  /** Sets a Builder variable (e.g. the stored record id) so later proposals can use it. */
  /**
   * Loads a test's parameters into the session's test scope (values already set win), then reads
   * Password variables from the keychain.
   */
  async loadParameters(params: Record<string, VariableValue>): Promise<void> {
    for (const [k, v] of Object.entries(params))
      if (this.ctx.vars.get(k) === undefined) this.ctx.vars.set(k, v, 'test');
    await this.ctx.resolvePasswords();
  }

  /** Variables panel: every visible variable with its scope; secrets show `***`. */
  variables(): SessionVariable[] {
    return this.ctx.vars.entries().map((e) => ({
      ...e,
      value:
        e.value instanceof MissingPassword
          ? '*** (not in the keychain)'
          : this.ctx.redactValue(e.value),
    }));
  }

  setVar(name: string, value: unknown): void {
    this.ctx.setVar(name, value);
  }

  async setRecordClicks(on: boolean): Promise<void> {
    await this.recorder.setRecordClicks(on);
  }

  /** Page of the last right-click capture: the tab the user is recording in. */
  lastCapturePage: Page | null = null;
  /** Frame of the last right-click capture: the Quick add popover opens there. */
  lastCaptureFrame: Frame | null = null;
  /** Recording markers: a newer call cancels an older one still resolving. */
  private markGen = 0;

  /** Quick add popover next to the element just captured (M12a-2). */
  async offerQuickAdd(offer: QuickAddOffer): Promise<void> {
    if (this.lastCaptureFrame) await this.recorder.offerQuickAdd(this.lastCaptureFrame, offer);
  }

  /** Closes a pending Quick add popover with a message. */
  /** Closes the Quick add popover with what the host did instead (a toast check, Go to…). */
  async quickAddResult(message: string, ok: boolean): Promise<void> {
    if (this.lastCaptureFrame)
      await this.recorder.quickAddResult(this.lastCaptureFrame, message, ok);
  }

  /** The step continues in the step card: a neutral hint in the page (M12a-5). */
  async quickAddHint(message: string): Promise<void> {
    if (this.lastCaptureFrame) await this.recorder.quickAddHint(this.lastCaptureFrame, message);
  }

  async quickAddFailed(message: string): Promise<void> {
    if (this.lastCaptureFrame) await this.recorder.quickAddFailed(this.lastCaptureFrame, message);
  }

  /**
   * Recording markers: numbers the elements of `pageStep`'s UI Action steps on the live page, in
   * step order; `flash` marks the step just run with a check mark or a cross. Targets are
   * resolved through the locators (semantic, never stored selectors); missing ones are skipped.
   */
  async showMarkers(
    pageStep: UiPageContextStep,
    flash?: { stepId: string; ok: boolean } | null,
  ): Promise<void> {
    const gen = ++this.markGen;
    if (this.busy || this.closed) return;
    await this.recorder.clearMarks();
    let n = 0;
    for (const child of pageStep.steps) {
      if (child.type !== 'ui.action') continue;
      const step = child as UiActionStep;
      if (step.options.disabled) continue;
      n++;
      const t = step.target;
      if (t.kind !== 'sfField' && t.kind !== 'sfButton' && t.kind !== 'sfAction') continue;
      if (gen !== this.markGen || this.busy || this.closed) return;
      const surface = await this.surface(step.frame ?? null, 500).catch(() => null);
      if (!surface) continue;
      const r = await resolve(t, pageStep.page, surface, {
        metadata: this.opts.metadata,
        timeoutMs: 600,
      }).catch(() => null);
      if (!r || gen !== this.markGen) continue;
      await this.recorder.mark(r.locator, {
        n,
        title: `${step.interaction} ${targetTitle(t)}`,
        ...(flash?.stepId === step.id ? { flash: flash.ok ? 'ok' : 'fail' } : {}),
      });
    }
  }

  /**
   * *Use current value*: what the element shows now in this browser (field values through the
   * field's type adapter, other elements their text).
   */
  async readValue(
    target: Target,
    pageContext: PageContext,
    frame: FrameScope | null = null,
  ): Promise<string> {
    const surface = await this.surface(frame);
    if (target.kind === 'sfField') {
      const h = await fieldHandle(target, pageContext, surface, {
        metadata: this.opts.metadata,
        timeoutMs: 3000,
        actionTimeoutMs: 3000,
      });
      return h.read();
    }
    const r = await resolve(target, pageContext, surface, {
      metadata: this.opts.metadata,
      timeoutMs: 3000,
    });
    const el = r.locator.first();
    const value = await el.inputValue({ timeout: 1000 }).catch(() => null);
    return value ?? (await el.innerText({ timeout: 1000 })).trim();
  }

  get page() {
    if (this.lastCapturePage && !this.lastCapturePage.isClosed()) return this.lastCapturePage;
    // Else the most recently opened web page (blank tabs do not count).
    const pages = this.browser.context.pages().filter((p) => /^https?:/.test(p.url()));
    return pages[pages.length - 1] ?? this.browser.page;
  }

  /**
   * Add & Run: runs `step` inside (a copy of) its Page Context container, so the page check and page
   * context are the same as on replay.
   */
  async doStep(pageStep: UiPageContextStep, step: Step): Promise<DoResult> {
    const wrapper: UiPageContextStep = { ...pageStep, steps: [step] };
    this.busy = true;
    await this.recorder.setDriving(true);
    // Stop (M12a-5): aborts the step's waits and keeps it from acting; the result comes at once.
    const stop = new AbortController();
    this.stopping = stop;
    this.ctx.stepSignal = stop.signal;
    this.ctx.recorderStep = true;
    let outer: StepResult;
    try {
      const stopped = new Promise<StepResult>((res) =>
        stop.signal.addEventListener('abort', () =>
          res({
            id: step.id,
            type: step.type,
            label: step.label ?? step.type,
            status: 'failed',
            startedAt: new Date().toISOString(),
            durationMs: 0,
            attempts: 1,
            screenshots: [],
            logs: [],
            children: [],
            error: { name: 'Stopped', message: 'Stopped' },
          }),
        ),
      );
      outer = await Promise.race([runStep(wrapper, this.ctx), stopped]);
    } finally {
      this.stopping = null;
      this.ctx.stepSignal = undefined;
      this.ctx.recorderStep = false;
      this.busy = false;
      await this.recorder.setDriving(false);
      // Click captures from the engine's own click can arrive just after the step returns.
      // (They normally arrive while `busy` is still set; this only covers a late delivery.)
      this.busyUntil = Date.now() + 150;
      this.lastActionAt = Date.now();
    }
    const result = outer.children?.[0] ?? outer;
    const resolved = [...result.logs].reverse().find((l) => l.includes(' → '));
    const t = result.timing;
    const timing = t
      ? ` · wait ${t.waitMs} ms · action ${t.actionMs} ms`
      : ` (${result.durationMs} ms)`;
    const status =
      result.error?.name === 'Stopped'
        ? 'Stopped'
        : result.status === 'passed'
          ? `Done${resolved ? ` · ${resolved}` : ''}${timing}`
          : `Failed: ${result.error?.message ?? 'unknown error'}`;
    return { result, status };
  }

  /** Stops the step Save & Run is running (M12a-5). False when none runs. */
  stopStep(): boolean {
    if (!this.stopping) return false;
    this.stopping.abort();
    return true;
  }

  /**
   * Runs page-changing top-level steps (the UI Navigate steps a new test starts with) through the
   * Engine. The page they end on becomes the navigation baseline, not a proposal.
   */
  async replay(steps: Step[]): Promise<StepResult[]> {
    return this.whileRunning(async () => {
      const out: StepResult[] = [];
      for (const step of steps) {
        const r = await runStep(step, this.ctx);
        out.push(r);
        if (r.status === 'failed') break;
      }
      return out;
    });
  }

  /**
   * Runs `fn` (steps, or a whole test run in this browser) with recording muted: its clicks and
   * page changes are not recorded. The page it ends on becomes the navigation baseline.
   */
  async whileRunning<T>(fn: () => Promise<T>): Promise<T> {
    this.busy = true;
    await this.recorder.setDriving(true);
    try {
      return await fn();
    } finally {
      this.busy = false;
      await this.recorder.setDriving(false);
      this.lastActionAt = 0;
      this.settleUntil = Date.now() + 4000;
      if (this.navTimer) clearTimeout(this.navTimer);
      this.navTimer = null;
      this.nav = (await this.readNav(this.page, false).catch(() => ({ state: this.nav }))).state;
    }
  }

  /** Moves and sizes the browser window (Docked Recorder). Chromium-family only; false otherwise. */
  async setWindowBounds(b: WindowBounds): Promise<boolean> {
    if (this.opts.browser === 'firefox' || this.closed) return false;
    try {
      const cdp = await this.browser.context.newCDPSession(this.page);
      const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number };
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: {
          left: Math.round(b.x),
          top: Math.round(b.y),
          width: Math.round(b.width),
          height: Math.round(b.height),
        },
      });
      await cdp.detach().catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  /** Re-evaluates the strategy chain for the target on the current page. */
  async refreshLocators(
    target: Target,
    pageContext: PageContext,
    frame: FrameScope | null = null,
  ): Promise<LocatorCandidate[]> {
    const surface = await this.surface(frame);
    return listCandidates(target, pageContext, surface, { metadata: this.opts.metadata });
  }

  /** The page, or the frame of a Frame scope. */
  private async surface(frame: FrameScope | null, timeoutMs = 3000): Promise<Surface> {
    return frame ? findFrame(this.page, frame, timeoutMs) : this.page;
  }

  /**
   * Test locator for page-object candidates: the visible matches of each locator on the live
   * page; the first single match is highlighted.
   */
  async testPoLocators(
    locators: PoLocator[],
    frame: FrameScope | null = null,
  ): Promise<{ counts: number[]; errors: (string | null)[] }> {
    const surface = await this.surface(frame);
    const r = await countPoLocators(surface, locators);
    const first = r.findIndex((x) => x.count === 1);
    if (first >= 0) {
      const scope =
        'keyboard' in surface ? (await activeScope(surface)).locator : surface.locator('body');
      const l = locators[first];
      if (l)
        await this.recorder.spot(
          await poLocator(scope, surface, l),
          `Locator ${first + 1} · 1 match`,
        );
    }
    return { counts: r.map((x) => x.count), errors: r.map((x) => x.error ?? null) };
  }

  /** Resolves the target, highlights the match and reports which strategy won. */
  async testLocator(
    target: Target,
    pageContext: PageContext,
    frame: FrameScope | null = null,
  ): Promise<LocatorTest> {
    try {
      const po =
        target.kind === 'poField'
          ? await loadFile(this.opts.projectRoot, target.pageObject.path, 'pageObject')
          : undefined;
      if (
        target.kind === 'sfListView' ||
        target.kind === 'sfRelatedList' ||
        (po &&
          target.kind === 'poField' &&
          po.tables.some((t) => t.name === target.pageObject.element))
      ) {
        const tb = await tableHandle(target, await this.surface(frame), {
          timeoutMs: 3000,
          ...(po ? { pageObject: po } : {}),
        });
        await this.recorder.spot(tb.root, 'Table found');
        const n = await tb.rows().count();
        return {
          strategy: null,
          count: 1,
          message: `Table ${tb.describe} ✓ ${n} rows loaded (${tb.kind})`,
        };
      }
      const r = await resolve(target, pageContext, await this.surface(frame), {
        metadata: this.opts.metadata,
        timeoutMs: 3000,
        ...(po ? { pageObjectDef: po } : {}),
      });
      await this.recorder.spot(r.locator, 'Found · 1 match');
      return {
        strategy: r.strategy,
        count: 1,
        message: `Resolved via ${r.strategy} ✓ 1 match (${r.scope})`,
      };
    } catch (e) {
      return { strategy: null, count: 0, message: (e as Error).message };
    }
  }

  async setRecording(on: boolean): Promise<void> {
    await this.recorder.setEnabled(on);
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.navTimer) clearTimeout(this.navTimer);
    await this.ctx.close();
    await this.browser.context.close().catch(() => undefined);
  }
}
