import { join } from 'node:path';
import { BuilderSession, isSaveDraft, type BuilderSessionOptions } from '@saral/engine';
import type { LocatorCandidate } from '@saral/locators';
import type { Page } from 'playwright';
import type { MetadataService, SecretStore } from '@saral/metadata';
import {
  NavigateTargetSchema,
  PageContextSchema,
  UiActionStepSchema,
  UiNavigateStepSchema,
  UiOnScreenStepSchema,
  ensureConnect,
  insertStep,
  insertTopLevel,
  newStepId,
  setStepOption,
  type PageContext,
  type Step,
  type Target,
  type TestCase,
  type UiOnScreenStep,
} from '@saral/model';
import type { DraftStep } from '@saral/recorder';
import { editsFromDraft, stepFromEdits } from '@saral/steps/builder';
import { loadFile, loadProject, saveFile } from '@saral/model/node';
import { builtinRegistry } from '@saral/steps';
import type {
  AcceptNavInput,
  BuilderAddInput,
  BuilderAddResult,
  BuilderEvent,
  BuilderStateDto,
  LocatorTestDto,
} from '../shared/ipc';
import { testRelPath } from './tests';

/** What the host needs from a Builder session (the engine's `BuilderSession`, or a fake in tests). */
export interface BuilderLike {
  page: Page;
  doStep(
    onScreen: UiOnScreenStep,
    step: Step,
  ): Promise<{ status: string; result: { status: string; output?: unknown } }>;
  testLocator(target: Target, page: PageContext): Promise<LocatorTestDto>;
  refreshLocators(target: Target, page: PageContext): Promise<LocatorCandidate[]>;
  setRecordClicks(on: boolean): Promise<void>;
  setVar(name: string, value: unknown): void;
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
}

interface Active {
  session: BuilderLike;
  root: string;
  connection: string;
  relPath: string;
  recordClicks: boolean;
  /** Insertion point for recorded clicks: last inserted or selected step. */
  cursor: string | null;
}

const VAR_NAME = /^[A-Za-z_]\w*$/;
const RECORD_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** Hosts at most one Builder session (one Chromium window) for the open project. */
export function createBuilderHost(deps: BuilderDeps) {
  const start = deps.start ?? ((o: BuilderSessionOptions) => BuilderSession.start(o));
  let active: Active | null = null;
  // Add requests run one at a time: each reads, edits and saves the test file.
  let queue: Promise<unknown> = Promise.resolve();

  const state = (a: Active): BuilderStateDto => ({
    root: a.root,
    connection: a.connection,
    relPath: a.relPath,
    url: a.session.page.url(),
    recordClicks: a.recordClicks,
  });
  const need = (): Active => {
    if (!active) throw new Error('The Builder is not running');
    return active;
  };

  /** Runs file edits one at a time: each reads, edits and saves the test file. */
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  };
  const edit = <R extends { test: TestCase }>(fn: (a: Active, test: TestCase) => R | Promise<R>) =>
    serial(async (): Promise<R> => {
      const a = need();
      const before = await loadFile(a.root, a.relPath, 'test');
      const r = await fn(a, before);
      if (r.test !== before) await saveFile(a.root, a.relPath, 'test', r.test);
      return r;
    });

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
      const r = await edit((a, test) => {
        const step = UiActionStepSchema.parse({ ...stepFromEdits(e), id: newStepId(test) });
        const ins = insertStep(test, step, {
          selectedId: a.cursor,
          pageContext: e.pageContext,
          connection: a.connection,
        });
        a.cursor = ins.stepId;
        return { test: ins.test, stepId: ins.stepId, relPath: a.relPath };
      });
      const t = e.target;
      deps.emit({
        kind: 'recorded',
        relPath: r.relPath,
        stepId: r.stepId,
        status:
          `Recorded click ${t.kind === 'sfButton' || t.kind === 'sfAction' ? `"${t.name}"` : ''}`.trim(),
      });
      const rec = saved ? await saved : null;
      if (rec && active) offerSave(r.stepId, rec.object, rec.recordId);
    } catch (err) {
      deps.emit({ kind: 'status', message: (err as Error).message, error: true });
    }
  };

  return {
    async launch(root: string, conn: string, relPath: string): Promise<BuilderStateDto> {
      const rel = testRelPath(relPath);
      if (active) {
        if (active.root === root && active.connection === conn) {
          active.relPath = rel;
          await this.ensureConnect();
          return state(active);
        }
        await this.close();
      }
      const project = await loadProject(root);
      const connection = Object.values(project.connections).find((c) => c.name === conn);
      if (!connection) throw new Error(`Connection "${conn}" not found`);
      const metadata = await deps.metadata(root, conn);
      const session = await start({
        connection,
        secrets: deps.secrets,
        projectRoot: root,
        registry: builtinRegistry(),
        userDataDir: join(deps.profileRoot, conn),
        metadata,
        outDir: join(root, 'results', 'builder'),
        ...(deps.headless ? { headless: true } : {}),
        onDraft: (draft) => deps.emit({ kind: 'draft', draft }),
        onNavigation: (proposal) => deps.emit({ kind: 'navigation', proposal }),
        onRecordedClick: (draft, saved) => void recordClick(draft, saved),
        onError: (message) => deps.emit({ kind: 'status', message, error: true }),
      });
      const a: Active = {
        session,
        root,
        connection: conn,
        relPath: rel,
        recordClicks: false,
        cursor: null,
      };
      active = a;
      session.browser.context.on('close', () => {
        if (active === a) {
          active = null;
          deps.emit({ kind: 'closed' });
        }
      });
      await this.ensureConnect();
      return state(a);
    },

    /** Every Builder test starts by connecting: inserts `ui.connect` when missing. */
    async ensureConnect(): Promise<void> {
      const r = await edit((a, test) => {
        const c = ensureConnect(test, a.connection);
        if (c.added && !a.cursor) a.cursor = c.stepId;
        return { test: c.test, added: c.added, relPath: a.relPath };
      });
      if (r.added) deps.emit({ kind: 'testChanged', relPath: r.relPath });
    },

    setCursor(stepId: string | null): void {
      if (active) active.cursor = stepId;
    },

    async setRecordClicks(on: boolean): Promise<BuilderStateDto> {
      const a = need();
      await a.session.setRecordClicks(on);
      a.recordClicks = on;
      return state(a);
    },

    /** Accepted proposal → `ui.navigate` or an empty `ui.onScreen` at the page level (not run). */
    acceptNav(
      input: AcceptNavInput,
      selectedId: string | null,
    ): Promise<{ test: TestCase; stepId: string }> {
      return edit((a, test) => {
        const page = PageContextSchema.parse(input.page);
        const id = newStepId(test);
        let step: Step;
        if (input.kind === 'navigate') {
          const to = NavigateTargetSchema.parse(input.to);
          // Salesforce pages are recorded semantically; raw URLs only by hand.
          if (to.kind === 'url') throw new Error('Navigation proposals never use raw URLs');
          step = UiNavigateStepSchema.parse({
            id,
            type: 'ui.navigate',
            connection: a.connection,
            to,
          });
        } else {
          step = UiOnScreenStepSchema.parse({
            id,
            type: 'ui.onScreen',
            connection: a.connection,
            page,
            steps: [],
          });
        }
        const r = insertTopLevel(test, step, selectedId ?? a.cursor);
        a.cursor = r.stepId;
        return r;
      });
    },

    /** Store record id: `options.saveTo` on the Save step + the variable in the session. */
    async storeRecordId(
      stepId: string,
      name: string,
      recordId: string,
    ): Promise<{ test: TestCase }> {
      if (!VAR_NAME.test(name)) throw new Error('Variable names are letters, digits and _');
      if (!RECORD_ID.test(recordId)) throw new Error(`"${recordId}" is not a Salesforce record id`);
      return edit((a, test) => {
        const next = setStepOption(test, stepId, { saveTo: name });
        a.session.setVar(name, recordId);
        return { test: next };
      });
    },

    /** The Builder's current page (tests and e2e). */
    page: (): Page | null => active?.session.page ?? null,

    state: (): BuilderStateDto | null => (active ? state(active) : null),

    setTest(relPath: string): BuilderStateDto {
      const a = need();
      a.relPath = testRelPath(relPath);
      return state(a);
    },

    async close(): Promise<void> {
      const a = active;
      active = null;
      if (a) await a.session.close().catch(() => undefined);
    },

    /** Add (save) or Add & Do (save, then run through the engine in the Builder browser). */
    add(input: BuilderAddInput): Promise<BuilderAddResult> {
      return serial(async (): Promise<BuilderAddResult> => {
        const a = need();
        const test = await loadFile(a.root, a.relPath, 'test');
        const step = UiActionStepSchema.parse({
          ...(input.step as object),
          id: newStepId(test),
        });
        const r = insertStep(test, step, {
          selectedId: input.selectedId,
          pageContext: input.pageContext,
          connection: a.connection,
          wrap: input.wrap,
        });
        await saveFile(a.root, a.relPath, 'test', r.test);
        a.cursor = r.stepId;
        if (!input.run) return { test: r.test, stepId: r.stepId, status: 'Added', passed: null };
        const done = await a.session.doStep(r.onScreen, step);
        const passed = done.result.status === 'passed';
        const out = done.result.output;
        if (
          passed &&
          typeof out === 'string' &&
          RECORD_ID.test(out) &&
          isSaveDraft({ target: step.target, pageContext: r.onScreen.page })
        )
          offerSave(r.stepId, r.onScreen.page.object ?? '', out);
        return { test: r.test, stepId: r.stepId, status: done.status, passed };
      });
    },

    testLocator: (target: Target, page: PageContext) => need().session.testLocator(target, page),
    refreshLocators: (target: Target, page: PageContext) =>
      need().session.refreshLocators(target, page),
  };
}
