import { join } from 'node:path';
import {
  BuilderSession,
  browserFromEnv,
  isSaveDraft,
  type LoggedInBrowser,
  logRecorderRefusal,
  profileName,
  type BuilderSessionOptions,
  type WindowBounds,
} from '@saral/engine';
import type { LocatorCandidate } from '@saral/locators';
import type { Page } from 'playwright';
import type { MetadataService, SecretStore } from '@saral/metadata';
import {
  ConnectionSchema,
  NavigateTargetSchema,
  PageContextSchema,
  UiActionStepSchema,
  UiCheckLayoutStepSchema,
  markExpectSaveError,
  UiPageMessageStepSchema,
  UiNavigateStepSchema,
  UiPageContextStepSchema,
  applyOp,
  describeType,
  findStep,
  ensureConnect,
  insertStep,
  insertTopLevel,
  locate,
  newStepId,
  setStepOption,
  type Connection,
  type FrameScope,
  type PageContext,
  type PoLocator,
  type Step,
  type Target,
  type TestCase,
  type UiPageContextStep,
  type VariableValue,
} from '@saral/model';
import {
  isQuickAction,
  isTabUrl,
  parseUrl,
  quickOffer,
  suggestVariable,
  type DraftStep,
  type NavProposal,
  type QuickAddAnswer,
  type QuickAddOffer,
  type QuickAddRequest,
} from '@saral/recorder';
import {
  editsFromDraft,
  fieldDropStep,
  requiredFields,
  stepFromEdits,
  valueTypeOfField,
} from '@saral/steps/builder';
import { loadProject } from '@saral/model/node';
import { builtinRegistry } from '@saral/steps';
import type {
  AcceptNavInput,
  BuilderAddInput,
  BuilderAddResult,
  BuilderEvent,
  BuilderRerunInput,
  BuilderVariablesDto,
  BuilderStateDto,
  LocatorTestDto,
  RunFromCheckDto,
} from '../shared/ipc';
import { testRelPath } from './tests';
import { createDocumentStore, type DocumentStore } from './documents';

/** What the host needs from a Builder session (the engine's `BuilderSession`, or a fake in tests). */
export interface BuilderLike {
  page: Page;
  doStep(
    pageStep: UiPageContextStep,
    step: Step,
  ): Promise<{
    status: string;
    result: {
      status: string;
      output?: unknown;
      /** Step label and Step timing (M12a-5); absent in older fakes. */
      label?: string;
      timing?: { waitMs: number; actionMs: number };
    };
  }>;
  testLocator(
    target: Target,
    page: PageContext,
    frame?: FrameScope | null,
  ): Promise<LocatorTestDto>;
  refreshLocators(
    target: Target,
    page: PageContext,
    frame?: FrameScope | null,
  ): Promise<LocatorCandidate[]>;
  setRecordClicks(on: boolean): Promise<void>;
  /** New page-object element: visible matches per locator (optional in fakes). */
  testPoLocators?(
    locators: PoLocator[],
    frame?: FrameScope | null,
  ): Promise<{ counts: number[]; errors: (string | null)[] }>;
  setVar(name: string, value: unknown): void;
  /** Variables panel (optional in fakes). */
  variables?(): { name: string; scope: string; value: unknown }[];
  /** Test parameters into the session, Password variables from the keychain (optional in fakes). */
  loadParameters?(params: Record<string, VariableValue>): Promise<void>;
  /** Runs the test's first UI Navigate steps through the Engine (optional in fakes). */
  replay?(steps: Step[]): Promise<{ status: string; error?: { message: string } | undefined }[]>;
  /** Runs `fn` with recording muted (a test run in this browser; optional in fakes). */
  whileRunning?<T>(fn: () => Promise<T>): Promise<T>;
  /** Docked Recorder: moves the browser window (optional in fakes). */
  setWindowBounds?(b: WindowBounds): Promise<boolean>;
  /** Pause / resume: hover highlight and right-click menu off / on (optional in fakes). */
  setRecording?(on: boolean): Promise<void>;
  /** Quick add popover next to the element just captured (optional in fakes; M12a-2). */
  offerQuickAdd?(offer: QuickAddOffer): Promise<void>;
  /** Closes a pending Quick add popover with a message (optional in fakes). */
  quickAddFailed?(message: string): Promise<void>;
  /** Neutral hint in the page: the step continues in the step card (M12a-5). */
  quickAddHint?(message: string): Promise<void>;
  /** Stop the step Save & Run is running (M12a-5). */
  stopStep?(): boolean;
  /** Closes the Quick add popover with a result (optional in fakes; M12a-3). */
  quickAddResult?(message: string, ok: boolean): Promise<void>;
  /** Recording markers for the steps of a UI Page Context (optional in fakes). */
  showMarkers?(
    pageStep: UiPageContextStep,
    flash?: { stepId: string; ok: boolean } | null,
  ): Promise<void>;
  /** *Use current value*: what the element shows now (optional in fakes). */
  readValue?(target: Target, page: PageContext, frame?: FrameScope | null): Promise<string>;
  close(): Promise<void>;
  browser: { context: { on(event: 'close', cb: () => void): unknown } };
}

export interface BuilderDeps {
  secrets: SecretStore;
  metadata: (root: string, conn: string) => Promise<MetadataService>;
  /** Folder for persistent Builder browser profiles. */
  profileRoot: string;
  emit: (e: BuilderEvent) => void;
  headless?: boolean;
  start?: (opts: BuilderSessionOptions) => Promise<BuilderLike>;
  /** Open test documents; Builder edits land there (undoable, saved with the test). */
  docs?: DocumentStore;
}

interface Active {
  session: BuilderLike;
  root: string;
  connection: string;
  relPath: string;
  recordClicks: boolean;
  /** Insertion point for recorded clicks: last inserted or selected step. */
  cursor: string | null;
  /** Output of the last step run in the session (Variables panel). */
  lastOutput: { stepId: string; value: unknown } | null;
  /** Auto page steps: accept navigation proposals without asking. */
  autoNav: boolean;
  docked: boolean;
  /** Recording paused: no hover highlight, no right-click menu (M12a-2). */
  paused: boolean;
  /**
   * The Save click just added and run, when Salesforce refused the save: a Check Salesforce
   * message on the error recorded next marks it Expect save error (M12a-5).
   */
  lastFailedSave?: string | null;
}

/** Host-side launch options: the Docked Recorder's browser bounds come from the window manager. */
export interface HostLaunchOptions {
  replay?: boolean;
  autoNav?: boolean;
  docked?: boolean;
  windowBounds?: WindowBounds;
}

/** Connection name of a Saral Recorder session on a web page (not saved as a file). */
export const WEB_CONNECTION = 'Web';

/** Metadata service of a web session: every call fails (no Salesforce API). */
export function noMetadata(url: string): MetadataService {
  const fail = () => Promise.reject(new Error(`${url} is a web page: no Salesforce metadata`));
  // Every method of MetadataService answers with the same rejection.
  return new Proxy({} as MetadataService, {
    get: (_t, key) => (key === 'then' ? undefined : fail),
  });
}

const VAR_NAME = /^[A-Za-z_]\w*$/;
/** Quick add Assert value…: longest wait for a running Save & Run plus the read. */
const READ_LIMIT_MS = 60_000;
/** …and for the read alone (it runs in the edit queue). */
const READ_ONE_MS = 10_000;
/** A Save & Run over this is flagged slow in the Status history (M12a-5). */
const SLOW_STEP_MS = 3000;
const RECORD_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** Hosts at most one Builder session (one Chromium window) for the open project. */
export function createBuilderHost(deps: BuilderDeps) {
  const start = deps.start ?? ((o: BuilderSessionOptions) => BuilderSession.start(o));
  const docs = deps.docs ?? createDocumentStore({ emit: () => undefined });
  const registry = builtinRegistry();
  let active: Active | null = null;
  // Add requests run one at a time: each reads, edits and saves the test file.
  let queue: Promise<unknown> = Promise.resolve();

  const state = (a: Active): BuilderStateDto => ({
    root: a.root,
    connection: a.connection,
    relPath: a.relPath,
    url: a.session.page.url(),
    recordClicks: a.recordClicks,
    autoNav: a.autoNav,
    docked: a.docked,
    paused: a.paused,
  });
  const need = (): Active => {
    if (!active) throw new Error('The Saral Recorder is not running');
    return active;
  };

  /** The latest Add: what it was given, the step it created, and whether it has answered. */
  interface PendingAdd {
    selectedId: string | null;
    stepId: string | null;
    settled: boolean;
  }
  let lastAdd: PendingAdd | null = null;

  /** Runs file edits one at a time: each reads, edits and saves the test file. */
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  };
  /** An undoable edit of the Builder's test document (not written to disk until saved). */
  const edit = <R extends { test: TestCase }>(
    label: string | ((r: R) => string),
    fn: (a: Active, test: TestCase) => R | Promise<R>,
  ) =>
    serial(async (): Promise<R> => {
      const a = need();
      return docs.edit(a.root, a.relPath, label, (test) => fn(a, test));
    });

  /** The test's parameters into the session (Password variables read from the keychain). */
  const loadParams = async (a: Active) => {
    if (!a.session.loadParameters) return;
    const test = await docs.read(a.root, a.relPath).catch(() => null);
    if (test?.parameters) await a.session.loadParameters(test.parameters);
  };

  /** Quick add drafts waiting for the popover's answer (id → draft); the newest few are kept. */
  const quickDrafts = new Map<string, DraftStep>();
  let quickSeq = 0;

  /** Recording markers after a step was saved (and maybe run): never blocks the caller. */
  const refreshMarkers = (
    a: Active,
    pageStep: UiPageContextStep | null,
    flash?: { stepId: string; ok: boolean } | null,
  ) => {
    if (pageStep && a.session.showMarkers)
      void a.session.showMarkers(pageStep, flash ?? null).catch(() => undefined);
  };

  /** Step timing of a Save & Run into the Status history (M12a-5); over 3 s is flagged. */
  const emitTiming = (r: { label?: string; timing?: { waitMs: number; actionMs: number } }) => {
    if (!r.timing) return;
    const { waitMs, actionMs } = r.timing;
    deps.emit({
      kind: 'status',
      message: `${r.label ?? 'Step'} · wait ${waitMs} ms · action ${actionMs} ms`,
      timing: { waitMs, actionMs, slow: waitMs + actionMs > SLOW_STEP_MS },
    });
  };

  /** Variable suggestion (M12a-5): the session variable whose value is the draft's value. */
  const withSuggestion = (draft: DraftStep): DraftStep => {
    const vars = active?.session.variables?.() ?? [];
    const name = suggestVariable(draft.value, vars);
    return name ? { ...draft, suggestedVariable: name } : draft;
  };

  /** Right-click Set value… / Assert value… / Click: the popover in the page offers the step. */
  const offerQuick = async (draft: DraftStep) => {
    const a = active;
    if (!a) return;
    const id = `q${++quickSeq}`;
    const offer = quickOffer(withSuggestion(draft), id);
    if (!offer || !a.session.offerQuickAdd) {
      // Needs the step card (a table row, an element with nothing stable to find it by): a
      // neutral hint, not an error, and the step card opens.
      await a.session.quickAddHint?.('Opened in the Saral Recorder to finish this step');
      deps.emit({ kind: 'draft', draft: withSuggestion(draft) });
      return;
    }
    // Assert value…: what the field shows now, read like a step reads it (the type adapter).
    // A Save & Run still in progress changes the field: wait for it first (a right-click made
    // while it runs captured the value from before it). The popover shows "reading…" meanwhile.
    if (offer.interaction === 'assert' && draft.target.kind === 'sfField' && a.session.readValue) {
      const target = draft.target;
      // In the queue, so it starts after the running Save & Run; bounded, so it never holds it.
      const read = serial(() =>
        Promise.race([
          need().session.readValue?.(target, draft.pageContext, draft.frame) ??
            Promise.resolve(null),
          new Promise<null>((r) => setTimeout(() => r(null), READ_ONE_MS)),
        ]),
      ).catch(() => null);
      const now = await Promise.race([
        read,
        new Promise<null>((r) => setTimeout(() => r(null), READ_LIMIT_MS)),
      ]);
      if (now !== null) offer.current = now;
    }
    quickDrafts.set(id, draft);
    for (const k of [...quickDrafts.keys()].slice(0, -10)) quickDrafts.delete(k);
    await a.session.offerQuickAdd(offer);
  };

  /** Offers to store the saved record's id (default {LastRecordId}). */
  const offerSave = (stepId: string, object: string, recordId: string) => {
    need().session.setVar('LastRecordId', recordId);
    deps.emit({ kind: 'saveOffer', stepId, object, recordId });
  };

  /** A left-click on a button: saved straight into the test at the cursor (not executed again). */
  const recordClick = async (
    draft: DraftStep,
    saved: Promise<{ object: string; recordId: string } | null> | null,
  ) => {
    try {
      const e = editsFromDraft(draft);
      if (!e) return;
      const t = e.target;
      const name = t.kind === 'sfButton' || t.kind === 'sfAction' ? ` "${t.name}"` : '';
      const r = await edit(`Record click${name}`, (a, test) => {
        const step = UiActionStepSchema.parse({ ...stepFromEdits(e), id: newStepId(test) });
        const ins = insertStep(test, step, {
          selectedId: a.cursor,
          pageContext: e.pageContext,
          connection: a.connection,
        });
        a.cursor = ins.stepId;
        return { test: ins.test, stepId: ins.stepId, relPath: a.relPath };
      });
      deps.emit({
        kind: 'recorded',
        relPath: r.relPath,
        stepId: r.stepId,
        status: `Recorded click${name}`,
      });
      const rec = saved ? await saved : null;
      if (rec && active) offerSave(r.stepId, rec.object, rec.recordId);
    } catch (err) {
      deps.emit({ kind: 'status', message: (err as Error).message, error: true });
    }
  };

  /**
   * Recorder right-click "Check page layout": adds a Check Page Layout step (`source: metadata`)
   * inside the record page's Page Context at the cursor, then runs it on the page.
   */
  const checkLayout = async (draft: DraftStep) => {
    try {
      const page = draft.pageContext;
      if (page.kind !== 'sfRecord' || !page.object)
        throw new Error('Check page layout works on a record page (new, edit or view)');
      const r = await edit('Add Check Page Layout', (a, test) => {
        const step = UiCheckLayoutStepSchema.parse({
          id: newStepId(test),
          type: 'ui.checkLayout',
          source: 'metadata',
        });
        const ins = insertStep(test, step, {
          selectedId: a.cursor,
          pageContext: page,
          connection: a.connection,
        });
        a.cursor = ins.stepId;
        return { ...ins, step, relPath: a.relPath };
      });
      deps.emit({
        kind: 'recorded',
        relPath: r.relPath,
        stepId: r.stepId,
        status: `Added Check Page Layout (${page.object})`,
      });
      const done = await serial(() => need().session.doStep(r.pageStep, r.step));
      const passed = done.result.status === 'passed';
      deps.emit({
        kind: 'status',
        message: passed
          ? 'Check Page Layout passed'
          : `Check Page Layout ${done.status.replace(/^Failed/, 'failed')}`,
        error: !passed,
      });
    } catch (err) {
      deps.emit({ kind: 'status', message: (err as Error).message, error: true });
    }
  };

  /**
   * Assert value… on a toast (M12a-3): toasts close by themselves, so by Save & Run the message
   * is gone. Adds a Check Salesforce message (toast contains the text read at the right-click) inside the
   * Page Context at the cursor; it counts as passed from that reading and is not run again. In a
   * test run it waits for the toast.
   */
  const assertToast = async (draft: DraftStep) => {
    const text = (draft.toast ?? '').trim();
    try {
      const r = await edit('Add Check Salesforce message', (a, test) => {
        const step = UiPageMessageStepSchema.parse({
          id: newStepId(test),
          type: 'ui.pageMessage',
          source: 'toast',
          op: 'contains',
          expected: text,
        });
        const ins = insertStep(test, step, {
          selectedId: a.cursor,
          pageContext: draft.pageContext,
          connection: a.connection,
        });
        a.cursor = ins.stepId;
        return { ...ins, step, relPath: a.relPath };
      });
      const status = `Added Check Salesforce message: toast contains "${text}" (checked now, passed)`;
      await active?.session.quickAddResult?.('Toast check added', true);
      deps.emit({ kind: 'recorded', relPath: r.relPath, stepId: r.stepId, status });
    } catch (err) {
      await active?.session.quickAddResult?.((err as Error).message, false);
      deps.emit({ kind: 'status', message: (err as Error).message, error: true });
    }
  };

  /**
   * Assert value… on the "We hit a snag" error dialog or a page error (M12a-5): adds a Check
   * Salesforce message (Salesforce error contains the text read at the right-click) and runs it.
   * Right after a Save that Salesforce refused, that Save step is marked Expect save error in the
   * same edit (one undo entry), so the test records the failure as expected.
   */
  const assertPageError = async (draft: DraftStep) => {
    const text = (draft.pageError ?? '').trim();
    try {
      const r = await edit('Add Check Salesforce message', (a, test) => {
        const save = a.lastFailedSave && a.cursor === a.lastFailedSave ? a.lastFailedSave : null;
        const base = save ? markExpectSaveError(test, save) : test;
        const step = UiPageMessageStepSchema.parse({
          id: newStepId(base),
          type: 'ui.pageMessage',
          source: 'pageError',
          op: 'contains',
          expected: text,
        });
        const ins = insertStep(base, step, {
          selectedId: a.cursor,
          pageContext: draft.pageContext,
          connection: a.connection,
        });
        a.cursor = ins.stepId;
        a.lastFailedSave = null;
        return { ...ins, step, save, relPath: a.relPath };
      });
      const done = await need().session.doStep(r.pageStep, r.step);
      const passed = done.result.status === 'passed';
      emitTiming(done.result);
      if (r.save) refreshMarkers(need(), r.pageStep, { stepId: r.save, ok: true });
      refreshMarkers(need(), r.pageStep, { stepId: r.stepId, ok: passed });
      const status = `${r.save ? 'Save now expects this error · ' : ''}${done.status}`;
      await active?.session.quickAddResult?.(
        passed ? 'Salesforce message checked' : done.status,
        passed,
      );
      deps.emit({
        kind: 'recorded',
        relPath: r.relPath,
        stepId: r.stepId,
        status,
        ...(r.save ? { expectedSaveError: r.save } : {}),
      });
    } catch (err) {
      await active?.session.quickAddResult?.((err as Error).message, false);
      deps.emit({ kind: 'status', message: (err as Error).message, error: true });
    }
  };

  /**
   * Click (or Open in Recorder) on an app navigation bar item for an object (M12a-3): records
   * Go to the object's home as a UI Navigate (no page-object element) and runs it.
   */
  const goToNav = async (nav: { label: string; object: string }) => {
    try {
      const r = await insertNav(
        {
          kind: 'navigate',
          to: { kind: 'objectHome', object: nav.object },
          page: { kind: 'sfList', object: nav.object, recordType: null },
        },
        null,
      );
      const a = need();
      deps.emit({
        kind: 'recorded',
        relPath: a.relPath,
        stepId: r.stepId,
        status: `Recorded Go to ${nav.label}`,
      });
      const step = r.test.steps.find((s) => s.id === r.stepId);
      const replay = a.session.replay?.bind(a.session);
      const results = step && replay ? await serial(() => replay([step])) : [];
      const failed = results.find((x) => x.status === 'failed');
      await a.session.quickAddResult?.(
        failed ? `Go to ${nav.label} failed` : `Go to ${nav.label}`,
        !failed,
      );
      if (failed)
        deps.emit({
          kind: 'status',
          message: `Go to ${nav.label} failed: ${failed.error?.message ?? 'unknown error'}`,
          error: true,
        });
    } catch (err) {
      await active?.session.quickAddResult?.((err as Error).message, false);
      deps.emit({ kind: 'status', message: (err as Error).message, error: true });
    }
  };

  /** Proposal → `ui.navigate` or an empty `ui.pageContext` at the page level (not run). */
  const insertNav = (
    input: AcceptNavInput,
    selectedId: string | null,
  ): Promise<{ test: TestCase; stepId: string }> =>
    edit(input.kind === 'navigate' ? 'Add UI Navigate' : 'Add Page Context', (a, test) => {
      const page = PageContextSchema.parse(input.page);
      const id = newStepId(test);
      let step: Step;
      if (input.kind === 'navigate') {
        const to = NavigateTargetSchema.parse(input.to);
        // Salesforce pages are recorded semantically; raw URLs only by hand. A custom tab's path
        // names the tab only (B09).
        if (to.kind === 'url' && !isTabUrl(to.url))
          throw new Error('Navigation proposals never use raw URLs');
        step = UiNavigateStepSchema.parse({
          id,
          type: 'ui.navigate',
          connection: a.connection,
          to,
        });
      } else {
        step = UiPageContextStepSchema.parse({
          id,
          type: 'ui.pageContext',
          connection: a.connection,
          page,
          steps: [],
        });
      }
      const r = insertTopLevel(test, step, selectedId ?? a.cursor);
      a.cursor = r.stepId;
      return r;
    });

  /**
   * A page change: with Auto page steps on, recorded straight into the test (a hard-coded record
   * id still asks, so the user can pick a variable); otherwise a proposal card.
   */
  const onNavigation = async (proposal: NavProposal) => {
    const a = active;
    const auto =
      a?.autoNav &&
      !proposal.hardCodedId &&
      (proposal.kind === 'pageContext' ||
        (proposal.to && (proposal.to.kind !== 'url' || isTabUrl(proposal.to.url))));
    if (!auto) {
      deps.emit({ kind: 'navigation', proposal });
      return;
    }
    try {
      const r = await insertNav(
        { kind: proposal.kind, page: proposal.page, ...(proposal.to ? { to: proposal.to } : {}) },
        null,
      );
      deps.emit({
        kind: 'recorded',
        relPath: a.relPath,
        stepId: r.stepId,
        status: `Recorded ${proposal.label}`,
      });
    } catch (e) {
      deps.emit({ kind: 'status', message: (e as Error).message, error: true });
    }
  };

  /** New test: runs its first UI Navigate steps (after UI Connect) so the browser opens there. */
  const replayStart = async (a: Active) => {
    if (!a.session.replay) return;
    const test = await docs.read(a.root, a.relPath).catch(() => null);
    if (!test) return;
    const steps: Step[] = [];
    for (const s of test.steps) {
      if (s.type === 'ui.connect') continue;
      if (s.type !== 'ui.navigate' || s.options.disabled) break;
      steps.push(s);
    }
    if (!steps.length) return;
    const results = await a.session.replay(steps);
    const failed = results.find((r) => r.status === 'failed');
    deps.emit(
      failed
        ? {
            kind: 'status',
            message: `Opening the start page failed: ${failed.error?.message ?? 'unknown error'}`,
            error: true,
          }
        : {
            kind: 'status',
            message: `Opened ${steps.map((st) => registry.get(st.type).describe?.(st) ?? describeType(st.type)).join(' → ')}`,
          },
    );
    a.cursor = steps[steps.length - 1]?.id ?? a.cursor;
  };

  return {
    /**
     * Saral Recorder on a web page with no connection file: an in-memory web connection
     * (`Web`, `auth: web`) for this session only. Steps record against connection `Web`.
     */
    async launchWeb(root: string, url: string, relPath: string): Promise<BuilderStateDto> {
      const u = url.trim();
      if (!/^https?:\/\//i.test(u)) throw new Error('Enter a web address starting with http(s)://');
      const connection = ConnectionSchema.parse({ name: WEB_CONNECTION, auth: 'web', url: u });
      if (active) await this.close();
      return this.launch(root, WEB_CONNECTION, relPath, connection);
    },

    async launch(
      root: string,
      conn: string,
      relPath: string,
      adHoc?: Connection,
      opts: HostLaunchOptions = {},
    ): Promise<BuilderStateDto> {
      const rel = testRelPath(relPath);
      if (active) {
        if (active.root === root && active.connection === conn && !adHoc) {
          active.relPath = rel;
          if (opts.autoNav !== undefined) active.autoNav = opts.autoNav;
          if (opts.docked !== undefined) active.docked = opts.docked;
          await this.ensureConnect();
          if (opts.replay) await replayStart(active);
          if (opts.windowBounds) await active.session.setWindowBounds?.(opts.windowBounds);
          return state(active);
        }
        await this.close();
      }
      const project = await loadProject(root);
      const connection = adHoc ?? Object.values(project.connections).find((c) => c.name === conn);
      if (!connection) throw new Error(`Connection "${conn}" not found`);
      // A web page has no Salesforce metadata: every lookup fails and the recorder falls back
      // to page-object elements.
      const metadata =
        connection.auth === 'web' ? noMetadata(connection.url) : await deps.metadata(root, conn);
      // SARAL_BROWSER (CI, cross-browser runs) wins over the project's browser.
      const browserName = browserFromEnv() ?? project.project?.browser.name;
      const session = await start({
        connection,
        resolveConnection: async (n) => {
          const c = Object.values(project.connections).find((x) => x.name === n);
          if (!c) throw new Error(`Connection "${n}" not found`);
          return c;
        },
        secrets: deps.secrets,
        projectRoot: root,
        registry: builtinRegistry(),
        userDataDir: join(deps.profileRoot, profileName(conn, browserName)),
        ...(browserName ? { browser: browserName } : {}),
        metadata,
        outDir: join(root, 'results', 'builder'),
        ...(deps.headless ? { headless: true } : {}),
        ...(opts.windowBounds ? { windowBounds: opts.windowBounds } : {}),
        ...(project.project?.browser.permissions
          ? { permissions: project.project.browser.permissions }
          : {}),
        onDraft: (draft) =>
          draft.action === 'checkLayout'
            ? void checkLayout(draft)
            : draft.toast && draft.action === 'addAssertion'
              ? void assertToast(draft)
              : draft.pageError && draft.action === 'addAssertion'
                ? void assertPageError(draft)
                : draft.navTo && (draft.action === 'clickElement' || draft.action === 'addStep')
                  ? void goToNav(draft.navTo)
                  : isQuickAction(draft.action)
                    ? void offerQuick(draft)
                    : deps.emit({ kind: 'draft', draft: withSuggestion(draft) }),
        onQuickAdd: (req) => this.quickAdd(req),
        onNavigation: (proposal) => void onNavigation(proposal),
        onRecordedClick: (draft, saved) => void recordClick(draft, saved),
        onError: (message) => deps.emit({ kind: 'status', message, error: true }),
        // Recorder refusal: logged per test (Run report count) and shown in the status history.
        onRefusal: (message) => {
          const test = active?.relPath ?? rel;
          void logRecorderRefusal(root, test, message)
            .then((r) =>
              deps.emit({
                kind: 'status',
                message,
                error: true,
                refusal: { test, ...(r.field ? { field: r.field } : {}) },
              }),
            )
            .catch(() => deps.emit({ kind: 'status', message, error: true }));
        },
      });
      const a: Active = {
        session,
        root,
        connection: conn,
        relPath: rel,
        recordClicks: false,
        cursor: null,
        lastOutput: null,
        lastFailedSave: null,
        autoNav: opts.autoNav ?? opts.docked ?? false,
        docked: opts.docked ?? false,
        paused: false,
      };
      active = a;
      session.browser.context.on('close', () => {
        if (active === a) {
          active = null;
          deps.emit({ kind: 'closed', reason: 'browser' });
        }
      });
      await this.ensureConnect();
      await loadParams(a);
      if (opts.replay) await replayStart(a);
      return state(a);
    },

    /** Variables panel: the session's variables (secrets masked) and the last step's output. */
    variables(): BuilderVariablesDto {
      const a = need();
      return { variables: a.session.variables?.() ?? [], lastOutput: a.lastOutput };
    },

    /** Every Builder test starts by connecting: inserts `ui.connect` when missing. */
    async ensureConnect(): Promise<void> {
      await edit('Add UI Connect', (a, test) => {
        const c = ensureConnect(test, a.connection);
        if (c.added && !a.cursor) a.cursor = c.stepId;
        return { test: c.test };
      });
    },

    setCursor(stepId: string | null): void {
      if (active) active.cursor = stepId;
    },

    /**
     * Run from here in this browser: is the page the one the UI Page Context holding `stepId`
     * expects (kind, object and mode)? Steps outside a UI Page Context need no particular page.
     */
    async checkRunFrom(stepId: string): Promise<RunFromCheckDto> {
      const a = need();
      const test = await docs.read(a.root, a.relPath);
      const hit = locate(test.steps, stepId);
      if (!hit) throw new Error(`Step ${stepId} is not in the test`);
      const holder = [...hit.ancestors, hit.step]
        .reverse()
        .find((s): s is UiPageContextStep => s.type === 'ui.pageContext');
      if (!holder) return { ok: true };
      const want = holder.page;
      let url = '';
      try {
        url = a.session.page.url();
      } catch {
        // the page is gone: no match
      }
      const here = /^https?:/.test(url) ? parseUrl(url) : null;
      const lower = (x: string | null | undefined) => (x ?? '').toLowerCase();
      if (
        here &&
        here.kind === want.kind &&
        lower(here.object) === lower(want.object) &&
        (!want.mode || here.mode === want.mode)
      )
        return { ok: true };
      const label = (p: PageContext | null) =>
        !p ? 'no Salesforce page' : [p.object ?? p.kind, p.mode].filter(Boolean).join(' · ');
      const expected = label(want);
      const actual = label(here);
      return {
        ok: false,
        expected,
        actual,
        message: `This step runs on ${expected}, but the browser is on ${actual}. Open ${expected} and fill in what the earlier steps would have, or run the whole test.`,
      };
    },

    /** Pause / resume recording (Docked Recorder header, M12a-2). */
    /** Stop on the running Save & Run (M12a-5): ends the step; false when none runs. */
    stopStep(): boolean {
      return active?.session.stopStep?.() ?? false;
    },

    async setPaused(on: boolean): Promise<BuilderStateDto> {
      const a = need();
      await a.session.setRecording?.(!on);
      a.paused = on;
      return state(a);
    },

    /**
     * Quick add popover answer: Save & Run inserts the step at the cursor and runs it (the same
     * path as the step card's Save & Run); More options opens it in the step card instead.
     */
    async quickAdd(req: QuickAddRequest): Promise<QuickAddAnswer> {
      const draft = quickDrafts.get(req.id);
      if (!draft) return { ok: false, message: 'This popover is out of date: right-click again' };
      quickDrafts.delete(req.id);
      const chosen: DraftStep = {
        ...draft,
        interaction: req.interaction,
        value: req.interaction === 'click' ? null : req.value,
      };
      if (req.more) {
        deps.emit({ kind: 'draft', draft: chosen });
        return { ok: null, message: 'Opened in the Saral Recorder' };
      }
      const e = editsFromDraft(chosen);
      if (!e) return { ok: false, message: 'Nothing to record for this element' };
      if (req.interaction === 'assert') e.expected = req.value;
      else if (req.interaction !== 'click') e.value = req.value;
      const a = need();
      const r = await this.add({
        step: stepFromEdits(e),
        pageContext: draft.pageContext,
        wrap: false,
        selectedId: a.cursor,
        run: true,
      });
      deps.emit({ kind: 'recorded', relPath: a.relPath, stepId: r.stepId, status: r.status });
      return { ok: r.passed, message: r.status };
    },

    /** *Use current value*: what the element shows in the Recorder's browser now. */
    readValue: (target: Target, page: PageContext, frame: FrameScope | null = null) => {
      const s = need().session;
      if (!s.readValue) throw new Error('Reading the current value is not available');
      return s.readValue(target, page, frame);
    },

    async setRecordClicks(on: boolean): Promise<BuilderStateDto> {
      const a = need();
      await a.session.setRecordClicks(on);
      a.recordClicks = on;
      return state(a);
    },

    /** Accepted proposal → `ui.navigate` or an empty `ui.pageContext` at the page level (not run). */
    acceptNav(
      input: AcceptNavInput,
      selectedId: string | null,
    ): Promise<{ test: TestCase; stepId: string }> {
      return insertNav(input, selectedId);
    },

    /**
     * Marks the session as running in the Docked Recorder (or not). Null when the Recorder has
     * stopped: its window closes after its browser, and that close must not throw (M12a-3).
     */
    setDocked(on: boolean): BuilderStateDto | null {
      const a = active;
      if (!a) return null;
      a.docked = on;
      if (on) a.autoNav = true;
      return state(a);
    },

    /** Auto page steps on / off. */
    setAutoNav(on: boolean): BuilderStateDto {
      const a = need();
      a.autoNav = on;
      return state(a);
    },

    /** Docked Recorder: moves the browser window; false when the browser cannot be moved. */
    async setWindowBounds(b: WindowBounds): Promise<boolean> {
      return (await active?.session.setWindowBounds?.(b)) ?? false;
    },

    /** Store record id: `options.saveTo` on the Save step + the variable in the session. */
    async storeRecordId(
      stepId: string,
      name: string,
      recordId: string,
    ): Promise<{ test: TestCase }> {
      if (!VAR_NAME.test(name)) throw new Error('Variable names are letters, digits and _');
      if (!RECORD_ID.test(recordId)) throw new Error(`"${recordId}" is not a Salesforce record id`);
      return edit(`Store record id in ${name}`, (a, test) => {
        const next = setStepOption(test, stepId, { saveTo: name });
        a.session.setVar(name, recordId);
        return { test: next };
      });
    },

    /** The Builder's current page (tests and e2e). */
    page: (): Page | null => active?.session.page ?? null,

    state: (): BuilderStateDto | null => (active ? state(active) : null),

    /** The Saral Recorder's open browser (Debug runs in it while it is open). */
    openBrowser: () =>
      active
        ? {
            root: active.root,
            connection: active.connection,
            // A real session is a BuilderSession, whose browser is a LoggedInBrowser.
            browser: active.session.browser as unknown as LoggedInBrowser,
            whileRunning: <T>(fn: () => Promise<T>): Promise<T> =>
              active?.session.whileRunning ? active.session.whileRunning(fn) : fn(),
          }
        : null,

    async setTest(relPath: string): Promise<BuilderStateDto> {
      const a = need();
      a.relPath = testRelPath(relPath);
      await loadParams(a);
      return state(a);
    },

    async close(): Promise<void> {
      const a = active;
      active = null;
      if (a) await a.session.close().catch(() => undefined);
      // Every window hears it: closed from the Docked Recorder, Studio drops its docked bar and
      // offers Continue recording again (M12a-5).
      if (a) deps.emit({ kind: 'closed' });
    },

    /** Add (save) or Add & Run (save, then run through the engine in the Builder browser). */
    add(input: BuilderAddInput): Promise<BuilderAddResult> {
      // The next step can be submitted while the previous Add & Run still runs: its selection
      // is then the one the previous add was given, not the step that add creates. Insert it
      // after that new step, so steps keep the order they were recorded in.
      const ahead = lastAdd && !lastAdd.settled ? lastAdd : null;
      const mine: PendingAdd = {
        selectedId: input.selectedId ?? null,
        stepId: null,
        settled: false,
      };
      lastAdd = mine;
      const selectedId =
        ahead && (input.selectedId ?? null) === ahead.selectedId
          ? () => ahead.stepId ?? input.selectedId
          : () => input.selectedId;
      return serial(async (): Promise<BuilderAddResult> => {
        const a = need();
        const r = await docs.edit(a.root, a.relPath, `Add ${describeType('ui.action')}`, (test) => {
          const step = UiActionStepSchema.parse({
            ...(input.step as object),
            id: newStepId(test),
          });
          return {
            ...insertStep(test, step, {
              selectedId: selectedId(),
              pageContext: input.pageContext,
              connection: a.connection,
              wrap: input.wrap,
            }),
            step,
          };
        });
        const step = r.step;
        a.cursor = r.stepId;
        mine.stepId = r.stepId;
        if (!input.run) {
          a.lastFailedSave = null;
          refreshMarkers(a, r.pageStep);
          return { test: r.test, stepId: r.stepId, status: 'Saved', passed: null };
        }
        const done = await a.session.doStep(r.pageStep, step);
        const passed = done.result.status === 'passed';
        emitTiming(done.result);
        a.lastFailedSave =
          !passed && isSaveDraft({ target: step.target, pageContext: r.pageStep.page })
            ? r.stepId
            : null;
        refreshMarkers(a, r.pageStep, { stepId: r.stepId, ok: passed });
        const out = done.result.output;
        a.lastOutput = { stepId: r.stepId, value: out ?? null };
        if (
          passed &&
          typeof out === 'string' &&
          RECORD_ID.test(out) &&
          isSaveDraft({ target: step.target, pageContext: r.pageStep.page })
        )
          offerSave(r.stepId, r.pageStep.page.object ?? '', out);
        return { test: r.test, stepId: r.stepId, status: done.status, passed };
      }).finally(() => {
        mine.settled = true;
      });
    },

    /**
     * Add required fields: one undoable edit that adds a `set` step (empty value) for every
     * required field of the page's layout that has no step in the test yet.
     */
    addRequired(
      pageContext: PageContext,
      selectedId: string | null,
    ): Promise<{ test: TestCase; stepId: string | null; added: string[] }> {
      return serial(async () => {
        const a = need();
        if (pageContext.kind !== 'sfRecord' || !pageContext.object)
          throw new Error('Add required fields works on a record form (new / edit)');
        const object = pageContext.object;
        const md = await deps.metadata(a.root, a.connection);
        const mode =
          pageContext.mode === 'edit' ? 'Edit' : pageContext.mode === 'view' ? 'View' : 'Create';
        const rt =
          pageContext.recordType && /^012/.test(pageContext.recordType)
            ? pageContext.recordType
            : null;
        const [layout, obj] = await Promise.all([
          md.layout(object, mode, rt),
          md.getObject(object),
        ]);
        const before = await docs.read(a.root, a.relPath);
        const existing: string[] = [];
        const visit = (steps: Step[]) => {
          for (const s of steps) {
            if (s.type === 'ui.action' && s.target.kind === 'sfField' && s.target.object === object)
              existing.push(s.target.field);
            if ('steps' in s) visit(s.steps);
          }
        };
        visit(before.steps);
        const fields = requiredFields(layout, obj.fields, existing);
        if (!fields.length) return { test: before, stepId: null, added: [] };
        const r = await docs.edit(
          a.root,
          a.relPath,
          `Add required fields (${fields.length})`,
          (test) => {
            let t = test;
            let at = selectedId ?? a.cursor;
            for (const f of fields) {
              const step = UiActionStepSchema.parse(
                fieldDropStep(
                  { object, field: f.apiName, valueType: valueTypeOfField(f) },
                  newStepId(t),
                ),
              );
              const ins = insertStep(t, step, {
                selectedId: at,
                pageContext,
                connection: a.connection,
              });
              t = ins.test;
              at = ins.stepId;
            }
            return { test: t, stepId: at };
          },
        );
        a.cursor = r.stepId;
        return { test: r.test, stepId: r.stepId, added: fields.map((f) => f.apiName) };
      });
    },

    /** Test locator for page-object candidates (New page-object element). */
    testPoLocators: (locators: PoLocator[], frame: FrameScope | null = null) => {
      const s = need().session;
      if (!s.testPoLocators)
        throw new Error('This Saral Recorder session cannot test page-object locators');
      return s.testPoLocators(locators, frame);
    },

    /**
     * Re-run Step: replaces a `ui.action` step in place (one undo entry, id and position kept),
     * then, for Save & Run, executes it in the open browser inside its UI Page Context.
     */
    rerun(input: BuilderRerunInput): Promise<BuilderAddResult> {
      return serial(async (): Promise<BuilderAddResult> => {
        const a = need();
        const r = await docs.edit(a.root, a.relPath, `Re-run Step`, (test) => {
          const at = findStep(test.steps, input.stepId);
          if (!at) throw new Error(`Step ${input.stepId} is not in ${a.relPath}`);
          if (at.step.type !== 'ui.action')
            throw new Error(`Re-run Step edits UI Action steps, not ${describeType(at.step.type)}`);
          const step = UiActionStepSchema.parse({ ...(input.step as object), id: input.stepId });
          const next = applyOp(test, { kind: 'replace', id: input.stepId, step }).test;
          const pageStep = findStep(next.steps, input.stepId)?.pageStep ?? null;
          if (input.run && !pageStep)
            throw new Error('Save & Run needs the step to be inside a UI Page Context');
          return { test: next, step, pageStep };
        });
        a.cursor = input.stepId;
        if (!input.run || !r.pageStep) {
          refreshMarkers(a, r.pageStep);
          return { test: r.test, stepId: input.stepId, status: 'Saved', passed: null };
        }
        const done = await a.session.doStep(r.pageStep, r.step);
        a.lastOutput = { stepId: input.stepId, value: done.result.output ?? null };
        refreshMarkers(a, r.pageStep, {
          stepId: input.stepId,
          ok: done.result.status === 'passed',
        });
        return {
          test: r.test,
          stepId: input.stepId,
          status: done.status,
          passed: done.result.status === 'passed',
        };
      });
    },

    testLocator: (target: Target, page: PageContext, frame: FrameScope | null = null) =>
      need().session.testLocator(target, page, frame),
    refreshLocators: (target: Target, page: PageContext, frame: FrameScope | null = null) =>
      need().session.refreshLocators(target, page, frame),
  };
}
