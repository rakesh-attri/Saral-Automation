import type { AssertOp, FrameScope, Interaction, PageContext, Target } from '@saral/model';
import type { DraftStep, DraftTarget, ValueType } from '@saral/recorder';

/** Interactions that take a value input. */
export const VALUE_INTERACTIONS: Interaction[] = [
  'set',
  'selectByPosition',
  'select',
  'deselect',
  'upload',
];

/** Interaction list for the Builder's "Action" section, filtered by target (spec §6.3 ③). */
export function interactionsFor(
  target: DraftTarget,
  valueType: ValueType,
  editable: boolean,
): Interaction[] {
  const common: Interaction[] = ['read', 'assert', 'readAttribute', 'assertState', 'hover'];
  switch (target.kind) {
    case 'sfField': {
      const out: Interaction[] = [];
      if (editable) {
        if (valueType === 'list') out.push('select', 'deselect');
        else out.push('set');
        if (valueType === 'picklist') out.push('selectByPosition');
        out.push('clear');
      }
      return [...out, ...common, 'click', 'doubleClick', 'rightClick'];
    }
    case 'sfButton':
    case 'sfAction':
    case 'sfTab':
      return ['click', 'clickAndConfirm', 'clickAndCancel', 'doubleClick', 'rightClick', ...common];
    case 'sfRelatedList':
      return ['click', 'read', 'assert', 'assertState', 'hover'];
    default:
      return ['click', 'doubleClick', 'rightClick', 'hover', 'dragTo', 'upload', ...common];
  }
}

/** Whether the field can be set in this page context. */
export function isEditable(draft: Pick<DraftStep, 'field' | 'pageContext'>): boolean {
  const f = draft.field;
  const mode = draft.pageContext.mode;
  if (mode !== 'new' && mode !== 'edit' && mode !== 'clone') return false;
  if (!f) return true;
  if (f.calculated) return false;
  return mode === 'new' ? f.createable : f.updateable;
}

/** What the side panel edits on top of the draft. */
export interface BuilderEdits {
  pageContext: PageContext;
  /** Force a new Page Context wrapper instead of reusing the current one. */
  wrap: boolean;
  target: Target;
  /** Frame scope the element was captured in; null = top page. */
  frame: FrameScope | null;
  interaction: Interaction;
  valueType: ValueType;
  value: string;
  assertOp: AssertOp;
  expected: string;
  /** Compare operators modifiers: text operators ignore case; numbers read in this locale. */
  assertIgnoreCase: boolean;
  /** Empty = default (`en-US`). */
  assertLocale: string;
  attribute: string;
  menuItem: string;
  flags: { leaveField: boolean; pressEnter: boolean; typeSlowly: boolean; clearBeforeSet: boolean };
  waits: {
    before: 'auto' | 'none';
    after: 'auto' | 'none' | 'pageLoad' | 'sleep';
    timeoutMs: number;
    waitForRefresh: boolean;
    sleepMs: number;
  };
  options: {
    screenshot: 'never' | 'onFailure' | 'always' | 'beforeAfter';
    continueOnFail: boolean;
    retries: 'inherit' | number;
    disabled: boolean;
    description: string;
    tags: string;
    saveTo: string;
    scrollIntoView: boolean;
    highlight: boolean;
  };
}

/** Initial edits for a fresh draft; `null` when the target is unknown (page objects come in M10). */
export function editsFromDraft(d: DraftStep): BuilderEdits | null {
  if (d.target.kind === 'unknown') return null;
  return {
    pageContext: d.pageContext,
    wrap: false,
    target: d.target,
    frame: d.frame,
    interaction: d.interaction,
    valueType: d.valueType,
    value: d.interaction === 'assert' ? '' : (d.value ?? ''),
    assertOp: 'equals',
    expected: d.interaction === 'assert' ? (d.value ?? '') : '',
    assertIgnoreCase: false,
    assertLocale: '',
    attribute: 'visible',
    menuItem: '',
    flags: { leaveField: false, pressEnter: false, typeSlowly: false, clearBeforeSet: false },
    waits: {
      before: 'auto',
      after: 'auto',
      timeoutMs: 30000,
      waitForRefresh: false,
      sleepMs: 1000,
    },
    options: {
      screenshot: 'onFailure',
      continueOnFail: false,
      retries: 'inherit',
      disabled: false,
      description: '',
      tags: '',
      saveTo: '',
      scrollIntoView: true,
      highlight: false,
    },
  };
}

/**
 * Builds the `ui.action` step input (validated and defaulted by `UiActionStepSchema` in main).
 * Only semantic data goes in — never selectors.
 */
export function stepFromEdits(e: BuilderEdits): Record<string, unknown> {
  const step: Record<string, unknown> = {
    id: 's_new',
    type: 'ui.action',
    target: e.target,
    interaction: e.interaction,
  };
  if (e.frame) step['frame'] = e.frame;
  if (VALUE_INTERACTIONS.includes(e.interaction))
    step['value'] = {
      type: e.interaction === 'selectByPosition' ? 'index' : e.valueType,
      expr: e.value,
    };
  if (e.interaction === 'assert')
    step['assertion'] = {
      op: e.assertOp,
      ...(e.assertOp === 'empty' || e.assertOp === 'notEmpty' ? {} : { expected: e.expected }),
      ...(e.options.saveTo ? { saveTo: e.options.saveTo } : {}),
      ...(e.assertIgnoreCase ? { ignoreCase: true } : {}),
      ...(e.assertLocale.trim() ? { locale: e.assertLocale.trim() } : {}),
    };
  if (e.interaction === 'readAttribute' || e.interaction === 'assertState')
    step['attribute'] = e.attribute;
  if (e.interaction === 'rightClick' && e.menuItem) step['menuItem'] = e.menuItem;
  const f = e.flags;
  if (f.leaveField || f.pressEnter || f.typeSlowly || f.clearBeforeSet) step['flags'] = { ...f };
  const w = e.waits;
  const waits: Record<string, unknown> = {};
  if (w.before !== 'auto') waits['before'] = w.before;
  if (w.after === 'sleep') {
    waits['after'] = 'custom';
    waits['afterCustom'] = { kind: 'sleep', ms: w.sleepMs };
  } else if (w.after === 'pageLoad') {
    waits['after'] = 'custom';
    waits['afterCustom'] = { kind: 'pageLoad' };
  } else if (w.after !== 'auto') waits['after'] = w.after;
  if (w.timeoutMs !== 30000) waits['timeoutMs'] = w.timeoutMs;
  if (w.waitForRefresh) waits['waitForRefresh'] = true;
  if (Object.keys(waits).length) step['waits'] = waits;
  const o = e.options;
  const options: Record<string, unknown> = {};
  if (o.screenshot !== 'onFailure') options['screenshot'] = o.screenshot;
  if (o.continueOnFail) options['continueOnFail'] = true;
  if (o.retries !== 'inherit') options['retries'] = o.retries;
  if (o.disabled) options['disabled'] = true;
  if (o.description.trim()) options['description'] = o.description.trim();
  const tags = o.tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tags.length) options['tags'] = tags;
  if (o.saveTo.trim() && e.interaction !== 'assert') options['saveTo'] = o.saveTo.trim();
  if (!o.scrollIntoView) options['scrollIntoView'] = false;
  if (o.highlight) options['highlight'] = true;
  if (Object.keys(options).length) step['options'] = options;
  return step;
}

/** A field dragged from the Metadata Explorer (Field drop). */
export interface FieldDrop {
  object: string;
  field: string;
  /** Value type from the field's data type (`valueTypeOfField`). */
  valueType: ValueType;
}

/**
 * The `ui.action` a Field drop creates: set the field (semantic target only, no selector), with
 * an empty value to fill in. Read-only fields get a read instead.
 */
export function fieldDropStep(d: FieldDrop, id: string, editable = true): Record<string, unknown> {
  return {
    id,
    type: 'ui.action',
    target: { kind: 'sfField', object: d.object, field: d.field, section: null },
    ...(editable
      ? { interaction: 'set', value: { type: d.valueType, expr: '' } }
      : { interaction: 'read' }),
  };
}

export { actionValueType, valueTypeOfField, withInteraction, withValueType } from './edit';
