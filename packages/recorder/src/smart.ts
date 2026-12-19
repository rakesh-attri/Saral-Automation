import {
  ControlRoleSchema,
  type ControlRole,
  type PageContext,
  type SmartLocator,
  type SmartScope,
} from '@saral/model';
import type { RawCapture } from './capture';

/**
 * Smart locator candidates (tier 3, M12a-5): what a user or a screen reader names the element
 * by, best first — role + accessible name, its label, a stable `data-*` / `aria-label` / `name` /
 * `title` / `placeholder` attribute, its own short text. Never a record id, a generated id, a
 * position, or a value of the record on the page (those change with the data).
 */

/** Salesforce record id: 15 or 18 characters, a 3-character key prefix, then a digit. */
const RECORD_ID = /\b[a-zA-Z0-9]{3}[0-9][a-zA-Z0-9]{11}(?:[a-zA-Z0-9]{3})?\b/;
/** Ids frameworks generate per render (`input-42`, `ext-gen123`, `j_id0:j_id1`). */
const GENERATED = /(^|[-_:])\d{2,}($|[-_:])|^(ext-gen|j_id|ember|input-|combobox-|lgt-)|\d{4,}/i;
/** Attributes that carry render ids, record ids or state, never names. */
const NOISY_ATTR =
  /^data-(aura|data-rendering|proxy-id|row-key|record|recordid|record-id|target-reveals|interactive|rendering|key|index|row|col|position|aura-rendered-by|aura-class|value|ltngout|navigation|refid|id-[a-z]*uid)/;
const STABLE_ATTRS = ['aria-label', 'name', 'title', 'placeholder'];

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Whether a value changes from record to record or render to render. */
export function isUnstable(value: string, recordValues: readonly string[]): boolean {
  const v = clean(value);
  if (!v || v.length > 80) return true;
  if (RECORD_ID.test(v) || GENERATED.test(v)) return true;
  // Mostly digits: counts, dates, amounts.
  if ((v.match(/\d/g)?.length ?? 0) > v.length / 2) return true;
  const low = v.toLowerCase();
  return recordValues.some((r) => clean(r).toLowerCase() === low);
}

/** Ranked, de-duplicated candidates for the captured element (before the live uniqueness check). */
export function smartCandidates(c: RawCapture): SmartLocator[] {
  const out: SmartLocator[] = [];
  // The value typed into an input changes with the data; a button's "value" is its own text.
  const typed = /^(input|textarea|select)$/.test(c.tag) ? clean(c.value) : '';
  const bad = (v: string) => isUnstable(v, c.recordValues) || (!!typed && clean(v) === typed);
  const add = (l: SmartLocator) => {
    if (!out.some((x) => JSON.stringify(x) === JSON.stringify(l))) out.push(l);
  };
  const role = c.control ? ControlRoleSchema.safeParse(c.control.role) : null;
  if (role?.success && c.control && !bad(c.control.name))
    add({ kind: 'role', role: role.data, name: clean(c.control.name) });
  if (c.label && !bad(c.label) && /^(input|textarea|select)$/.test(c.tag))
    add({ kind: 'label', value: clean(c.label) });
  // Stable attributes of the element, then of its nearest ancestors (a slotted button's host).
  for (const attrs of [c.attrs, ...c.path.slice(1, 3).map((p) => p.attrs)]) {
    for (const [name, value] of Object.entries(attrs))
      if (/^data-[a-z0-9-]+$/.test(name) && !NOISY_ATTR.test(name) && !bad(value))
        add({ kind: 'attr', name, value });
    for (const name of STABLE_ATTRS) {
      const value = attrs[name];
      if (value && !bad(value)) add({ kind: 'attr', name, value });
    }
    if (out.length >= 6) break;
  }
  const text = clean(c.text);
  if (text && text.length <= 60 && !bad(text) && !/^(input|textarea|select)$/.test(c.tag))
    add({ kind: 'text', value: text });
  return out;
}

/** Where the element's Smart locator looks: its labelled container, else its custom component. */
export function smartScopeOf(c: RawCapture): SmartScope | undefined {
  const k = c.container;
  if (k && (k.kind === 'errorDialog' || k.kind === 'toast')) return { kind: k.kind };
  if (k?.label && !isUnstable(k.label, c.recordValues)) return { kind: k.kind, label: k.label };
  if (c.customHost) return { kind: 'component', label: c.customHost };
  return undefined;
}

const SCOPE_WORD: Record<SmartScope['kind'], string> = {
  modal: 'dialog',
  errorDialog: 'error dialog',
  toast: 'toast',
  card: 'card',
  section: 'section',
  component: 'component',
};

/**
 * Auto name of the element: where it is and what it is called — `Saral Tasks card · Add task`,
 * `Lead page · Print`. Shown in the step tree and used for Save to page object.
 */
export function smartName(
  c: RawCapture,
  within: SmartScope | undefined,
  locators: readonly SmartLocator[],
  page: PageContext,
): string {
  const first = locators[0];
  const what =
    first?.kind === 'role'
      ? first.name
      : first?.kind === 'attr' || first?.kind === 'label' || first?.kind === 'text'
        ? first.value
        : clean(c.text) || c.tag;
  const where = within
    ? within.label
      ? `${within.label} ${SCOPE_WORD[within.kind]}`
      : SCOPE_WORD[within.kind].charAt(0).toUpperCase() + SCOPE_WORD[within.kind].slice(1)
    : `${page.object ?? page.page ?? /\/apex\/(\w+)/.exec(c.frameUrl)?.[1] ?? 'Page'} page`;
  return `${where} · ${what}`.slice(0, 120);
}

const ROLE_SUFFIX: Partial<Record<ControlRole, string>> = {
  button: 'Button',
  link: 'Link',
  textbox: 'Input',
  searchbox: 'Search',
  combobox: 'Picklist',
  checkbox: 'Checkbox',
  tab: 'Tab',
  menuitem: 'MenuItem',
};

/**
 * Suggested page-object element name for Save to page object: the auto name's last part,
 * camel-cased, with the role (`Saral Tasks card · Add task` + button → `addTaskButton`).
 */
export function smartElementName(name: string, role: ControlRole | null): string {
  const what = name.split(' · ').pop() ?? name;
  const words = what
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  let out = words
    .map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()))
    .join('');
  const suffix = role ? ROLE_SUFFIX[role] : undefined;
  if (suffix && !out.toLowerCase().endsWith(suffix.toLowerCase())) out += suffix;
  return /^[A-Za-z]/.test(out) ? out : `element${out}`;
}

/** The role the element answers to (checkbox, textbox…), from the capture. */
export function smartRole(c: RawCapture): ControlRole | null {
  const r = c.control ? ControlRoleSchema.safeParse(c.control.role) : null;
  return r?.success ? r.data : null;
}
