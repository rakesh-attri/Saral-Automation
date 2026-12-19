import { z } from 'zod';
import { NameSchema, StepIdSchema } from './schemas/common';
import {
  StepOptionsSchema,
  StepSchema,
  isContainer,
  isLoop,
  type PageContext,
  type Step,
  type StepType,
} from './schemas/step';
import { TestCaseSchema, TestSettingsSchema, type TestCase } from './schemas/testCase';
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
  /** Test settings form: replaces every test-level field except id, name and steps. */
  z.strictObject({
    kind: z.literal('settings'),
    settings: TestSettingsSchema,
    coalesce: z.string().optional(),
    field: z.string().optional(),
  }),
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
  if (
    step.type === 'ui.action' ||
    step.type === 'ui.fillFields' ||
    step.type === 'ui.checkLayout' ||
    step.type === 'ui.captureLayout'
  )
    return true;
  if (step.type === 'ui.pageContext') return false;
  if (isContainer(step)) return step.steps.some(needsPage);
  return false;
}

/** Whether the subtree changes or declares the page (never allowed inside a Page Context). */
function changesPage(step: Step): boolean {
  if (
    step.type === 'ui.pageContext' ||
    step.type === 'ui.navigate' ||
    step.type === 'ui.connect' ||
    step.type === 'ui.window' ||
    step.type === 'ui.closeTabs' ||
    step.type === 'ui.consoleTab'
  )
    return true;
  if (isContainer(step)) return step.steps.some(changesPage);
  return false;
}

const BRANCH_TYPES = new Set<string>(['elseIf', 'else']);
const CASE_TYPES = new Set<string>(['case', 'defaultCase']);

/** Title of a step type for messages ("Else if"). */
const title = (type: string) => TYPE_TITLES[type as StepType] ?? type;

/**
 * Control-flow placement in one step list: Else if / Else directly after If / Else if; Case and
 * Default case only inside a Switch, which holds nothing else; at most one Default case, last;
 * Finally last and only once. Returns an error message or null.
 */
export function listProblem(list: readonly Step[], parent: Step | null): string | null {
  const inSwitch = parent?.type === 'switch';
  for (const [i, s] of list.entries()) {
    const prev = list[i - 1];
    if (BRANCH_TYPES.has(s.type) && (!prev || (prev.type !== 'if' && prev.type !== 'elseIf')))
      return `${title(s.type)} must directly follow an If or Else if step`;
    if (inSwitch && !CASE_TYPES.has(s.type))
      return 'A Switch step holds only Case and Default case steps';
    if (!inSwitch && CASE_TYPES.has(s.type))
      return `${title(s.type)} steps go inside a Switch step`;
    if (s.type === 'defaultCase' && i !== list.length - 1)
      return 'Default case must be the last step of its Switch';
    if (s.type === 'finally' && i !== list.length - 1)
      return 'Finally must be the last step in its list';
  }
  return null;
}

/** `listProblem` for every list in the test (top level and every container). */
export function controlFlowProblem(
  steps: readonly Step[],
  parent: Step | null = null,
): { stepId: string | null; message: string } | null {
  const own = listProblem(steps, parent);
  if (own) {
    const bad = steps.find((s, i) => listProblem(steps.slice(0, i + 1), parent) !== null) ?? null;
    return { stepId: bad?.id ?? parent?.id ?? null, message: own };
  }
  for (const s of steps)
    if (isContainer(s)) {
      const inner = controlFlowProblem(s.steps, s);
      if (inner) return inner;
    }
  return null;
}

/** Placement rules for steps whose new ancestors are `ancestors`; returns an error message or null. */
function placementError(steps: Step[], ancestors: Step[]): string | null {
  const inPage = ancestors.some((a) => a.type === 'ui.pageContext');
  if (!inPage && steps.some(needsPage)) return 'UI actions must stay inside a Page Context step';
  if (inPage && steps.some(changesPage))
    return 'Page Context, Navigate, Connect and Window steps cannot go inside a Page Context step';
  if (steps.some((s) => flatten([s]).some((x) => x.type === 'break' && !breakHasLoop(s, x)))) {
    if (!ancestors.some(isLoop)) return 'Break only goes inside a For Each or While step';
  }
  return null;
}

/** Whether `brk` (inside `root`) already has a loop between it and `root` (inclusive). */
function breakHasLoop(root: Step, brk: Step): boolean {
  const hit = locate([root], brk.id);
  return !!hit && hit.ancestors.some(isLoop);
}

/** Ancestors a step placed at `to` would have (throws when the reference is unknown). */
function ancestorsAt(test: TestCase, to: DropTarget): Step[] {
  if (to.refId === null) return [];
  const ref = need(test, to.refId);
  if (to.position === 'inside') {
    if (!isContainer(ref.step))
      throw new Error(
        'Steps can only go inside a container step (Group, Page Context, If, For Each…)',
      );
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
      return 'Steps can only go inside a container step (Group, Page Context, If, For Each…)';
    if (moving) {
      const ids = new Set(steps.map((s) => s.id));
      const chain = to.position === 'inside' ? [...ref.ancestors, ref.step] : ref.ancestors;
      if (chain.some((a) => ids.has(a.id))) return 'A step cannot go inside itself';
    }
  }
  const err = placementError([...steps], ancestorsAt(test, to));
  if (err) return err;
  return listProblemAfter(test, steps, to, moving);
}

/** Control-flow order of the target list once `steps` are placed at `to`. */
function listProblemAfter(
  test: TestCase,
  steps: readonly Step[],
  to: DropTarget,
  moving: boolean,
): string | null {
  const ids = new Set(steps.map((s) => s.id));
  const keep = (list: Step[]) => (moving ? list.filter((s) => !ids.has(s.id)) : [...list]);
  let parent: Step | null = null;
  let list: Step[];
  let at: number;
  if (to.refId === null) {
    list = keep(test.steps);
    at = list.length;
  } else {
    const ref = locate(test.steps, to.refId);
    if (!ref) return null;
    if (to.position === 'inside') {
      parent = ref.step;
      list = keep((ref.step as { steps: Step[] }).steps);
      at = list.length;
    } else {
      parent = ref.ancestors[ref.ancestors.length - 1] ?? null;
      list = keep(ref.siblings);
      const i = list.findIndex((s) => s.id === to.refId);
      if (i < 0) return null;
      at = to.position === 'before' ? i : i + 1;
    }
  }
  list.splice(at, 0, ...steps);
  return listProblem(list, parent);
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
    case 'settings': {
      const kept = { id: next.id, name: next.name, steps: next.steps };
      const updated = TestCaseSchema.parse({ ...op.settings, ...kept });
      if (JSON.stringify(updated) === JSON.stringify(test))
        return { test, selection: [], label: 'Edit test settings' };
      return {
        test: updated,
        selection: [],
        label: `Edit test settings${op.field ? ` · ${op.field}` : ''}`,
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
  'ui.pageMessage': 'Check Salesforce message',
  'ui.window': 'UI Window',
  'ui.checkLayout': 'Check Page Layout',
  'ui.captureLayout': 'Capture Page Layout',
  'ui.closeTabs': 'Close Console Tabs',
  'ui.consoleTab': 'Console Tab',
  if: 'If',
  elseIf: 'Else if',
  else: 'Else',
  forEach: 'For Each',
  while: 'While',
  switch: 'Switch',
  case: 'Case',
  defaultCase: 'Default case',
  finally: 'Finally',
  break: 'Break',
  fail: 'Fail',
  callTest: 'Call Test',
  'sf.read': 'Salesforce Read',
  'sf.update': 'Salesforce Update',
  'sf.apexExecute': 'Apex Execute',
  'sf.bulk': 'Bulk Load',
  'sf.convertLead': 'Convert Lead',
  'sf.approval': 'Approval',
  'sf.registerCleanup': 'Register Cleanup',
  'ui.fillFields': 'Fill Fields',
  writeExcel: 'Write Excel',
  readFile: 'Read File',
  listCompare: 'List Compare',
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

/** API steps a dropped field joins (their `fields`). */
const FIELD_STEPS = new Set(['sf.create', 'sf.update', 'sf.read']);

/**
 * Field drop, any step: a drop on a Salesforce Create / Update / Read step for the same object
 * adds the field to it (`addField`); otherwise it is a UI step drop (`fieldDropTarget`).
 */
export function fieldDropAction(
  test: TestCase,
  object: string,
  field: string,
  to: DropTarget,
): { insert: DropTarget } | { addField: string } | { problem: string } {
  const ref = to.refId === null ? null : locate(test.steps, to.refId);
  const s = ref?.step;
  if (s && FIELD_STEPS.has(s.type) && 'object' in s) {
    if (s.object.toLowerCase() !== object.toLowerCase())
      return { problem: `This ${describeType(s.type)} is for ${s.object}, not ${object}` };
    const has =
      s.type === 'sf.read'
        ? s.fields.some((f) => f.toLowerCase() === field.toLowerCase())
        : 'fields' in s &&
          Object.keys(s.fields).some((f) => f.toLowerCase() === field.toLowerCase());
    if (has) return { problem: `${describeType(s.type)} already has ${field}` };
    return { addField: s.id };
  }
  const r = fieldDropTarget(test, object, to);
  return 'problem' in r ? r : { insert: r.to };
}

/** The step with a dropped field added (empty value for Create / Update). */
export function withDroppedField(step: Step, field: string): Step {
  if (step.type === 'sf.read') return { ...step, fields: [...step.fields, field] };
  if (step.type === 'sf.create' || step.type === 'sf.update')
    return { ...step, fields: { ...step.fields, [field]: '' } };
  return step;
}

/** Object drop: a Salesforce Create for the object, at `to` (or why it cannot go there). */
export function objectDropStep(
  test: TestCase,
  object: string,
  to: DropTarget,
  id: string,
): { step: Step } | { problem: string } {
  const { connection } = contextAt(test, to);
  const step = StepSchema.parse({ id, type: 'sf.create', connection, object, fields: {} });
  const problem = placementProblem(test, [step], to);
  return problem ? { problem } : { step };
}

/** Call by drag: a Call Test for `path` with the called test's inputs (empty expressions). */
export function callDropStep(path: string, called: TestCase | null, id: string): Step {
  const inputs = Object.fromEntries(Object.keys(called?.inputs ?? {}).map((k) => [k, '']));
  const outputs = Object.fromEntries((called?.outputs ?? []).map((k) => [k, k]));
  return StepSchema.parse({ id, type: 'callTest', test: path, inputs, outputs });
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
    'ui.checkLayout': { source: 'metadata' },
    'ui.captureLayout': { file: `layouts/${ctx.page?.object ?? 'Account'}.layout.yaml` },
    'ui.closeTabs': { connection, scope: 'all' },
    'ui.consoleTab': { connection, action: 'switch', tab: 'Home' },
    if: { condition: '{myVariable}', steps: [] },
    elseIf: { condition: '{myVariable}', steps: [] },
    else: { steps: [] },
    forEach: { over: { kind: 'list', expr: '{rows}' }, as: 'Item', steps: [] },
    while: { condition: '{myVariable}', maxIterations: 100, steps: [] },
    switch: { value: '{myVariable}', steps: [] },
    case: { values: ['value'], steps: [] },
    defaultCase: { steps: [] },
    finally: { steps: [] },
    break: {},
    fail: { message: 'Failed: {myVariable}' },
    callTest: { test: 'tests/reusable/MyReusable.test.yaml', inputs: {}, outputs: {} },
    'sf.read': { connection, object: 'Account', recordId: '{LastRecordId}', fields: ['Name'] },
    'sf.update': {
      connection,
      object: 'Account',
      recordId: '{LastRecordId}',
      fields: { Name: '' },
    },
    'sf.apexExecute': { connection, code: "System.debug('hello');" },
    'sf.bulk': { connection, object: 'Account', operation: 'insert', records: '{rows}' },
    'sf.convertLead': { connection, leadId: '{LastRecordId}' },
    'sf.approval': { connection, action: 'submit', recordId: '{LastRecordId}' },
    'sf.registerCleanup': { connection, ids: '{RecordId}' },
    'ui.fillFields': { row: '{DataRow}' },
    writeExcel: { file: 'results/output.xlsx', sheet: 'Sheet1', rows: '{rows}', mode: 'append' },
    readFile: { source: 'data/notes.txt', options: { saveTo: 'text' } },
    listCompare: { expected: '{expectedRows}', actual: '{rows}', mode: 'match' },
  };
  return StepSchema.parse({ id, type, ...input[type] });
}
