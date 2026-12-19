import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { flatten, resolveEvidence, type Evidence, type Step, type TestCase } from '@saral/model';
import type { SecretStore } from '@saral/metadata';
import {
  RunControl,
  loadPlan,
  resolveLaunch,
  resolvePlan,
  resolveRunConfig,
  runPlan,
  runTests,
  type LoggedInBrowser,
  type RunReport,
  type RunSetEvent,
} from '@saral/engine';
import { builtinRegistry } from '@saral/steps';
import {
  REPORT_FILES,
  compareRuns,
  consolidate,
  failedTests,
  listRuns,
  loadReport,
  writeReports,
  type ReportFormat,
} from '@saral/reporter';
import { loadFile } from '@saral/model/node';
import type {
  PlanRunInput,
  RunDebugCommand,
  RunEventDto,
  RunInfoDto,
  RunStartInput,
  RunSummaryDto,
} from '../shared/ipc';
import type { DocumentStore } from './documents';
import { planRelPath } from './plans';

export interface RunHostDeps {
  secrets: SecretStore;
  docs: DocumentStore;
  /** The Saral Recorder's open browser, if any: Debug runs in it (debug inside the recorder). */
  recorderBrowser?: () => {
    root: string;
    connection: string;
    browser: LoggedInBrowser;
    /** Runs the test run with the Recorder's recording muted. */
    whileRunning?: <T>(fn: () => Promise<T>) => Promise<T>;
  } | null;
  emit: (e: RunEventDto) => void;
  /** Environment for `SARAL_*` run settings (default `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Opens a file with the OS (the HTML report in the default browser). */
  openPath?: (path: string) => Promise<void>;
  /**
   * A URL the renderer can play an allowed file from (Studio: the `saral-media:` protocol, which
   * serves only files passed here). Default: a `file:` URL (tests).
   */
  mediaUrl?: (absPath: string) => string;
}

/** Evidence of the Saral Recorder's open browser: no trace or video while it records. */
const IN_RECORDER: Evidence = { trace: 'off', video: 'off' };

interface ActiveRun {
  id: string;
  root: string;
  input: RunStartInput;
  control: RunControl;
  /** Steps as they were when the run started (Edit and continue compares against them). */
  originals: Map<string, { relPath: string; step: Step }>;
  report: RunReport | null;
  done: Promise<RunReport | null>;
}

/** Project-relative test files of a folder (recursively), sorted. */
export async function testsIn(root: string, folder: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(r);
      else if (e.name.endsWith('.test.yaml')) out.push(r);
    }
  };
  await walk(folder.replace(/\\/g, '/').replace(/\/$/, ''));
  return out.sort();
}

/** A path inside the project's results folder (screenshots, reports), or an error. */
function insideResults(root: string, p: string): string {
  const abs = resolve(isAbsolute(p) ? p : join(root, p));
  const results = resolve(root, 'results') + sep;
  if (!abs.startsWith(results)) throw new Error('Only files under results/ can be opened');
  return abs;
}

/**
 * Runs from the Run view: one RunControl per run (Stop, debugger), events pushed to the window,
 * reports written when the run ends. Every run goes through the Engine (`runTests`).
 */
export function createRunHost(deps: RunHostDeps) {
  const runs = new Map<string, ActiveRun>();
  let seq = 0;

  const get = (id: string): ActiveRun => {
    const r = runs.get(id);
    if (!r) throw new Error(`No run ${id}`);
    return r;
  };

  async function start(root: string, input: RunStartInput, runTo?: string): Promise<RunInfoDto> {
    const tests = [...new Set(input.tests)];
    if (tests.length === 0) throw new Error('Nothing to run: choose a test or a folder with tests');
    // The run reads the files: unsaved edits of these tests are saved first.
    const dirty = new Set(deps.docs.dirty(root).map((d) => d.relPath));
    for (const t of tests) if (dirty.has(t)) await deps.docs.save(root, t);
    const originals = new Map<string, { relPath: string; step: Step }>();
    const read: (TestCase | null)[] = [];
    for (const t of tests) {
      const test = await deps.docs.read(root, t).catch(() => null);
      read.push(test);
      for (const s of flatten(test?.steps ?? [])) originals.set(s.id, { relPath: t, step: s });
    }
    // saral.project.yaml: browser permissions and Evidence (unreadable: the Engine defaults).
    const project = await loadFile(root, 'saral.project.yaml', 'project').catch(() => null);
    const id = `run-${++seq}`;
    const control = new RunControl({
      breakpoints: input.debug ? input.breakpoints : [],
      pauseOnFailure: input.debug && input.pauseOnFailure,
      ...(runTo ? { runTo } : {}),
    });
    // Debug, or Run test from the Docked Recorder: the Recorder's live browser, left open after
    // the run, with recording muted while the run drives it.
    const rec = input.debug || input.inRecorder ? deps.recorderBrowser?.() : null;
    // Video can't be added to the Recorder's open browser: Run test (not Debug) of a test whose
    // Evidence asks for video runs in a fresh browser instead.
    const wantsVideo = read.some(
      (t) =>
        resolveEvidence({ run: input.evidence, test: t?.evidence, project: project?.evidence })
          .video.value !== 'off',
    );
    const freshForVideo = !!rec && rec.root === root && !input.debug && wantsVideo;
    const inRecorder = rec && rec.root === root && !freshForVideo ? rec : null;
    const run: ActiveRun = {
      id,
      root,
      input: { ...input, tests },
      control,
      originals,
      report: null,
      done: Promise.resolve(null),
    };
    runs.set(id, run);
    const emit = (e: RunSetEvent) => deps.emit(toDto(id, e));
    const permissions = project?.browser.permissions;
    const mute = inRecorder?.whileRunning ?? (<T>(fn: () => Promise<T>) => fn());
    run.done = mute(() =>
      runTests({
        projectRoot: root,
        tests,
        title: input.title,
        environment: input.environment,
        registry: builtinRegistry(),
        secrets: deps.secrets,
        control,
        ...(input.browser ? { browserName: input.browser } : {}),
        ...(input.headless !== undefined ? { headless: input.headless } : {}),
        // Run options Evidence; test, project (and defaults) are resolved per test by the Engine.
        ...(inRecorder || input.evidence
          ? { evidence: { ...input.evidence, ...(inRecorder ? IN_RECORDER : {}) } }
          : {}),
        ...(inRecorder
          ? { browser: { connection: inRecorder.connection, browser: inRecorder.browser } }
          : {}),
        ...(permissions ? { launch: { permissions } } : {}),
        // Run from here: in the Recorder's browser the run starts on the page as the user left it.
        ...(input.fromStepId
          ? { fromStepId: input.fromStepId, fromStepStayOnPage: !!inRecorder }
          : {}),
        onEvent: emit,
      }),
    )
      .then(async (report) => {
        run.report = report;
        const files = await writeReports(report);
        deps.emit({
          runId: id,
          kind: 'end',
          summary: summaryOf(report),
          reports: files,
        });
        return report;
      })
      .catch((e: unknown) => {
        deps.emit({ runId: id, kind: 'error', message: String((e as Error).message ?? e) });
        return null;
      });
    return {
      runId: id,
      title: input.title,
      tests,
      debug: input.debug,
      ...(inRecorder ? { inRecorder: inRecorder.connection } : {}),
      ...(freshForVideo ? { freshForVideo: true } : {}),
    };
  }

  /**
   * Run plan: the Test Plan through the Engine (`runPlan`) with its Test Cycles. The Run target's
   * environment and browser override the plan only when the user picked them. Events of later
   * cycles get new indexes after the first pass, so each cycle's tests show as their own rows.
   */
  async function startPlan(root: string, input: PlanRunInput): Promise<RunInfoDto> {
    const rel = planRelPath(root, input.plan);
    // The run reads the files: unsaved test edits are saved first.
    for (const d of deps.docs.dirty(root)) await deps.docs.save(root, d.relPath);
    const plan = await loadPlan(root, rel);
    const project = await loadFile(root, 'saral.project.yaml', 'project');
    const config = resolveRunConfig(
      {
        ...(input.environment ? { environment: input.environment } : {}),
        ...(input.browser ? { browser: input.browser } : {}),
        ...(input.headless !== undefined ? { headless: input.headless } : {}),
      },
      plan,
      project,
      deps.env ?? process.env,
    );
    const cliOverrides = { environment: !!input.environment, browser: !!input.browser };
    const items = await resolvePlan(root, plan, config, cliOverrides);
    if (!items.some((i) => (i.phase ?? 'test') === 'test'))
      throw new Error(`Test plan "${plan.name}" selects no tests`);
    const launch = await resolveLaunch(root, {
      project,
      plan,
      browser: config.browser,
      secrets: deps.secrets,
    });
    const id = `run-${++seq}`;
    const title = `Plan ${plan.name}`;
    const control = new RunControl({ breakpoints: [] });
    const tests = items.map((i) => i.test);
    const run: ActiveRun = {
      id,
      root,
      input: {
        tests,
        title,
        environment: config.environment,
        browser: config.browser,
        debug: false,
        breakpoints: [],
        pauseOnFailure: false,
        ...(input.evidence ? { evidence: input.evidence } : {}),
      },
      control,
      originals: new Map(),
      report: null,
      done: Promise.resolve(null),
    };
    runs.set(id, run);
    let cycle = 1;
    let next = items.length;
    const later = new Map<string, number>();
    const index = (i: number) => {
      if (cycle === 1 || i < 0) return i;
      const k = `${cycle}:${i}`;
      let g = later.get(k);
      if (g === undefined) later.set(k, (g = next++));
      return g;
    };
    const emit = (e: RunSetEvent) => {
      const dto = toDto(id, e);
      if ('index' in dto) {
        const at = index(dto.index);
        if (dto.kind === 'testStart' && cycle > 1)
          deps.emit({ ...dto, index: at, label: `${dto.file} · cycle ${cycle}` });
        else deps.emit({ ...dto, index: at });
      } else deps.emit(dto);
    };
    run.done = runPlan({
      projectRoot: root,
      plan,
      config,
      cliOverrides,
      registry: builtinRegistry(),
      secrets: deps.secrets,
      control,
      // Plan and project Evidence are resolved per test by the Engine.
      ...(input.evidence ? { evidence: input.evidence } : {}),
      ...(launch ? { launch } : {}),
      onCycle: (c, n) => {
        cycle = c;
        if (c > 1) deps.emit({ runId: id, kind: 'cycle', cycle: c, tests: n });
      },
      onEvent: emit,
    })
      .then(async (report) => {
        run.report = report;
        const files = await writeReports(report);
        deps.emit({
          runId: id,
          kind: 'end',
          summary: summaryOf(report),
          reports: files,
          cycles: report.cycles?.length ?? 1,
        });
        return report;
      })
      .catch((e: unknown) => {
        deps.emit({ runId: id, kind: 'error', message: String((e as Error).message ?? e) });
        return null;
      });
    return {
      runId: id,
      title,
      tests,
      labels: items.map((i) =>
        [i.group, i.instance ?? i.test, i.phase && i.phase !== 'test' ? `(${i.phase})` : '']
          .filter(Boolean)
          .join(' · '),
      ),
      debug: false,
      plan: rel,
    };
  }

  return {
    start,
    startPlan,
    stop: async (id: string) => {
      await get(id).control.stop();
      return null;
    },
    debug: (id: string, cmd: RunDebugCommand) => {
      const c = get(id).control;
      switch (cmd.kind) {
        case 'pause':
          c.requestPause();
          return true;
        case 'breakpoints':
          c.setBreakpoints(cmd.ids);
          return true;
        case 'pauseOnFailure':
          c.pauseOnFailure = cmd.on;
          return true;
        default:
          return c.command(cmd);
      }
    },
    variables: (id: string) => get(id).control.variables(),
    setVariable: (id: string, name: string, value: string) => {
      get(id).control.setVariable(name, value);
      return get(id).control.variables();
    },
    /**
     * Edit and continue: applies the open test's current version of every step that changed
     * since the run started and has not run yet. Returns what was applied and what was refused.
     */
    applyEdits: async (id: string) => {
      const run = get(id);
      const applied: string[] = [];
      const refused: { stepId: string; reason: string }[] = [];
      for (const rel of run.input.tests) {
        const test = await deps.docs.read(run.root, rel);
        for (const s of flatten(test.steps)) {
          const o = run.originals.get(s.id);
          if (!o || JSON.stringify(o.step) === JSON.stringify(s)) continue;
          try {
            run.control.patch(s, o.step);
            applied.push(s.id);
          } catch (e) {
            refused.push({ stepId: s.id, reason: (e as Error).message });
          }
        }
      }
      return { applied, refused };
    },
    /**
     * Step back: re-runs the paused test from its start (the checkpoint) and pauses at the step
     * before the one it was paused at. The current run stops.
     */
    stepBack: async (id: string) => {
      const run = get(id);
      const at = run.control.paused;
      if (!at) throw new Error('Step back needs a paused run');
      const entry = run.originals.get(at.stepId);
      const rel = entry?.relPath ?? run.input.tests[0] ?? '';
      const test = await deps.docs.read(run.root, rel);
      const order = flatten(test.steps).map((s) => s.id);
      const prev = order[order.indexOf(at.stepId) - 1];
      if (!prev) throw new Error('This is the first step: nothing to step back to');
      await run.control.stop();
      await run.done;
      return start(
        run.root,
        { ...run.input, tests: [rel], title: `Step back · ${rel}`, debug: true },
        prev,
      );
    },
    rerunFailed: async (id: string) => {
      const run = get(id);
      const report = run.report ?? (await run.done);
      if (!report) throw new Error('The run has not finished');
      const tests = failedTests(report);
      if (tests.length === 0) throw new Error('No failed tests to rerun');
      return start(run.root, {
        ...run.input,
        tests,
        title: `Rerun failed · ${run.input.title}`,
        debug: false,
      });
    },
    history: async (root: string): Promise<RunSummaryDto[]> => listRuns(root),
    compare: async (root: string, a: string, b: string) =>
      compareRuns(
        await loadReport(insideResults(root, a)),
        await loadReport(insideResults(root, b)),
      ),
    consolidate: async (root: string, dirs: string[]): Promise<RunSummaryDto> => {
      const reports = await Promise.all(dirs.map((d) => loadReport(insideResults(root, d))));
      const runId = `consolidated-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      const merged = consolidate(reports, join(root, 'results', 'runs', runId));
      merged.runId = runId;
      await writeReports(merged);
      return summaryOf(merged);
    },
    openReport: async (root: string, dir: string, format: ReportFormat) => {
      const path = join(insideResults(root, dir), REPORT_FILES[format]);
      await stat(path);
      await deps.openPath?.(path);
      return path;
    },
    /** Opens a run folder (or the folder of a file) under results/ in the OS file manager. */
    openFolder: async (root: string, dir: string) => {
      const abs = insideResults(root, dir);
      const folder = (await stat(abs)).isDirectory() ? abs : dirname(abs);
      await deps.openPath?.(folder);
      return folder;
    },
    /** A video of a run as a URL the renderer can play (only .webm files under results/). */
    video: async (root: string, path: string) => {
      const abs = insideResults(root, path);
      if (extname(abs).toLowerCase() !== '.webm') throw new Error('Not a video');
      await stat(abs);
      return deps.mediaUrl ? deps.mediaUrl(abs) : pathToFileURL(abs).href;
    },
    /** A screenshot of a run as a data URL (the renderer cannot read files). */
    screenshot: async (root: string, path: string) => {
      const abs = insideResults(root, path);
      const ext = extname(abs).toLowerCase();
      if (ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg') throw new Error('Not an image');
      const buf = await readFile(abs);
      return `data:image/${ext === '.png' ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
    },
    testsIn,
    /** Waits for a run to end (tests). */
    wait: (id: string) => get(id).done,
    relative: (root: string, p: string) => relative(root, p).replace(/\\/g, '/'),
  };
}

export type RunHost = ReturnType<typeof createRunHost>;

function summaryOf(r: RunReport): RunSummaryDto {
  return {
    runId: r.runId,
    title: r.title,
    startedAt: r.startedAt,
    durationMs: r.durationMs,
    status: r.status,
    totals: r.totals,
    environment: r.environment,
    browser: r.browser,
    outDir: r.outDir,
    consolidated: !!r.mergedFrom?.length,
  };
}

function toDto(runId: string, e: RunSetEvent): RunEventDto {
  switch (e.kind) {
    case 'testStart':
      return { runId, kind: 'testStart', index: e.index, file: e.file };
    case 'testEnd':
      return { runId, kind: 'testEnd', index: e.index, result: e.result };
    case 'paused':
      return { runId, kind: 'paused', info: e.info };
    case 'runEnd':
      return { runId, kind: 'log', index: -1, message: `run ended: ${e.report.status}` };
    case 'step': {
      const ev = e.event;
      if (ev.kind === 'log')
        return { runId, kind: 'log', index: e.index, message: ev.message ?? '' };
      return {
        runId,
        kind: 'step',
        index: e.index,
        phase: ev.kind === 'stepStart' ? 'start' : 'end',
        stepId: ev.stepId ?? '',
        callDepth: ev.callDepth ?? 0,
        ...(ev.result ? { result: ev.result } : {}),
      };
    }
  }
}
