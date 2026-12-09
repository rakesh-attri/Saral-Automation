import { isContainer, type PageContext, type Step, type UiOnScreenStep } from './schemas/step';
import type { TestCase } from './schemas/testCase';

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
  parent: UiOnScreenStep | null = null,
): { step: Step; siblings: Step[]; index: number; onScreen: UiOnScreenStep | null } | null {
  for (const [i, s] of steps.entries()) {
    if (s.id === id) return { step: s, siblings: steps, index: i, onScreen: parent };
    if (isContainer(s)) {
      const hit = findStep(s.steps, id, s.type === 'ui.onScreen' ? s : parent);
      if (hit) return hit;
    }
  }
  return null;
}

/** Same page for On-Screen reuse: kind, object, mode and record type. */
export function samePage(a: PageContext, b: PageContext): boolean {
  return (
    a.kind === b.kind &&
    (a.object ?? '').toLowerCase() === (b.object ?? '').toLowerCase() &&
    (a.mode ?? null) === (b.mode ?? null) &&
    (a.recordType ?? null) === (b.recordType ?? null) &&
    (a.page ?? null) === (b.page ?? null)
  );
}

function lastOnScreen(steps: Step[]): UiOnScreenStep | null {
  const on = steps.filter((s): s is UiOnScreenStep => s.type === 'ui.onScreen');
  return on[on.length - 1] ?? null;
}

export interface InsertOptions {
  /** Insertion point: after this step, or inside it when it is a container. */
  selectedId?: string | null | undefined;
  /** Page the new step acts on; decides reuse vs a new `ui.onScreen` wrapper. */
  pageContext: PageContext;
  connection: string;
  /** Force a new On-Screen wrapper even when the page matches. */
  wrap?: boolean;
}

export interface InsertResult {
  test: TestCase;
  /** The inserted leaf step. */
  stepId: string;
  /** The On-Screen container that holds it (new or reused). */
  onScreen: UiOnScreenStep;
  /** Whether a new On-Screen wrapper was created. */
  wrapped: boolean;
}

/**
 * Inserts a UI leaf step (spec §6.1 step 7): after the selected step, or as the last child of the
 * selected container; with no selection, into the last top-level On-Screen step. When the
 * insertion point is not inside an On-Screen step on the same page, the step is wrapped in a new
 * `ui.onScreen`. Returns a new test (the input is not mutated).
 */
export function insertStep(test: TestCase, step: Step, opts: InsertOptions): InsertResult {
  const next: TestCase = structuredClone(test);
  const leaf = structuredClone(step);
  const makeWrapper = (): UiOnScreenStep => {
    const w: UiOnScreenStep = {
      id: newStepId(next),
      type: 'ui.onScreen',
      connection: opts.connection,
      page: structuredClone(opts.pageContext),
      steps: [leaf],
    };
    return w;
  };
  const fits = (o: UiOnScreenStep | null): boolean =>
    !!o && !opts.wrap && samePage(o.page, opts.pageContext);

  const sel = opts.selectedId ? findStep(next.steps, opts.selectedId) : null;
  if (sel) {
    const { step: s, siblings, index, onScreen } = sel;
    if (s.type === 'ui.onScreen' && fits(s)) {
      s.steps.push(leaf);
      return { test: next, stepId: leaf.id, onScreen: s, wrapped: false };
    }
    if (s.type === 'group') {
      // Group inside a matching On-Screen: append; otherwise wrap inside the group.
      if (onScreen && fits(onScreen)) {
        s.steps.push(leaf);
        return { test: next, stepId: leaf.id, onScreen, wrapped: false };
      }
      const w = makeWrapper();
      s.steps.push(w);
      return { test: next, stepId: leaf.id, onScreen: w, wrapped: true };
    }
    if (s.type !== 'ui.onScreen' && onScreen && fits(onScreen)) {
      siblings.splice(index + 1, 0, leaf);
      return { test: next, stepId: leaf.id, onScreen, wrapped: false };
    }
    // Different page: new wrapper right after the selected step's On-Screen (or the step itself).
    const anchor =
      (onScreen && s.type !== 'ui.onScreen' ? findStep(next.steps, onScreen.id) : null) ?? sel;
    const w = makeWrapper();
    anchor.siblings.splice(anchor.index + 1, 0, w);
    return { test: next, stepId: leaf.id, onScreen: w, wrapped: true };
  }
  const last = lastOnScreen(next.steps);
  if (last && fits(last) && next.steps[next.steps.length - 1] === last) {
    last.steps.push(leaf);
    return { test: next, stepId: leaf.id, onScreen: last, wrapped: false };
  }
  const w = makeWrapper();
  next.steps.push(w);
  return { test: next, stepId: leaf.id, onScreen: w, wrapped: true };
}
