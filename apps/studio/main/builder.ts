import { join } from 'node:path';
import { BuilderSession, type BuilderSessionOptions } from '@saral/engine';
import type { LocatorCandidate } from '@saral/locators';
import type { Page } from 'playwright';
import type { MetadataService, SecretStore } from '@saral/metadata';
import {
  UiActionStepSchema,
  insertStep,
  newStepId,
  type PageContext,
  type Step,
  type Target,
  type UiOnScreenStep,
} from '@saral/model';
import { loadFile, loadProject, saveFile } from '@saral/model/node';
import { builtinRegistry } from '@saral/steps';
import type {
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
  ): Promise<{ status: string; result: { status: string } }>;
  testLocator(target: Target, page: PageContext): Promise<LocatorTestDto>;
  refreshLocators(target: Target, page: PageContext): Promise<LocatorCandidate[]>;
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
}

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
  });
  const need = (): Active => {
    if (!active) throw new Error('The Builder is not running');
    return active;
  };

  return {
    async launch(root: string, conn: string, relPath: string): Promise<BuilderStateDto> {
      const rel = testRelPath(relPath);
      if (active) {
        if (active.root === root && active.connection === conn) {
          active.relPath = rel;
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
        onError: (message) => deps.emit({ kind: 'status', message, error: true }),
      });
      const a: Active = { session, root, connection: conn, relPath: rel };
      active = a;
      session.browser.context.on('close', () => {
        if (active === a) {
          active = null;
          deps.emit({ kind: 'closed' });
        }
      });
      return state(a);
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
      const run = async (): Promise<BuilderAddResult> => {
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
        if (!input.run) return { test: r.test, stepId: r.stepId, status: 'Added', passed: null };
        const done = await a.session.doStep(r.onScreen, step);
        return {
          test: r.test,
          stepId: r.stepId,
          status: done.status,
          passed: done.result.status === 'passed',
        };
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },

    testLocator: (target: Target, page: PageContext) => need().session.testLocator(target, page),
    refreshLocators: (target: Target, page: PageContext) =>
      need().session.refreshLocators(target, page),
  };
}
