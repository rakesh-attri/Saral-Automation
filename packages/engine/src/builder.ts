import { mkdir } from 'node:fs/promises';
import { connect, redact, type MetadataService, type SecretStore } from '@saral/metadata';
import { listCandidates, resolve, type LocatorCandidate, type StrategyName } from '@saral/locators';
import type { Connection, PageContext, Step, Target, UiOnScreenStep } from '@saral/model';
import {
  attachRecorder,
  interpret,
  type AttachedRecorder,
  type DraftStep,
  type RawCapture,
} from '@saral/recorder';
import { launchLoggedIn, type LoggedInBrowser } from './browser';
import { RunContext } from './context';
import type { ExprFunction } from './expr';
import type { ExecutorRegistry } from './registry';
import type { StepResult } from './result';
import { runStep, runSteps } from './runner';

export interface BuilderSessionOptions {
  connection: Connection;
  secrets: SecretStore;
  projectRoot: string;
  registry: ExecutorRegistry;
  /** Persistent Chromium profile (keeps the session between launches). */
  userDataDir: string;
  /** Open metadata cache for the connection (shared with Studio's Org Browser). */
  metadata: MetadataService;
  headless?: boolean;
  startPath?: string;
  outDir: string;
  functions?: Record<string, ExprFunction>;
  onDraft: (draft: DraftStep, capture: RawCapture) => void;
  onError?: (message: string) => void;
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
 * run context so "Add & Do" executes steps through the engine in the same browser and variables
 * persist between steps.
 */
export class BuilderSession {
  readonly browser: LoggedInBrowser;
  readonly ctx: RunContext;
  private readonly recorder: AttachedRecorder;
  private readonly opts: BuilderSessionOptions;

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
    const { session } = await connect(opts.connection, opts.secrets, {
      projectRoot: opts.projectRoot,
    });
    await mkdir(opts.userDataDir, { recursive: true });
    const browser = await launchLoggedIn(session, {
      userDataDir: opts.userDataDir,
      headless: opts.headless ?? false,
      ...(opts.startPath ? { startPath: opts.startPath } : {}),
    });
    const name = opts.connection.name;
    const ctx = new RunContext({
      test: { id: 't_builder', name: 'Builder', tags: [], steps: [] },
      registry: opts.registry,
      secrets: opts.secrets,
      projectRoot: opts.projectRoot,
      settings: {
        autoRetries: 0,
        retryDelayMs: 1000,
        headless: opts.headless ?? false,
        outDir: opts.outDir,
        actionTimeoutMs: 30_000,
      },
      resolveConnection: async () => opts.connection,
      browser: { connection: name, browser },
      openMetadata: async () => opts.metadata,
      runSteps,
      ...(opts.functions ? { functions: opts.functions } : {}),
    });
    const token = session.accessToken;
    const recorder = await attachRecorder(
      browser.context,
      async (capture, frame) => {
        try {
          const page = frame.page();
          const draft = await interpret(capture, { metadata: opts.metadata, page });
          opts.onDraft(draft, capture);
        } catch (e) {
          opts.onError?.(redact((e as Error).message, [token]));
        }
      },
      (e) => opts.onError?.(e.message),
    );
    return new BuilderSession(opts, browser, recorder, ctx);
  }

  get page() {
    // The most recently opened page is the one the user works in.
    const pages = this.browser.context.pages();
    return pages[pages.length - 1] ?? this.browser.page;
  }

  /**
   * Add & Do: runs `step` inside (a copy of) its On-Screen container, so the page check and page
   * context are the same as on replay.
   */
  async doStep(onScreen: UiOnScreenStep, step: Step): Promise<DoResult> {
    const wrapper: UiOnScreenStep = { ...onScreen, steps: [step] };
    const outer = await runStep(wrapper, this.ctx);
    const result = outer.children?.[0] ?? outer;
    const resolved = [...result.logs].reverse().find((l) => l.includes(' → '));
    const status =
      result.status === 'passed'
        ? `Done${resolved ? ` · ${resolved}` : ''} (${result.durationMs} ms)`
        : `Failed: ${result.error?.message ?? 'unknown error'}`;
    return { result, status };
  }

  /** Re-evaluates the strategy chain for the target on the current page. */
  async refreshLocators(target: Target, pageContext: PageContext): Promise<LocatorCandidate[]> {
    return listCandidates(target, pageContext, this.page, { metadata: this.opts.metadata });
  }

  /** Resolves the target, highlights the match and reports which strategy won. */
  async testLocator(target: Target, pageContext: PageContext): Promise<LocatorTest> {
    try {
      const r = await resolve(target, pageContext, this.page, {
        metadata: this.opts.metadata,
        timeoutMs: 3000,
      });
      await r.locator.highlight().catch(() => undefined);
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
    await this.ctx.close();
    await this.browser.context.close().catch(() => undefined);
  }
}
