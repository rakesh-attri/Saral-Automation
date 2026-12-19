import { z } from 'zod';
import {
  isContainer,
  UiNavigateStepSchema,
  type PageContext,
  type Step,
  type UiPageContextStep,
} from './schemas/step';
import type { TestCase } from './schemas/testCase';
import { flatten } from './tree';

/** All step ids in the tree. */
export function stepIds(steps: Step[], out = new Set<string>()): Set<string> {
  for (const s of steps) {
    out.add(s.id);
    if (isContainer(s)) stepIds(s.steps, out);
  }
  return out;
}

/** A fresh `s_xxxx` id not used in the test. */
export function newStepId(test: TestCase, rand: () => number = Math.random): string {
  const used = stepIds(test.steps);
  for (;;) {
    const id = `s_${Math.floor(rand() * 0x1000000)
      .toString(16)
      .padStart(4, '0')}`;
    if (!used.has(id)) return id;
  }
}

/** Finds a step and the array that holds it. */
export function findStep(
  steps: Step[],
  id: string,
  parent: UiPageContextStep | null = null,
): { step: Step; siblings: Step[]; index: number; pageStep: UiPageContextStep | null } | null {
  for (const [i, s] of steps.entries()) {
    if (s.id === id) return { step: s, siblings: steps, index: i, pageStep: parent };
    if (isContainer(s)) {
      const hit = findStep(s.steps, id, s.type === 'ui.pageContext' ? s : parent);
      if (hit) return hit;
    }
  }
  return null;
}

/** Same page for Page Context reuse: kind, object, mode and record type. */
export function samePage(a: PageContext, b: PageContext): boolean {
  return (
    a.kind === b.kind &&
    (a.object ?? '').toLowerCase() === (b.object ?? '').toLowerCase() &&
    (a.mode ?? null) === (b.mode ?? null) &&
    (a.recordType ?? null) === (b.recordType ?? null) &&
    (a.page ?? null) === (b.page ?? null)
  );
}

function lastPageContext(steps: Step[]): UiPageContextStep | null {
  const on = steps.filter((s): s is UiPageContextStep => s.type === 'ui.pageContext');
  return on[on.length - 1] ?? null;
}

export interface InsertOptions {
  /** Insertion point: after this step, or inside it when it is a container. */
  selectedId?: string | null | undefined;
  /** Page the new step acts on; decides reuse vs a new `ui.pageContext` wrapper. */
  pageContext: PageContext;
  connection: string;
  /** Force a new Page Context wrapper even when the page matches. */
  wrap?: boolean;
}

export interface InsertResult {
  test: TestCase;
  /** The inserted leaf step. */
  stepId: string;
  /** The Page Context container that holds it (new or reused). */
  pageStep: UiPageContextStep;
  /** Whether a new Page Context wrapper was created. */
  wrapped: boolean;
}

/**
 * Makes sure the test starts by connecting `connection`: inserts a `ui.connect` at index 0 unless a
 * top-level one for that connection already exists. Returns the test unchanged when nothing is added.
 */
export function ensureConnect(
  test: TestCase,
  connection: string,
): { test: TestCase; added: boolean; stepId: string } {
  const hit = test.steps.find((s) => s.type === 'ui.connect' && s.connection === connection);
  if (hit) return { test, added: false, stepId: hit.id };
  const next: TestCase = structuredClone(test);
  const step: Step = {
    id: newStepId(next),
    type: 'ui.connect',
    connection,
    waits: { before: 'none', after: 'none', timeoutMs: 120000, pollMs: 100, waitForRefresh: false },
    options: {
      screenshot: 'onFailure',
      continueOnFail: false,
      retries: 'inherit',
      disabled: false,
      scrollIntoView: true,
      highlight: false,
    },
  };
  next.steps.unshift(step);
  return { test: next, added: true, stepId: step.id };
}

/** Start page of a New Test: an object's New form, list view or a record. */
export const StartPageSchema = z.strictObject({
  object: z.string().regex(/^[A-Za-z]\w*$/),
  kind: z.enum(['new', 'list', 'record']),
  /** Record id (expression) for `record`. */
  recordId: z.string().min(1).optional(),
});
export type StartPage = z.infer<typeof StartPageSchema>;

/**
 * The first steps of a new test: UI Connect, then UI Navigate to the app and to the start page
 * when given. The Saral Recorder replays the UI Navigate steps when it launches, so the browser
 * opens where the test starts.
 */
export function seedRecording(
  test: TestCase,
  connection: string,
  opts: { app?: string | null; startPage?: StartPage | null } = {},
): TestCase {
  let next = ensureConnect(test, connection).test;
  const add = (to: object) => {
    next = structuredClone(next);
    next.steps.push(
      UiNavigateStepSchema.parse({ id: newStepId(next), type: 'ui.navigate', connection, to }),
    );
  };
  if (opts.app) add({ kind: 'app', app: opts.app });
  const sp = opts.startPage ? StartPageSchema.parse(opts.startPage) : null;
  if (sp?.kind === 'new') add({ kind: 'new', object: sp.object });
  else if (sp?.kind === 'list') add({ kind: 'list', object: sp.object });
  else if (sp?.kind === 'record') {
    if (!sp.recordId) throw new Error('Start page "record" needs a record id');
    add({ kind: 'record', object: sp.object, recordId: sp.recordId });
  }
  return next;
}

/**
 * Inserts a step that starts a new page (navigate / Page Context) at the level of the selection:
 * after the selected step's enclosing top-level Page Context (or after the selected step itself when it
 * is not inside a Page Context), otherwise at the end. Returns a new test.
 */
export function insertTopLevel(
  test: TestCase,
  step: Step,
  selectedId?: string | null,
): { test: TestCase; stepId: string } {
  const next: TestCase = structuredClone(test);
  const leaf = structuredClone(step);
  const sel = selectedId ? findStep(next.steps, selectedId) : null;
  if (sel) {
    // Climb out of the enclosing Page Context: a page change never nests inside another page.
    const anchor =
      sel.step.type !== 'ui.pageContext' && sel.pageStep
        ? (findStep(next.steps, sel.pageStep.id) ?? sel)
        : sel;
    anchor.siblings.splice(anchor.index + 1, 0, leaf);
    return { test: next, stepId: leaf.id };
  }
  next.steps.push(leaf);
  return { test: next, stepId: leaf.id };
}

/** Merges `patch` into the `options` of step `stepId`. Throws when the step has no options. */
export function setStepOption(
  test: TestCase,
  stepId: string,
  patch: Record<string, unknown>,
): TestCase {
  const next: TestCase = structuredClone(test);
  const hit = findStep(next.steps, stepId);
  if (!hit || !('options' in hit.step)) throw new Error(`Step ${stepId} not found`);
  const s = hit.step as { options: Record<string, unknown> };
  // `undefined` in the patch removes the option.
  s.options = Object.fromEntries(
    Object.entries({ ...s.options, ...patch }).filter(([, v]) => v !== undefined),
  );
  return next;
}

/** Update locator (M12a-5): the locator at `index` moves to the front; the others keep their order. */
export function promoteLocator<T>(list: readonly T[], index: number): T[] {
  const hit = list[index];
  if (hit === undefined || index === 0) return [...list];
  return [hit, ...list.filter((_, i) => i !== index)];
}

/**
 * Expect save error (M12a-5): marks the `ui.action` Save click `stepId` so it passes when
 * Salesforce refuses the save. Returns a new test.
 */
export function markExpectSaveError(test: TestCase, stepId: string): TestCase {
  const next: TestCase = structuredClone(test);
  const hit = findStep(next.steps, stepId);
  if (!hit || hit.step.type !== 'ui.action') throw new Error(`Step ${stepId} is not a UI Action`);
  hit.step.flags = { ...hit.step.flags, expectSaveError: true };
  return next;
}

/**
 * Inserts a UI leaf step (spec §6.1 step 7): after the selected step, or as the last child of the
 * selected container; with no selection, into the last top-level Page Context step. When the
 * insertion point is not inside a Page Context step on the same page, the step is wrapped in a new
 * `ui.pageContext`. Returns a new test (the input is not mutated).
 */
export function insertStep(test: TestCase, step: Step, opts: InsertOptions): InsertResult {
  const next: TestCase = structuredClone(test);
  const leaf = structuredClone(step);
  const makeWrapper = (): UiPageContextStep => {
    const w: UiPageContextStep = {
      id: newStepId(next),
      type: 'ui.pageContext',
      connection: opts.connection,
      page: structuredClone(opts.pageContext),
      steps: [leaf],
    };
    return w;
  };
  const fits = (o: UiPageContextStep | null): boolean =>
    !!o && !opts.wrap && samePage(o.page, opts.pageContext);

  const sel = opts.selectedId ? findStep(next.steps, opts.selectedId) : null;
  if (sel) {
    const { step: s, siblings, index, pageStep } = sel;
    if (s.type === 'ui.pageContext' && fits(s)) {
      s.steps.push(leaf);
      return { test: next, stepId: leaf.id, pageStep: s, wrapped: false };
    }
    if (s.type === 'group') {
      // Group inside a matching Page Context: append; otherwise wrap inside the group.
      if (pageStep && fits(pageStep)) {
        s.steps.push(leaf);
        return { test: next, stepId: leaf.id, pageStep, wrapped: false };
      }
      const w = makeWrapper();
      s.steps.push(w);
      return { test: next, stepId: leaf.id, pageStep: w, wrapped: true };
    }
    if (s.type !== 'ui.pageContext' && pageStep && fits(pageStep)) {
      siblings.splice(index + 1, 0, leaf);
      return { test: next, stepId: leaf.id, pageStep, wrapped: false };
    }
    // Different page: new wrapper right after the selected step's Page Context (or the step itself).
    const anchor =
      (pageStep && s.type !== 'ui.pageContext' ? findStep(next.steps, pageStep.id) : null) ?? sel;
    const w = makeWrapper();
    anchor.siblings.splice(anchor.index + 1, 0, w);
    return { test: next, stepId: leaf.id, pageStep: w, wrapped: true };
  }
  const last = lastPageContext(next.steps);
  if (last && fits(last) && next.steps[next.steps.length - 1] === last) {
    last.steps.push(leaf);
    return { test: next, stepId: leaf.id, pageStep: last, wrapped: false };
  }
  const w = makeWrapper();
  next.steps.push(w);
  return { test: next, stepId: leaf.id, pageStep: w, wrapped: true };
}

/**
 * Run from step: the test with every step before `stepId` left out, except the top-level UI
 * Connect steps (a run needs its sessions) and the last top-level UI Navigate before it (so the
 * browser is on the page). Along the path to the step, earlier siblings are dropped and the
 * containers that hold it are kept (a UI Page Context still checks its page).
 *
 * `stayOnPage` (Run from here in the Saral Recorder's browser): no UI Navigate is kept either;
 * the run starts on the page the user has put in the right state.
 */
export function testFromStep(
  test: TestCase,
  stepId: string,
  opts: { stayOnPage?: boolean } = {},
): TestCase {
  const trim = (steps: Step[], top: boolean): Step[] | null => {
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] as Step;
      if (s.id === stepId) return [...keepBefore(steps.slice(0, i), top), ...steps.slice(i)];
      if (isContainer(s)) {
        const inner = trim(s.steps, false);
        if (inner)
          return [
            ...keepBefore(steps.slice(0, i), top),
            { ...s, steps: inner } as Step,
            ...steps.slice(i + 1),
          ];
      }
    }
    return null;
  };
  // Top level: the UI Connect steps, and the last UI Navigate so the browser is on the page.
  const keepBefore = (before: Step[], top: boolean): Step[] => {
    if (!top) return [];
    const lastNav = opts.stayOnPage
      ? undefined
      : [...before].reverse().find((s) => s.type === 'ui.navigate');
    return before.filter((s): boolean => s.type === 'ui.connect' || s === lastNav);
  };
  const steps = trim(test.steps, true);
  if (!steps) throw new Error(`Step ${stepId} is not in test "${test.name}"`);
  return { ...test, steps };
}

/** The steps Run from step leaves out (`full` minus `from`), in test order. */
export function skippedSteps(full: TestCase, from: TestCase): Step[] {
  const kept = new Set(flatten(from.steps).map((s) => s.id));
  return flatten(full.steps).filter((s) => !kept.has(s.id));
}
