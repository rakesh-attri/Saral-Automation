import type {
  ActionMeta,
  BrowserPermissions,
  Evidence,
  PageObject,
  PoElement,
  ProxyProfile,
  TestPlan,
  PoLocator,
  ComponentKind,
  ComponentMeta,
  Connection,
  ConnectionOverride,
  Environment,
  FileKind,
  FrameScope,
  LayoutMeta,
  LayoutMode,
  ModelIssue,
  NavigateTarget,
  ObjectMeta,
  ObjectSummary,
  PageContext,
  PicklistMeta,
  ReloadMode,
  Target,
  ProjectProblem,
  TestCase,
  Usage,
  UsageQuery,
  StartPage,
} from '@saral/model';
import type { LocatorCandidate } from '@saral/locators';
import type { PauseInfo, StepResult, TestResult } from '@saral/engine';
import type { CompareRow, ReportFormat, RunSummary } from '@saral/reporter';
import type { DraftStep, NavProposal } from '@saral/recorder';

/**
 * Single source of truth for the Studio IPC surface.
 * Main registers handlers for every channel; preload exposes one typed method per channel.
 */
export interface IpcContract {
  'app:getInfo': { args: []; result: AppInfo };
  'app:ping': { args: [message: string]; result: string };
  /** Docked Recorder *Open in Studio*: brings the Studio window forward. */
  'app:focusStudio': { args: []; result: null };
  'project:recent': { args: []; result: string[] };
  'project:pickAndOpen': { args: []; result: ProjectSnapshot | null };
  'project:open': { args: [root: string]; result: ProjectSnapshot };
  'project:pickAndCreate': { args: [name: string]; result: ProjectSnapshot | null };
  /** Validate Project: schema and reference problems in every project file. */
  'project:validate': { args: [root: string]; result: ProjectProblem[] };
  /**
   * Find Usages: steps (and test settings, connection / environment files) that reference a
   * field, connection, step type, variable, Reusable test or data file.
   */
  'project:findUsages': { args: [root: string, query: UsageQuery]; result: Usage[] };
  /** Data file viewer: sheets, columns and the first rows of a file under `data/`. */
  'data:preview': {
    args: [root: string, relPath: string, sheet: string | null];
    result: DataPreviewDto;
  };
  'project:readTest': { args: [root: string, relPath: string]; result: ReadTestResult };
  'connection:list': { args: [root: string]; result: ConnectionDto[] };
  'connection:save': { args: [root: string, input: SaveConnectionInput]; result: ConnectionDto };
  'connection:delete': { args: [root: string, name: string]; result: null };
  /** Password variables: store / remove a value in the OS keychain (ref `variables`). */
  'secret:setPassword': { args: [key: string, value: string]; result: null };
  'secret:deletePassword': { args: [key: string]; result: null };
  /** Which of these Password variable keys have a keychain value. */
  'secret:passwordStatus': { args: [keys: string[]]; result: Record<string, boolean> };
  'connection:test': { args: [root: string, name: string]; result: OrgInfoDto };
  'connection:authorizeWeb': { args: [root: string, name: string]; result: null };
  'connection:openBrowser': { args: [root: string, name: string]; result: OpenBrowserResult };
  /** Setup guide (M12a-4): is the Salesforce CLI installed (its version, or null)? */
  'connection:cliStatus': { args: []; result: { version: string | null } };
  /** Setup guide: the Salesforce CLI's aliases. */
  'connection:cliAliases': { args: []; result: CliAliasDto[] };
  /** Browser login: `sf org login web`, then a CLI alias connection is saved. */
  'connection:cliLoginWeb': { args: [root: string, input: CliLoginInput]; result: ConnectionDto };
  /** Cancels a Browser login that is waiting for the user. */
  'connection:cliLoginCancel': { args: []; result: null };
  /** Setup guide: whether to show it at start, and its saved state. */
  'onboarding:get': { args: []; result: OnboardingDto };
  'onboarding:set': { args: [status: 'done' | 'skipped']; result: null };
  /** Report a problem: opens a new GitHub issue with this title and body (repo fixed in main). */
  'help:openIssue': { args: [title: string, body: string]; result: null };
  'environment:list': { args: [root: string]; result: EnvironmentDto[] };
  /** Sets (or clears, with `null`) one connection's override in one environment file. */
  'environment:saveOverride': {
    args: [root: string, envPath: string, connection: string, override: unknown];
    result: EnvironmentDto;
  };
  /** Metadata channels take (root, connection name, …); the metadata cache opens on first use. */
  'metadata:status': { args: [root: string, conn: string]; result: MetadataStatusDto };
  'metadata:objects': { args: [root: string, conn: string]; result: ObjectSummary[] };
  'metadata:object': { args: [root: string, conn: string, object: string]; result: ObjectMeta };
  'metadata:picklists': {
    args: [root: string, conn: string, object: string, recordTypeId: string | null];
    result: PicklistMeta[];
  };
  'metadata:layout': {
    args: [
      root: string,
      conn: string,
      object: string,
      mode: LayoutMode,
      recordTypeId: string | null,
    ];
    result: LayoutMeta;
  };
  'metadata:actions': { args: [root: string, conn: string, object: string]; result: ActionMeta[] };
  'metadata:components': {
    args: [root: string, conn: string, kind: ComponentKind];
    result: ComponentMeta[];
  };
  'metadata:search': { args: [root: string, conn: string, q: string]; result: SearchHitDto[] };
  /** Reads these objects into the Metadata Cache now (progress on `metadata:progress`). */
  'metadata:warmUp': {
    args: [root: string, conn: string, objects: string[]];
    result: WarmUpProgressDto;
  };
  'metadata:reload': {
    args: [root: string, conn: string, mode: ReloadMode];
    result: ReloadResultDto;
  };
  'test:create': { args: [root: string, input: NewTestInput]; result: string };
  /** New Test dialog: folders under `tests/`, and *New folder*. */
  'test:folders': { args: [root: string]; result: string[] };
  'test:createFolder': { args: [root: string, folder: string]; result: string };
  'test:save': { args: [root: string, relPath: string, test: unknown]; result: TestCase };
  /** Update locator (M12a-5): the Fallback locator that healed a step becomes its primary. */
  'test:updateLocator': {
    args: [root: string, relPath: string, stepId: string, index: number];
    result: { updated: 'test' | 'pageObject'; path: string };
  };
  /** Open test documents (main holds them with their operation log; files change only on save). */
  'doc:open': { args: [root: string, relPath: string]; result: OpenDocResult };
  /** Applies a tree operation (`TreeOp`, validated in main). */
  'doc:apply': { args: [root: string, relPath: string, op: unknown]; result: DocStateDto };
  'doc:undo': { args: [root: string, relPath: string]; result: DocStateDto };
  'doc:redo': { args: [root: string, relPath: string]; result: DocStateDto };
  'doc:save': { args: [root: string, relPath: string]; result: DocStateDto };
  /** Drops unsaved changes of one test, or of every test in the project. */
  'doc:discard': { args: [root: string, relPath: string | null]; result: null };
  'doc:dirty': { args: [root: string]; result: string[] };
  'doc:restoreDraft': { args: [root: string, relPath: string]; result: DocStateDto };
  'doc:discardDraft': { args: [root: string, relPath: string]; result: null };
  'doc:drafts': { args: [root: string]; result: DraftSummaryDto[] };
  'builder:launch': {
    args: [root: string, conn: string, relPath: string, opts?: BuilderLaunchOptions];
    result: BuilderStateDto;
  };
  /** Auto page steps: page changes add UI Navigate / Page Context steps without a proposal. */
  'builder:setAutoNav': { args: [on: boolean]; result: BuilderStateDto };
  'builder:checkRunFrom': { args: [stepId: string]; result: RunFromCheckDto };
  /** Docked Recorder: opens the Recorder window on the right and moves the browser left. */
  'recorder:dock': { args: []; result: BuilderStateDto };
  /** Closes the Docked Recorder window; the panel returns to Studio. */
  'recorder:undock': { args: []; result: BuilderStateDto | null };
  'builder:state': { args: []; result: BuilderStateDto | null };
  'builder:setTest': { args: [relPath: string]; result: BuilderStateDto };
  'builder:close': { args: []; result: null };
  'builder:add': { args: [input: BuilderAddInput]; result: BuilderAddResult };
  /** Re-run Step: replaces an existing `ui.action` in place (one undo entry), then runs it. */
  'builder:rerun': { args: [input: BuilderRerunInput]; result: BuilderAddResult };
  /** Page objects (M10): list, read (form + source), save, add a Saral Recorder element, rename / move. */
  'po:list': { args: [root: string]; result: { path: string; name: string }[] };
  'po:read': { args: [root: string, relPath: string]; result: PageObjectDto };
  'po:save': {
    args: [root: string, relPath: string, value: PageObject | string];
    result: PageObjectDto;
  };
  'po:addElement': {
    args: [root: string, relPath: string, element: PoElement, name: string | null];
    result: PageObjectDto;
  };
  'po:rename': {
    args: [
      root: string,
      input: { from: string; to?: string; element?: { from: string; to: string } },
    ];
    result: { path: string; tests: string[] };
  };
  /** New page-object element: visible matches per candidate locator on the live page. */
  'builder:testPoLocators': {
    args: [locators: PoLocator[], frame: FrameScope | null];
    result: { counts: number[]; errors: (string | null)[] };
  };
  /** Add required fields of the page's layout as `set` steps. */
  'builder:addRequired': {
    args: [page: PageContext, selectedId: string | null];
    result: { test: TestCase; stepId: string | null; added: string[] };
  };
  'builder:testLocator': {
    args: [target: Target, page: PageContext, frame: FrameScope | null];
    result: LocatorTestDto;
  };
  'builder:refreshLocators': {
    args: [target: Target, page: PageContext, frame: FrameScope | null];
    result: LocatorCandidate[];
  };
  /** Accepted navigation proposal → `ui.navigate` or an empty `ui.pageContext` (not executed). */
  'builder:acceptNav': {
    args: [proposal: AcceptNavInput, selectedId: string | null];
    result: { test: TestCase; stepId: string };
  };
  /** Sets `options.saveTo` on a Save step and the variable in the Builder session. */
  'builder:storeRecordId': {
    args: [stepId: string, name: string, recordId: string];
    result: { test: TestCase };
  };
  'builder:setRecordClicks': { args: [on: boolean]; result: BuilderStateDto };
  /** Pause (true) / resume recording: hover highlight and right-click menu off / on (M12a-2). */
  'builder:setPaused': { args: [on: boolean]; result: BuilderStateDto };
  /** Stop the step Save & Run is running (M12a-5); false when none runs. */
  'builder:stopStep': { args: []; result: boolean };
  /** *Use current value*: what the element shows in the Recorder's browser now (M12a-2). */
  'builder:readValue': {
    args: [target: Target, page: PageContext, frame: FrameScope | null];
    result: string;
  };
  /** Where recorded clicks go: the step selected in the tree. */
  'builder:setCursor': { args: [stepId: string | null]; result: null };
  /** Variables panel: the session's variables and the last step's output (secrets masked). */
  'builder:variables': { args: []; result: BuilderVariablesDto };
  /** Run view: starts a run of tests (Run, Run folder, Run selected, Debug). */
  'run:start': { args: [root: string, input: RunStartInput]; result: RunInfoDto };
  'run:stop': { args: [runId: string]; result: null };
  /** Debugger commands; false when the run was not paused (continue / step / run to). */
  'run:debug': { args: [runId: string, cmd: RunDebugCommand]; result: boolean };
  /** Variables of the paused run (secrets masked); null when not paused. */
  'run:variables': { args: [runId: string]; result: RunVariableDto[] | null };
  'run:setVariable': {
    args: [runId: string, name: string, value: string];
    result: RunVariableDto[] | null;
  };
  /** Edit and continue: apply the open tests' edits to steps that have not run yet. */
  'run:applyEdits': { args: [runId: string]; result: ApplyEditsDto };
  'run:rerunFailed': { args: [runId: string]; result: RunInfoDto };
  /** Step back: re-run the paused test from its start to the step before. */
  'run:stepBack': { args: [runId: string]; result: RunInfoDto };
  /** Project-relative test files in a folder (Run folder). */
  'run:testsIn': { args: [root: string, folder: string]; result: string[] };
  'run:screenshot': { args: [root: string, path: string]; result: string };
  /** A run's video as a `saral-media:` URL the renderer can play (files under results/ only). */
  'run:video': { args: [root: string, path: string]; result: string };
  /** Opens a run's folder (or a file's folder) under results/ in the OS file manager. */
  'reports:openFolder': { args: [root: string, dir: string]; result: string };
  /** Run history: runs under results/runs, newest first. */
  'reports:list': { args: [root: string]; result: RunSummaryDto[] };
  'reports:compare': { args: [root: string, before: string, after: string]; result: CompareRow[] };
  'reports:consolidate': { args: [root: string, dirs: string[]]; result: RunSummaryDto };
  /** Opens a report of a run with the OS; returns its path. */
  'reports:open': { args: [root: string, dir: string, format: ReportFormat]; result: string };
  /** Plan editor (M11): read, save (validated with TestPlanSchema), New test plan, Run plan. */
  'plan:read': { args: [root: string, relPath: string]; result: PlanDto };
  'plan:save': { args: [root: string, relPath: string, plan: unknown]; result: PlanDto };
  'plan:create': { args: [root: string, name: string]; result: string };
  'plan:run': { args: [root: string, input: PlanRunInput]; result: RunInfoDto };
  /** Git panel (M11): git in main with the user's credential helper; no credentials here. */
  'git:status': { args: [root: string]; result: GitStatusDto };
  /** Clones into `<parent>/<folder>` (parent picked with a folder dialog) and opens the project. */
  'git:clone': { args: [url: string, folder: string]; result: ProjectSnapshot | null };
  'git:stage': { args: [root: string, paths: string[]]; result: GitStatusDto };
  'git:unstage': { args: [root: string, paths: string[]]; result: GitStatusDto };
  'git:commit': { args: [root: string, message: string]; result: GitStatusDto };
  'git:push': { args: [root: string]; result: GitStatusDto };
  'git:pull': { args: [root: string]; result: GitStatusDto };
  'git:branches': { args: [root: string]; result: GitBranchesDto };
  'git:checkout': { args: [root: string, branch: string]; result: GitStatusDto };
  'git:createBranch': { args: [root: string, branch: string]; result: GitStatusDto };
  /** Proxy profiles (M11): `proxies/*.yaml`, the project's `proxy`, Test proxy. */
  'proxy:list': { args: [root: string]; result: ProxyListDto };
  'proxy:save': { args: [root: string, input: SaveProxyInput]; result: ProxyListDto };
  'proxy:delete': { args: [root: string, name: string]; result: ProxyListDto };
  'proxy:select': { args: [root: string, name: string | null]; result: ProxyListDto };
  'proxy:test': { args: [root: string, name: string]; result: ProxyTestDto };
  /** Browser permissions (`saral.project.yaml` `browser.permissions`, defaults filled in). */
  'project:browserPermissions': { args: [root: string]; result: BrowserPermissions };
  'project:setBrowserPermissions': {
    args: [root: string, permissions: BrowserPermissions];
    result: BrowserPermissions;
  };
  /** Project Evidence (`saral.project.yaml` `evidence`; unset fields use the defaults). */
  'project:evidence': { args: [root: string]; result: Evidence };
  'project:setEvidence': { args: [root: string, evidence: Evidence]; result: Evidence };
  /** Finish: save the Recorder's test, stop recording, close its browser and window (M12a-6). */
  'builder:finish': { args: []; result: string | null };
  /** Before closing the Recorder: unsaved changes → Save / Discard / Cancel; false on Cancel. */
  'builder:confirmClose': { args: []; result: boolean };
  /** Saral Recorder on a web page: a Web session (no connection file) on `url`. */
  'builder:launchWeb': {
    args: [root: string, url: string, relPath: string];
    result: BuilderStateDto;
  };
}

/** A test plan as the Plan editor shows it: parsed (null on errors) and its YAML source. */
export interface PlanDto {
  path: string;
  plan: TestPlan | null;
  source: string;
  error: string | null;
}

export interface PlanRunInput {
  /** `plans/<name>.plan.yaml`. */
  plan: string;
  /** Run target picks; null / undefined = the plan's own setting. */
  environment: string | null;
  browser?: BrowserChoice | undefined;
  headless?: boolean | undefined;
  /** Run options Evidence (this run only); wins over test, plan and project Evidence. */
  evidence?: Evidence | undefined;
}

export interface GitFileStatus {
  path: string;
  status: 'M' | 'A' | 'D' | '?' | 'R' | 'U';
  staged: boolean;
}

export interface GitStatusDto {
  repo: boolean;
  branch: string | null;
  tracking: string | null;
  ahead: number;
  behind: number;
  files: GitFileStatus[];
}

export interface GitBranchesDto {
  current: string;
  all: string[];
}

export interface ProxyDto {
  path: string;
  profile: ProxyProfile | null;
  error: string | null;
}

export interface ProxyListDto {
  proxies: ProxyDto[];
  /** The project's proxy (`saral.project.yaml` `proxy`). */
  selected: string | null;
}

export interface SaveProxyInput {
  /** Validated with ProxyProfileSchema in main. */
  profile: unknown;
  /** Write-only `username` / `password` under the profile's secret ref: '' deletes. */
  secrets: { username?: string; password?: string };
  previousName?: string;
}

export interface ProxyTestDto {
  ok: boolean;
  url: string;
  message: string;
}

export type BrowserChoice = 'chromium' | 'chrome' | 'edge' | 'firefox';

export interface RunStartInput {
  /** Project-relative test files. */
  tests: string[];
  title: string;
  environment: string | null;
  /** Default: the project browser. */
  browser?: BrowserChoice | undefined;
  headless?: boolean | undefined;
  debug: boolean;
  breakpoints: string[];
  pauseOnFailure: boolean;
  /** Run options Evidence (this run only); wins over test, plan and project Evidence. */
  evidence?: Evidence | undefined;
  /** Run in the Saral Recorder's open browser (Docked Recorder *Run test*, the default there); false: a fresh browser. */
  inRecorder?: boolean | undefined;
  /** Run from step: start at this step (one test only). */
  fromStepId?: string | undefined;
}

/**
 * Run from here in the Saral Recorder's browser: whether the page is the one the step's UI Page
 * Context expects (object and mode). `expected` / `actual` are labels such as "Lead · new".
 */
export type RunFromCheckDto =
  { ok: true } | { ok: false; expected: string; actual: string; message: string };

export interface RunInfoDto {
  runId: string;
  title: string;
  tests: string[];
  debug: boolean;
  /** Debug inside the Saral Recorder: the connection whose open browser the run uses. */
  inRecorder?: string;
  /** Run test from the Saral Recorder with video on: the run opened a fresh browser (M12a-6). */
  freshForVideo?: boolean;
  /** Row labels (Plan Folder · Test Instance) when they differ from the file. */
  labels?: string[];
  /** Run plan: the plan file. */
  plan?: string;
}

export type RunDebugCommand =
  | { kind: 'continue' }
  | { kind: 'stepOver' }
  | { kind: 'stepInto' }
  | { kind: 'runTo'; stepId: string }
  | { kind: 'pause' }
  | { kind: 'breakpoints'; ids: string[] }
  | { kind: 'pauseOnFailure'; on: boolean };

export interface RunVariableDto {
  name: string;
  scope: string;
  value: unknown;
}

export interface ApplyEditsDto {
  applied: string[];
  refused: { stepId: string; reason: string }[];
}

export type RunSummaryDto = RunSummary;
export type { CompareRow, PauseInfo, ReportFormat, StepResult, TestResult };

/** Pushed from main on `run:event`. */
export type RunEventDto = { runId: string } & (
  | { kind: 'testStart'; index: number; file: string; label?: string }
  | { kind: 'testEnd'; index: number; result: TestResult }
  /** Run plan: a Test Cycle starts over `tests` failed (or not run) tests. */
  | { kind: 'cycle'; cycle: number; tests: number }
  | {
      kind: 'step';
      index: number;
      phase: 'start' | 'end';
      stepId: string;
      callDepth: number;
      result?: StepResult;
    }
  | { kind: 'log'; index: number; message: string }
  | { kind: 'paused'; info: PauseInfo | null }
  | {
      kind: 'end';
      summary: RunSummaryDto;
      reports: Partial<Record<ReportFormat, string>>;
      /** Run plan: number of Test Cycles run (the report is the Consolidated report). */
      cycles?: number;
    }
  | { kind: 'error'; message: string }
);

export const RUN_EVENT = 'run:event';

export interface EnvironmentDto {
  /** Project-relative path, e.g. `environments/uat.yaml`. */
  path: string;
  environment: Environment;
}

export type { ConnectionOverride };

/** What the panel sends back for an accepted proposal (validated in main). */
export interface AcceptNavInput {
  kind: 'navigate' | 'pageContext';
  to?: NavigateTarget | undefined;
  page: PageContext;
}

export interface NewTestInput {
  name: string;
  /** Folder under `tests/`, e.g. `lead`. */
  folder: string;
  /** Adds a UI Connect step for this connection. */
  connection: string | null;
  /** App to open (developer name or id): adds a UI Navigate to it (needs a connection). */
  app?: string | null;
  /** Start page: adds a UI Navigate to it (needs a connection). */
  startPage?: StartPage | null;
}

export interface BuilderStateDto {
  root: string;
  connection: string;
  relPath: string;
  url: string;
  /** "Record clicks" toggle. */
  recordClicks: boolean;
  /** Auto page steps toggle (M13a). */
  autoNav?: boolean;
  /** The Recorder runs in the Docked Recorder window (M13a). */
  docked?: boolean;
  /** Recording paused (M12a-2). */
  paused?: boolean;
}

/** Options of a Saral Recorder launch (New Test dialog, Docked Recorder). */
export interface BuilderLaunchOptions {
  /** Run the test's first UI Navigate steps after login, so the browser opens where the test starts. */
  replay?: boolean;
  /** Open in the Docked Recorder: browser on the left, Recorder window on the right. */
  docked?: boolean;
  /** Auto page steps (default: on when docked). */
  autoNav?: boolean;
}

export interface BuilderAddInput {
  /** `ui.action` input built by `stepFromEdits`; validated in main. */
  step: unknown;
  pageContext: PageContext;
  wrap: boolean;
  /** Insertion point in the test tree. */
  selectedId: string | null;
  /** Add & Run: execute through the engine after saving. */
  run: boolean;
}

export interface BuilderRerunInput {
  /** The step being edited; it keeps its id and place in the tree. */
  stepId: string;
  /** Edited `ui.action` step; validated in main. */
  step: unknown;
  /** Save & Run: execute through the engine after replacing. Save: replace only. */
  run: boolean;
}

export interface BuilderAddResult {
  test: TestCase;
  stepId: string;
  /** Status line, e.g. "Done · field Lead.Status → selectionName in modal (picklist)". */
  status: string;
  passed: boolean | null;
}

export interface BuilderVariablesDto {
  variables: { name: string; scope: string; value: unknown }[];
  /** Output of the last step run with Add & Run or Save & Run; null before the first. */
  lastOutput: { stepId: string; value: unknown } | null;
}

export interface LocatorTestDto {
  strategy: string | null;
  count: number;
  message: string;
}

/** Pushed from main on `builder:event`. */
export type BuilderEvent =
  | { kind: 'draft'; draft: DraftStep }
  | {
      kind: 'status';
      message: string;
      error?: boolean;
      /** Set for a Recorder refusal (logged in `.saral/recorder-log.jsonl`). */
      refusal?: { test: string; field?: string };
      /**
       * Step timing of a Save & Run (M12a-5): only logged in the Status history; `slow` when the
       * step took over 3 s.
       */
      timing?: { waitMs: number; actionMs: number; slow: boolean };
    }
  | { kind: 'navigation'; proposal: NavProposal }
  /**
   * A step was recorded into the test (a left-click, a toast or error check). `expectedSaveError`:
   * the Save step that was marked Expect save error with it (M12a-5).
   */
  | {
      kind: 'recorded';
      relPath: string;
      stepId: string;
      status: string;
      expectedSaveError?: string;
    }
  /** A Save landed on a record: offer to store its id in a variable. */
  | { kind: 'saveOffer'; stepId: string; object: string; recordId: string }
  /** The Recorder stopped; `browser`: because its browser was closed (M12a-3). */
  | { kind: 'closed'; reason?: 'browser' }
  /** The Docked Recorder window opened or closed (M13a). */
  | { kind: 'dock'; docked: boolean };

export const BUILDER_EVENT = 'builder:event';

/** An open test document and its undo/redo state. */
export interface DocStateDto {
  root: string;
  relPath: string;
  test: TestCase;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string | undefined;
  redoLabel?: string | undefined;
  /** Steps to select after an operation. */
  selection?: string[] | undefined;
}

/** Unsaved edits recovered from `.saral/drafts/` (e.g. after a crash). */
export interface DraftInfoDto {
  savedAt: string;
  /** The test file changed on disk since the edits started. */
  stale: boolean;
  /** Set when the draft no longer validates: it can only be discarded. */
  error: ModelErrorDto | null;
}

export interface DraftSummaryDto {
  relPath: string;
  savedAt: string;
}

export type OpenDocResult =
  | { ok: true; state: DocStateDto; draft?: DraftInfoDto | undefined }
  | { ok: false; error: ModelErrorDto };

/** Pushed from main on `doc:event` whenever an open test changes (tree, Builder, undo, save). */
export interface DocEvent {
  root: string;
  relPath: string;
  state: DocStateDto;
}

export const DOC_EVENT = 'doc:event';

export interface MetadataStatusDto {
  orgId: string;
  orgName: string;
  cachedObjects: number;
  lastSync: string | null;
  warmUp: WarmUpProgressDto | null;
}

export interface WarmUpProgressDto {
  done: number;
  total: number;
  current: string | null;
  errors: { object: string; message: string }[];
}

/** Pushed from main on `metadata:progress` while the background warm-up runs. */
export interface MetadataProgressEvent {
  root: string;
  conn: string;
  progress: WarmUpProgressDto;
}

export type SearchHitDto =
  | { kind: 'object'; object: string; label: string }
  | { kind: 'field'; object: string; field: string; label: string; dataType: string };

export interface ReloadResultDto {
  mode: ReloadMode;
  invalidated: string[];
  components: ComponentKind[];
}

export const METADATA_PROGRESS = 'metadata:progress';

/** Pushed from main when a native Help menu item is chosen (M12a-4). */
export const HELP_EVENT = 'help:event';
export type HelpAction = 'quickStart' | 'setupGuide' | 'shortcuts' | 'whatsNew' | 'reportProblem';

export interface CliAliasDto {
  alias: string;
  username: string;
}

export interface CliLoginInput {
  /** Connection name. */
  name: string;
  /** Salesforce CLI alias to log in as (new or existing). */
  alias: string;
  /** `https://login.salesforce.com`, `https://test.salesforce.com` or a My Domain URL. */
  loginUrl: string;
}

export interface OnboardingDto {
  show: boolean;
  status: 'done' | 'skipped' | null;
}

export interface ConnectionDto {
  path: string;
  connection: Connection;
  /** Names of secrets present in the keychain. Values never cross the bridge to the renderer. */
  storedSecrets: string[];
}

export interface SaveConnectionInput {
  /** Validated with ConnectionSchema in main. */
  connection: unknown;
  /** Write-only secrets: undefined = keep, '' = delete. Stored in the OS keychain. */
  secrets: Record<string, string>;
  /** Set when editing; allows renames. */
  previousName?: string;
}

export interface OrgInfoDto {
  orgName: string;
  orgId: string;
  username: string;
  apiVersion: string;
  instanceUrl: string;
}

export interface OpenBrowserResult {
  url: string;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  versions: { electron: string; chrome: string; node: string };
}

export interface ModelErrorDto {
  file: string;
  issues: ModelIssue[];
}

export interface ProjectFileDto {
  path: string;
  kind: FileKind;
  hasError: boolean;
}

export interface ProjectSnapshot {
  root: string;
  name: string;
  files: ProjectFileDto[];
  errors: ModelErrorDto[];
}

/** Data file viewer content (first rows only; `total` counts all). */
export interface DataPreviewDto {
  sheets: string[];
  sheet: string | null;
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
}

export type ReadTestResult = { ok: true; test: TestCase } | { ok: false; error: ModelErrorDto };

export type IpcChannel = keyof IpcContract;
export type IpcArgs<C extends IpcChannel> = IpcContract[C]['args'];
export type IpcResult<C extends IpcChannel> = IpcContract[C]['result'];

export type IpcHandlers = {
  [C in IpcChannel]: (...args: IpcArgs<C>) => IpcResult<C> | Promise<IpcResult<C>>;
};

/** A page object as the editor shows it: parsed (null on errors) and its YAML source. */
export interface PageObjectDto {
  path: string;
  pageObject: PageObject | null;
  source: string;
  error: string | null;
}

/** Maps bridge method names to channels. */
export const bridgeChannels = {
  getAppInfo: 'app:getInfo',
  ping: 'app:ping',
  focusStudio: 'app:focusStudio',
  recentProjects: 'project:recent',
  pickAndOpenProject: 'project:pickAndOpen',
  openProject: 'project:open',
  pickAndCreateProject: 'project:pickAndCreate',
  readTest: 'project:readTest',
  findUsages: 'project:findUsages',
  validateProject: 'project:validate',
  dataPreview: 'data:preview',
  listConnections: 'connection:list',
  saveConnection: 'connection:save',
  deleteConnection: 'connection:delete',
  setPasswordVariable: 'secret:setPassword',
  deletePasswordVariable: 'secret:deletePassword',
  passwordVariableStatus: 'secret:passwordStatus',
  testConnection: 'connection:test',
  authorizeConnection: 'connection:authorizeWeb',
  cliStatus: 'connection:cliStatus',
  cliAliases: 'connection:cliAliases',
  cliLoginWeb: 'connection:cliLoginWeb',
  cliLoginCancel: 'connection:cliLoginCancel',
  getOnboarding: 'onboarding:get',
  setOnboarding: 'onboarding:set',
  openIssue: 'help:openIssue',
  openMetadataExplorer: 'connection:openBrowser',
  listEnvironments: 'environment:list',
  saveEnvironmentOverride: 'environment:saveOverride',
  metadataStatus: 'metadata:status',
  metadataObjects: 'metadata:objects',
  metadataObject: 'metadata:object',
  metadataPicklists: 'metadata:picklists',
  metadataLayout: 'metadata:layout',
  metadataActions: 'metadata:actions',
  metadataComponents: 'metadata:components',
  metadataSearch: 'metadata:search',
  warmUpMetadata: 'metadata:warmUp',
  reloadMetadata: 'metadata:reload',
  createTest: 'test:create',
  listTestFolders: 'test:folders',
  createTestFolder: 'test:createFolder',
  saveTest: 'test:save',
  updateLocator: 'test:updateLocator',
  docOpen: 'doc:open',
  docApply: 'doc:apply',
  docUndo: 'doc:undo',
  docRedo: 'doc:redo',
  docSave: 'doc:save',
  docDiscard: 'doc:discard',
  docDirty: 'doc:dirty',
  docRestoreDraft: 'doc:restoreDraft',
  docDiscardDraft: 'doc:discardDraft',
  docDrafts: 'doc:drafts',
  launchBuilder: 'builder:launch',
  builderState: 'builder:state',
  builderSetTest: 'builder:setTest',
  closeBuilder: 'builder:close',
  builderSetAutoNav: 'builder:setAutoNav',
  builderCheckRunFrom: 'builder:checkRunFrom',
  dockRecorder: 'recorder:dock',
  undockRecorder: 'recorder:undock',
  builderAdd: 'builder:add',
  builderRerun: 'builder:rerun',
  builderTestLocator: 'builder:testLocator',
  builderTestPoLocators: 'builder:testPoLocators',
  builderAddRequired: 'builder:addRequired',
  listPageObjects: 'po:list',
  readPageObject: 'po:read',
  savePageObject: 'po:save',
  addPoElement: 'po:addElement',
  renamePageObject: 'po:rename',
  builderRefreshLocators: 'builder:refreshLocators',
  builderAcceptNav: 'builder:acceptNav',
  builderStoreRecordId: 'builder:storeRecordId',
  builderSetRecordClicks: 'builder:setRecordClicks',
  builderSetPaused: 'builder:setPaused',
  builderStopStep: 'builder:stopStep',
  builderReadValue: 'builder:readValue',
  builderSetCursor: 'builder:setCursor',
  builderVariables: 'builder:variables',
  runStart: 'run:start',
  runStop: 'run:stop',
  runDebug: 'run:debug',
  runVariables: 'run:variables',
  runSetVariable: 'run:setVariable',
  runApplyEdits: 'run:applyEdits',
  rerunFailed: 'run:rerunFailed',
  runStepBack: 'run:stepBack',
  runTestsIn: 'run:testsIn',
  runScreenshot: 'run:screenshot',
  runVideo: 'run:video',
  openRunFolder: 'reports:openFolder',
  listRuns: 'reports:list',
  compareRuns: 'reports:compare',
  consolidateRuns: 'reports:consolidate',
  openReport: 'reports:open',
  readPlan: 'plan:read',
  savePlan: 'plan:save',
  createPlan: 'plan:create',
  runPlan: 'plan:run',
  gitStatus: 'git:status',
  gitClone: 'git:clone',
  gitStage: 'git:stage',
  gitUnstage: 'git:unstage',
  gitCommit: 'git:commit',
  gitPush: 'git:push',
  gitPull: 'git:pull',
  gitBranches: 'git:branches',
  gitCheckout: 'git:checkout',
  gitCreateBranch: 'git:createBranch',
  listProxies: 'proxy:list',
  saveProxy: 'proxy:save',
  deleteProxy: 'proxy:delete',
  selectProxy: 'proxy:select',
  testProxy: 'proxy:test',
  getBrowserPermissions: 'project:browserPermissions',
  setBrowserPermissions: 'project:setBrowserPermissions',
  getProjectEvidence: 'project:evidence',
  setProjectEvidence: 'project:setEvidence',
  launchWebRecorder: 'builder:launchWeb',
  finishRecorder: 'builder:finish',
  confirmCloseRecorder: 'builder:confirmClose',
} as const satisfies Record<string, IpcChannel>;

type BridgeChannels = typeof bridgeChannels;

/** The API the renderer sees as `window.saral`. */
export type SaralBridge = {
  [K in keyof BridgeChannels]: (
    ...args: IpcArgs<BridgeChannels[K]>
  ) => Promise<IpcResult<BridgeChannels[K]>>;
} & {
  /** Subscribes to warm-up progress; returns an unsubscribe function. */
  onMetadataProgress: (cb: (e: MetadataProgressEvent) => void) => () => void;
  /** Subscribes to Builder drafts and status; returns an unsubscribe function. */
  onBuilderEvent: (cb: (e: BuilderEvent) => void) => () => void;
  /** Subscribes to test document changes; returns an unsubscribe function. */
  onDocEvent: (cb: (e: DocEvent) => void) => () => void;
  /** Subscribes to run progress (Run view); returns an unsubscribe function. */
  onRunEvent: (cb: (e: RunEventDto) => void) => () => void;
  /** Subscribes to native Help menu choices; returns an unsubscribe function. */
  onHelpEvent: (cb: (action: HelpAction) => void) => () => void;
};

export type Subscribe = (channel: string, cb: (payload: unknown) => void) => () => void;

/** Builds the bridge object from an `invoke` function (ipcRenderer.invoke in preload). */
export function createBridge(
  invoke: (channel: IpcChannel, ...args: unknown[]) => Promise<unknown>,
  subscribe: Subscribe = () => () => undefined,
): SaralBridge {
  const bridge: Record<string, unknown> = {};
  for (const [method, channel] of Object.entries(bridgeChannels)) {
    bridge[method] = (...args: unknown[]) => invoke(channel, ...args);
  }
  bridge['onMetadataProgress'] = (cb: (e: MetadataProgressEvent) => void) =>
    subscribe(METADATA_PROGRESS, (p) => cb(p as MetadataProgressEvent));
  bridge['onBuilderEvent'] = (cb: (e: BuilderEvent) => void) =>
    subscribe(BUILDER_EVENT, (p) => cb(p as BuilderEvent));
  bridge['onDocEvent'] = (cb: (e: DocEvent) => void) =>
    subscribe(DOC_EVENT, (p) => cb(p as DocEvent));
  bridge['onRunEvent'] = (cb: (e: RunEventDto) => void) =>
    subscribe(RUN_EVENT, (p) => cb(p as RunEventDto));
  bridge['onHelpEvent'] = (cb: (action: HelpAction) => void) =>
    subscribe(HELP_EVENT, (p) => cb(p as HelpAction));
  return bridge as SaralBridge;
}
