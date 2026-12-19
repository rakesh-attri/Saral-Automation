import type { ControlContainer, ControlRole } from '@saral/model';
import type { QuickAddOffer, QuickInteraction } from './capture';

const CONTAINER_WORD: Record<ControlContainer['kind'], string> = {
  modal: 'dialog',
  errorDialog: 'error dialog',
  toast: 'toast',
  card: 'card',
  section: 'section',
};

/** `Saral Tasks card`, `New Lead dialog`, `Error dialog` (M12a-5). */
export function containerTitle(c: ControlContainer | undefined | null): string | null {
  if (!c) return null;
  const word = CONTAINER_WORD[c.kind];
  return c.label ? `${c.label} ${word}` : word.charAt(0).toUpperCase() + word.slice(1);
}

/** Roles that take a typed value: Set value… fills them (M12a-5). */
export const VALUE_ROLES: readonly ControlRole[] = ['textbox', 'searchbox', 'combobox'];
/** Roles that hold a checked state. */
export const CHECK_ROLES: readonly ControlRole[] = ['checkbox', 'switch', 'radio'];
import type { DraftStep, DraftTarget } from './interpret';

/** Short name of a target for the capture badge, the popover and markers: `Last Name`, `Save`. */
export function targetTitle(t: DraftTarget, fieldLabel?: string | null): string {
  switch (t.kind) {
    case 'sfField':
      if (t.area === 'header') return `${t.object} header · ${fieldLabel ?? t.field}`;
      if (t.area === 'highlights') return `${t.object} highlights · ${fieldLabel ?? t.field}`;
      return fieldLabel ?? t.field;
    case 'smart':
      return t.name;
    case 'sfControl': {
      const where = containerTitle(t.within);
      return where ? `${where} · ${t.name}` : t.name;
    }
    case 'sfPath':
      return t.stage ? `${t.object} path · ${t.stage}` : `${t.object} path · current stage`;
    case 'sfButton':
    case 'sfAction':
    case 'sfTab':
      return t.name;
    case 'sfRelatedList':
      return `${t.relationship} related list`;
    case 'sfListView':
      return `${t.object} list view`;
    case 'poField':
      return 'element' in t.pageObject && t.pageObject.element
        ? String(t.pageObject.element)
        : 'Page object element';
    case 'unknown':
      return t.description;
  }
}

/** Variables a suggestion never offers: they hold ids and rows, not values a user typed. */
const SYSTEM_VARIABLES = new Set(['LastRecordId', 'RecordId', 'DataRow', 'DataRowNumber']);

/**
 * Variable suggestion (M12a-5): the variable whose value is `value` (text compared after
 * trimming; a value an earlier step set or a test parameter), so an assert or set uses
 * `{LeadName}` instead of a literal. Null when none or the value is too short to mean anything.
 */
export function suggestVariable(
  value: string | null | undefined,
  vars: readonly { name: string; value: unknown }[],
): string | null {
  const v = (value ?? '').trim();
  if (v.length < 2) return null;
  for (const x of vars) {
    if (SYSTEM_VARIABLES.has(x.name) || !/^[A-Za-z_]\w*$/.test(x.name)) continue;
    const val = typeof x.value === 'string' || typeof x.value === 'number' ? String(x.value) : null;
    if (val !== null && val.trim() === v) return x.name;
  }
  return null;
}

/** The drafted element's title (field label from metadata when known). */
export const draftTitle = (d: Pick<DraftStep, 'target' | 'field'>): string =>
  targetTitle(d.target, d.field?.label ?? null);

const WORD: Partial<Record<string, string>> = {
  set: 'Set',
  select: 'Select',
  clear: 'Clear',
  read: 'Read',
  assert: 'Assert',
  click: 'Click',
};

/** Capture badge text: `Last Name · Set`. */
export function badgeText(d: Pick<DraftStep, 'target' | 'field' | 'interaction'>): string {
  const word = WORD[d.interaction] ?? d.interaction;
  return `${draftTitle(d)} · ${word}`;
}

/**
 * What the Quick add popover offers for a draft; null when the draft needs the step card
 * (an element with no Salesforce match, or a table row).
 */
export function quickOffer(d: DraftStep, id: string): QuickAddOffer | null {
  const offer = baseOffer(d, id);
  if (!offer || !d.suggestedVariable) return offer;
  const ref = `{${d.suggestedVariable}}`;
  return { ...offer, value: ref, suggestion: d.suggestedVariable };
}

function baseOffer(d: DraftStep, id: string): QuickAddOffer | null {
  if (d.target.kind === 'unknown' || d.row) return null;
  const field = d.target.kind === 'sfField' || d.target.kind === 'poField';
  const fill: QuickInteraction = d.valueType === 'list' ? 'select' : 'set';
  // Record header, highlights fields and the path show values: assert or click, never set.
  const shown =
    (d.target.kind === 'sfField' && d.target.area !== undefined && d.target.area !== 'form') ||
    d.target.kind === 'sfPath';
  if (shown) {
    const assertable = d.target.kind !== 'sfPath' || !d.target.stage;
    const interactions: QuickInteraction[] = assertable ? ['assert', 'click'] : ['click'];
    const current = d.value ?? '';
    return {
      id,
      title: draftTitle(d),
      interactions,
      interaction: assertable && d.action !== 'clickElement' ? 'assert' : 'click',
      input: 'text',
      options: [],
      value: current,
      current,
    };
  }
  // Salesforce controls: inputs take a value, checkboxes a checked state, the rest a click.
  if (d.target.kind === 'sfControl' || d.target.kind === 'smart') {
    const t = d.target;
    const role =
      t.kind === 'sfControl' ? t.role : (t.locators.find((l) => l.kind === 'role')?.role ?? null);
    const valued =
      (role !== null && (VALUE_ROLES.includes(role) || CHECK_ROLES.includes(role))) ||
      (t.kind === 'smart' && d.interaction === 'set');
    const interactions: QuickInteraction[] = valued
      ? ['set', 'assert', 'click']
      : ['click', 'assert'];
    const interaction: QuickInteraction =
      d.action === 'addAssertion'
        ? 'assert'
        : d.action === 'setValue' && valued
          ? 'set'
          : d.action === 'clickElement' || !valued
            ? 'click'
            : 'set';
    const current = d.value ?? '';
    return {
      id,
      title: draftTitle(d),
      interactions,
      interaction,
      input: (role && CHECK_ROLES.includes(role)) || d.valueType === 'boolean' ? 'boolean' : 'text',
      options: [],
      value: current,
      current,
    };
  }
  const interactions: QuickInteraction[] = field ? [fill, 'assert', 'click'] : ['click'];
  const interaction: QuickInteraction =
    d.action === 'addAssertion' && field
      ? 'assert'
      : d.action === 'clickElement' || !field
        ? 'click'
        : fill;
  const input: QuickAddOffer['input'] =
    d.valueType === 'picklist' ||
    d.valueType === 'boolean' ||
    d.valueType === 'date' ||
    d.valueType === 'number'
      ? d.valueType
      : 'text';
  const current = d.value ?? '';
  return {
    id,
    title: draftTitle(d),
    interactions,
    interaction,
    input,
    options: input === 'picklist' ? d.picklistValues : [],
    value: current,
    current,
  };
}
