import { z } from 'zod';
import { NameSchema, StepIdSchema } from './schemas/common';
import {
  StepOptionsSchema,
  StepSchema,
  isContainer,
  type PageContext,
  type Step,
  type StepType,
} from './schemas/step';
import { TestCaseSchema, type TestCase } from './schemas/testCase';
import { stepIds } from './edit';

/** Where a step goes, relative to an existing step (`refId: null` = end of the test). */
export const DropTargetSchema = z.strictObject({
  refId: StepIdSchema.nullable(),
  position: z.enum(['before', 'after', 'inside']),
});
export type DropTarget = z.infer<typeof DropTargetSchema>;

const Ids = z.array(StepIdSchema).min(1);

/** One edit of the step tree. Every edit in Studio and the Builder is one of these (or a Builder edit). */
export const TreeOpSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('move'), ids: Ids, to: DropTargetSchema }),
  z.strictObject({ kind: z.literal('group'), ids: Ids, name: NameSchema.optional() }),
  z.strictObject({ kind: z.literal('ungroup'), id: StepIdSchema }),
  z.strictObject({ kind: z.literal('clone'), ids: Ids }),
  z.strictObject({ kind: z.literal('setDisabled'), ids: Ids, disabled: z.boolean() }),
  z.strictObject({ kind: z.literal('delete'), ids: Ids }),
  z.strictObject({ kind: z.literal('insert'), step: StepSchema, to: DropTargetSchema }),
  z.strictObject({
    kind: z.literal('replace'),
    id: StepIdSchema,
    step: StepSchema,
    /**
     * Properties-form edits: consecutive replaces with the same key (step + field) merge into one
     * undo entry, so typing into a field is undone in one go.
     */
    coalesce: z.string().optional(),
    /** Field label for the undo menu ("Edit Set Values · Name"). */
    field: z.string().optional(),
  }),
  z.strictObject({ kind: z.literal('rename'), id: StepIdSchema, name: z.string() }),
]);
export type TreeOp = z.infer<typeof TreeOpSchema>;

export interface OpResult {
  test: TestCase;
  /** Steps to select after the edit. */
  selection: string[];
  /** Short description for the undo/redo menu, e.g. "Move 2 steps". */
  label: string;
}

interface Located {
  step: Step;
  siblings: Step[];
  index: number;
  /** Containers from the root down to (not including) the step. */
  ancestors: Step[];
}

/** Finds a step with its sibling array and ancestor chain. */
export function locate(steps: Step[], id: string, ancestors: Step[] = []): Located | null {
  for (const [index, step] of steps.entries()) {
    if (step.id === id) return { step, siblings: steps, index, ancestors };
    if (isContainer(step)) {
      const hit = locate(step.steps, id, [...ancestors, step]);
      if (hit) return hit;
    }
  }
  return null;
}

function need(test: TestCase, id: string): Located {
  const hit = locate(test.steps, id);
  if (!hit) throw new Error(`Step ${id} not found`);
  return hit;
}

/** Steps in document (depth-first) order. */
export function flatten(steps: Step[], out: Step[] = []): Step[] {
  for (const s of steps) {
    out.push(s);
    if (isContainer(s)) flatten(s.steps, out);
  }
  return out;
}

/**
 * Normalizes a multi-selection: unknown ids and steps whose ancestor is also selected are dropped
 * (moving a container moves its children); the rest come back in document order.
 */
export function topLevelSelection(test: TestCase, ids: readonly string[]): string[] {
  const want = new Set(ids);
  const out: string[] = [];
  const walk = (steps: Step[]) => {
    for (const s of steps) {
      if (want.has(s.id)) out.push(s.id);
      else if (isContainer(s)) walk(s.steps);
    }
  };
  walk(test.steps);
  return out;
}

export function isDisabled(step: Step): boolean {
  if (isContainer(step)) return step.disabled === true;
  return (step as { options?: { disabled?: boolean } }).options?.disabled === true;
}

/** Returns a copy of the step with its disabled flag set (containers: `disabled`, leaves: `options.disabled`). */
export function withDisabled(step: Step, disabled: boolean): Step {
  if (isContainer(step)) {
    const rest = { ...step };
    delete rest.disabled;
    return disabled ? { ...rest, disabled: true } : rest;
  }
  const options = StepOptionsSchema.parse({
    ...(step as { options?: object }).options,
    disabled,
  });
  return { ...step, options } as Step;
}

/** Whether the subtree holds a UI action that is not already under its own Page Context. */
function needsPage(step: Step): boolean {
  if (step.type === 'ui.action') return true;
  if (step.type === 'group') return step.steps.some(needsPage);
  return false;
}

/** Whether the subtree changes or declares the page (never allowed inside a Page Context). */
function changesPage(step: Step): boolean {
  if (
    step.type === 'ui.pageContext' ||
    step.type === 'ui.navigate' ||
    step.type === 'ui.connect' ||
    step.type === 'ui.window' ||
    step.type === 'ui.closeTabs'
  )
    return true;
  if (step.type === 'group') return step.steps.some(changesPage);
  return false;
}

/** Placement rules for steps whose new ancestors are `ancestors`; returns an error message or null. */
function placementError(steps: Step[], ancestors: Step[]): string | null {
  const inPage = ancestors.some((a) => a.type === 'ui.pageContext');
  if (!inPage && steps.some(needsPage)) return 'UI actions must stay inside a Page Context step';
  if (inPage && steps.some(changesPage))
    return 'Page Context, Navigate, Connect and Window steps cannot go inside a Page Context step';
  return null;
}

/** Ancestors a step placed at `to` would have (throws when the reference is unknown). */
function ancestorsAt(test: TestCase, to: DropTarget): Step[] {
  if (to.refId === null) return [];
  const ref = need(test, to.refId);
  if (to.position === 'inside') {
    if (!isContainer(ref.step))
      throw new Error('Steps can only go inside a Group or Page Context step');
    return [...ref.ancestors, ref.step];
  }
  return ref.ancestors;
}

/**
 * Why `steps` (already in the test when `moving`) cannot be placed at `to`, or null when allowed.
 * Drives both the drop guide in the tree and validation of `move` / `insert`.
 */
export function placementProblem(
  test: TestCase,
  steps: readonly Step[],
  to: DropTarget,
  moving = false,
): string | null {
  if (to.refId !== null) {
    const ref = locate(test.steps, to.refId);
    if (!ref) return `Step ${to.refId} not found`;
    if (to.position === 'inside' && !isContainer(ref.step))
      return 'Steps can only go inside a Group or Page Context step';
    if (moving) {
      const ids = new Set(steps.map((s) => s.id));
      const chain = to.position === 'inside' ? [...ref.ancestors, ref.step] : ref.ancestors;
      if (chain.some((a) => ids.has(a.id))) return 'A step cannot go inside itself';
    }
  }
  return placementError([...steps], ancestorsAt(test, to));
}

/** Convenience for the tree: can the steps with `ids` be dropped at `to`? */
export function canMove(test: TestCase, ids: readonly string[], to: DropTarget): string | null {
  const sel = topLevelSelection(test, ids);
  if (sel.length === 0) return 'Nothing selected';
  return placementProblem(
    test,
    sel.map((id) => need(test, id).step),
    to,
    true,
  );
}

/** A step id not in `used` (which is updated). */
export function freshId(used: Set<string>, rand: () => number = Math.random): string {
  for (;;) {
    const id = `s_${Math.floor(rand() * 0x1000000)
      .toString(16)
      .padStart(4, '0')}`;
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

/** Gives every step in the subtrees a fresh id not in `used` (which is updated). */
export function reId(steps: Step[], used: Set<string>, rand: () => number = Math.random): Step[] {
  return steps.map((s) => {
    const copy = { ...structuredClone(s), id: freshId(used, rand) } as Step;
    if (isContainer(copy)) copy.steps = reId(copy.steps, used, rand);
    return copy;
  });
}

/** A drop position that survives removing the moved steps from the tree. */
type Spot =
  { anchor: string; side: 'before' | 'after' } | { parent: string | null; end: 'start' | 'end' };

function resolveSpot(test: TestCase, to: DropTarget, moving: Set<string>): Spot {
  if (to.refId === null) return { parent: null, end: 'end' };
  if (to.position === 'inside') return { parent: to.refId, end: 'end' };
  if (!moving.has(to.refId)) return { anchor: to.refId, side: to.position };
  // The reference moves too: anchor on the nearest sibling that stays put.
  const ref = need(test, to.refId);
  const parent = ref.ancestors[ref.ancestors.length - 1]?.id ?? null;
  if (to.position === 'before') {
    const stay = ref.siblings.slice(ref.index).find((s) => !moving.has(s.id));
    return stay ? { anchor: stay.id, side: 'before' } : { parent, end: 'end' };
  }
  const stay = ref.siblings
    .slice(0, ref.index + 1)
    .reverse()
    .find((s) => !moving.has(s.id));
  return stay ? { anchor: stay.id, side: 'after' } : { parent, end: 'start' };
}

function placeAt(test: TestCase, spot: Spot, steps: Step[]): void {
  if ('anchor' in spot) {
    const ref = need(test, spot.anchor);
    ref.siblings.splice(spot.side === 'before' ? ref.index : ref.index + 1, 0, ...steps);
    return;
  }
  const list =
    spot.parent === null ? test.steps : (need(test, spot.parent).step as { steps: Step[] }).steps;
  if (spot.end === 'start') list.unshift(...steps);
  else list.push(...steps);
}

const plural = (n: number, what = 'step') => `${n} ${what}${n === 1 ? '' : 's'}`;

function validate(test: TestCase): void {
  const r = TestCaseSchema.safeParse(test);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new Error(`${i?.path.join('.') ?? ''}: ${i?.message ?? 'invalid test'}`);
  }
}

/** Applies one tree operation. Never mutates `test`; throws with a user-facing message when invalid. */
export function applyOp(test: TestCase, op: TreeOp, rand: () => number = Math.random): OpResult {
  const next: TestCase = structuredClone(test);
  switch (op.kind) {
    case 'move': {
      const sel = topLevelSelection(next, op.ids);
      if (sel.length === 0) throw new Error('Nothing selected');
      const moved = sel.map((id) => need(next, id).step);
      const problem = placementProblem(next, moved, op.to, true);
      if (problem) throw new Error(problem);
      const spot = resolveSpot(next, op.to, new Set(sel));
      for (const id of sel) {
        const at = need(next, id);
        at.siblings.splice(at.index, 1);
      }
      placeAt(next, spot, moved);
      // Dropped where it already was: no edit.
      if (JSON.stringify(next.steps) === JSON.stringify(test.steps))
        return { test, selection: sel, label: 'Move' };
      return { test: next, selection: sel, label: `Move ${plural(sel.length)}` };
    }
    case 'group': {
      const sel = topLevelSelection(next, op.ids);
      if (sel.length === 0) throw new Error('Nothing selected');
      const locs = sel.map((id) => need(next, id));
      const siblings = locs[0]?.siblings;
      if (!siblings || locs.some((l) => l.siblings !== siblings))
        throw new Error('Select steps at the same level to group');
      const id = freshId(stepIds(next.steps), rand);
      const first = Math.min(...locs.map((l) => l.index));
      const members = locs.map((l) => l.step);
      for (const l of [...locs].sort((a, b) => b.index - a.index)) siblings.splice(l.index, 1);
      siblings.splice(first, 0, {
        id,
        type: 'group',
        name: op.name ?? 'Group',
        steps: members,
      });
      return { test: next, selection: [id], label: `Group ${plural(sel.length)}` };
    }
    case 'ungroup': {
      const at = need(next, op.id);
      if (at.step.type !== 'group') throw new Error('Only groups can be ungrouped');
      const children = at.step.steps;
      at.siblings.splice(at.index, 1, ...children);
      return { test: next, selection: children.map((c) => c.id), label: 'Ungroup' };
    }
    case 'clone': {
      const sel = topLevelSelection(next, op.ids);
      if (sel.length === 0) throw new Error('Nothing selected');
      const used = stepIds(next.steps);
      const locs = sel.map((id) => need(next, id));
      // Clones of a run of siblings go together after the last selected sibling.
      const byParent = new Map<Step[], Located[]>();
      for (const l of locs) byParent.set(l.siblings, [...(byParent.get(l.siblings) ?? []), l]);
      const selection: string[] = [];
      for (const [siblings, ls] of byParent) {
        const copies = reId(
          ls.map((l) => l.step),
          used,
          rand,
        );
        const last = Math.max(...ls.map((l) => l.index));
        siblings.splice(last + 1, 0, ...copies);
        selection.push(...copies.map((c) => c.id));
      }
      return { test: next, selection, label: `Clone ${plural(sel.length)}` };
    }
    case 'setDisabled': {
      const ids = op.ids.filter((id) => locate(next.steps, id));
      if (ids.length === 0) throw new Error('Nothing selected');
      for (const id of ids) {
        const at = need(next, id);
        at.siblings[at.index] = withDisabled(at.step, op.disabled);
      }
      return {
        test: next,
        selection: ids,
        label: `${op.disabled ? 'Disable' : 'Enable'} ${plural(ids.length)}`,
      };
    }
    case 'delete': {
      const sel = topLevelSelection(next, op.ids);
      if (sel.length === 0) throw new Error('Nothing selected');
      let after: string | null = null;
      for (const id of sel) {
        const at = need(next, id);
        at.siblings.splice(at.index, 1);
        const neighbour = at.siblings[at.index] ?? at.siblings[at.index - 1];
        after = neighbour?.id ?? at.ancestors[at.ancestors.length - 1]?.id ?? null;
      }
      return {
        test: next,
        selection: after && locate(next.steps, after) ? [after] : [],
        label: `Delete ${plural(sel.length)}`,
      };
    }
    case 'insert': {
      const used = stepIds(next.steps);
      const step = structuredClone(op.step);
      // Keep the given ids unless they clash with the test.
      const clash = [...stepIds([step])].some((id) => used.has(id));
      const placed = clash ? (reId([step], used, rand)[0] ?? step) : step;
      const problem = placementProblem(next, [placed], op.to);
      if (problem) throw new Error(problem);
      placeAt(next, resolveSpot(next, op.to, new Set()), [placed]);
      validate(next);
      return { test: next, selection: [placed.id], label: `Add ${describeType(placed.type)}` };
    }
    case 'replace': {
      const at = need(next, op.id);
      const step = { ...structuredClone(op.step), id: op.id } as Step;
      const problem = placementError([step], at.ancestors);
      if (problem) throw new Error(problem);
      at.siblings[at.index] = step;
      validate(next);
      return {
        test: next,
        selection: [op.id],
        label: `Edit ${describeType(step.type)}${op.field ? ` · ${op.field}` : ''}`,
      };
    }
    case 'rename': {
      const at = need(next, op.id);
      const name = op.name.trim();
      if (at.step.type === 'group') {
        if (!name) throw new Error('A group needs a name');
        at.siblings[at.index] = { ...at.step, name };
      } else {
        const rest: Step = { ...at.step };
        delete rest.label;
        at.siblings[at.index] = name ? { ...rest, label: name } : rest;
      }
      return { test: next, selection: [op.id], label: 'Rename' };
    }
  }
}

const TYPE_TITLES: Record<StepType, string> = {
  'ui.pageContext': 'UI Page Context',
  group: 'Group',
  'ui.action': 'UI Action',
  'ui.connect': 'UI Connect',
  'ui.navigate': 'UI Navigate',
  'sf.create': 'Salesforce Create',
  'sf.query': 'Salesforce Query',
  'sf.delete': 'Salesforce Delete',
  setValues: 'Set Values',
  assert: 'Assert',
  sleep: 'Sleep',
  'ui.dialog': 'Handle Dialog',
  waitUntil: 'Wait until',
  'ui.pageMessage': 'Page Message',
  'ui.window': 'UI Window',
  'ui.closeTabs': 'Close Console Tabs',
};

export function describeType(type: StepType): string {
  return TYPE_TITLES[type];
}

/**
 * Field drop (Metadata Explorer → step tree): where a `ui.action` on `object`'s field goes for a
 * drop on `to`. It must land inside a UI Page Context for the same object: a drop on such a
 * container (any position) goes inside it at the end; a drop on a step inside one stays where it
 * is. Anything else is refused with the reason shown on the drop guide.
 */
export function fieldDropTarget(
  test: TestCase,
  object: string,
  to: DropTarget,
): { to: DropTarget } | { problem: string } {
  const want = `Drop ${object} fields into a ${object} UI Page Context`;
  if (to.refId === null) return { problem: want };
  const ref = locate(test.steps, to.refId);
  if (!ref) return { problem: want };
  const chain = [...ref.ancestors, ref.step];
  const pc = [...chain].reverse().find((s) => s.type === 'ui.pageContext');
  if (!pc || pc.type !== 'ui.pageContext') return { problem: want };
  if ((pc.page.object ?? '').toLowerCase() !== object.toLowerCase())
    return { problem: `${want} (this one is for ${pc.page.object ?? pc.page.kind})` };
  if (pc === ref.step) return { to: { refId: pc.id, position: 'inside' } };
  return { to };
}

/** Connection and page around an insertion point, for palette defaults. */
export function contextAt(
  test: TestCase,
  to: DropTarget,
): { connection: string; page: PageContext | null } {
  const chain: Step[] = [];
  if (to.refId !== null) {
    const ref = locate(test.steps, to.refId);
    if (ref) chain.push(...ref.ancestors, ref.step);
  }
  const pageStep = [...chain].reverse().find((s) => s.type === 'ui.pageContext');
  const withConn = flatten(test.steps).find(
    (s): s is Step & { connection: string } => 'connection' in s,
  );
  return {
    connection:
      (pageStep && 'connection' in pageStep ? pageStep.connection : undefined) ??
      withConn?.connection ??
      'Default',
    page: pageStep?.type === 'ui.pageContext' ? pageStep.page : null,
  };
}

/** A new step of `type` with placeholder values (edited afterwards in the step YAML editor). */
export function defaultStep(
  type: StepType,
  ctx: { id: string; connection: string; page?: PageContext | null },
): Step {
  const { id, connection } = ctx;
  const input: Record<StepType, object> = {
    group: { name: 'Group', steps: [] },
    'ui.pageContext': {
      connection,
      page: ctx.page ?? { kind: 'sfRecord', object: 'Account', mode: 'view' },
      steps: [],
    },
    'ui.action': {
      target: { kind: 'sfButton', name: 'Save' },
      interaction: 'click',
    },
    'ui.connect': { connection },
    'ui.navigate': {
      connection,
      to: { kind: 'objectHome', object: ctx.page?.object ?? 'Account' },
    },
    'sf.create': { connection, object: 'Account', fields: { Name: 'Test {UniqueId()}' } },
    'sf.query': {
      connection,
      soql: 'SELECT Id, Name FROM Account LIMIT 1',
      options: { saveTo: 'rows' },
    },
    'sf.delete': { connection, object: 'Account', ids: '{LastRecordId}' },
    setValues: { values: [{ name: 'myVariable', expr: '' }] },
    assert: { actual: '{myVariable}', op: 'equals', expected: '' },
    sleep: { ms: 1000 },
    'ui.dialog': { response: 'accept' },
    waitUntil: { condition: '{myVariable}', attempts: 10, intervalMs: 1000 },
    'ui.pageMessage': { source: 'toast', op: 'contains', expected: 'was created' },
    'ui.window': { action: 'newest' },
    'ui.closeTabs': { connection, scope: 'all' },
  };
  return StepSchema.parse({ id, type, ...input[type] });
}
