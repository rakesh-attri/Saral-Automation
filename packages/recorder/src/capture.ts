import { z } from 'zod';

/**
 * What the user chose in the recorder's right-click menu, or `click` for a left-click on a button
 * recorded while "Record clicks" is on.
 */
export const CaptureActionSchema = z.enum([
  'addStep',
  'addAssertion',
  'checkLayout',
  'refreshLocators',
  'inspect',
  'click',
  /** Quick add: *Set value…* (M12a-2). */
  'setValue',
  /** Quick add: *Click* (M12a-2). */
  'clickElement',
]);
export type CaptureAction = z.infer<typeof CaptureActionSchema>;
/** Right-click menu actions. */
export type MenuAction = Exclude<CaptureAction, 'click'>;

/** Menu actions that open the Quick add popover in the page instead of the step card. */
export const QUICK_ACTIONS: readonly CaptureAction[] = ['setValue', 'addAssertion', 'clickElement'];
export const isQuickAction = (a: CaptureAction): boolean => QUICK_ACTIONS.includes(a);

/** Interactions the Quick add popover offers. */
export const QuickInteractionSchema = z.enum(['set', 'select', 'assert', 'click']);
export type QuickInteraction = z.infer<typeof QuickInteractionSchema>;

/** What the host sends to the page to open the Quick add popover next to the captured element. */
export interface QuickAddOffer {
  /** Answer id: the popover sends it back with the user's choice. */
  id: string;
  /** `Last Name`, `Save`… */
  title: string;
  interactions: QuickInteraction[];
  interaction: QuickInteraction;
  /** Input shown for a value: picklist → list, boolean → checkbox, date → date, else text. */
  input: 'text' | 'picklist' | 'boolean' | 'date' | 'number';
  /** Picklist labels (empty for other inputs). */
  options: string[];
  /** Value to start from: the drafted value, or the current value for an assert. */
  value: string;
  /** Current value of the element when it was captured (Assert value… starts from it). */
  current: string;
  /**
   * Variable suggestion (M12a-5): a variable whose value is the current value; the popover
   * starts from `{Name}` instead of the text, with a way back to the text.
   */
  suggestion?: string;
}

/** The popover's answer, through the `__saralQuickAdd` binding. */
export const QuickAddRequestSchema = z.strictObject({
  id: z.string().min(1).max(100),
  interaction: QuickInteractionSchema,
  value: z.string().max(10_000),
  /** *More options*: open the step in the step card instead of saving it. */
  more: z.boolean(),
});
export type QuickAddRequest = z.infer<typeof QuickAddRequestSchema>;

/** What the page shows after a Quick add: passed (true), failed (false) or nothing run (null). */
export interface QuickAddAnswer {
  ok: boolean | null;
  message: string;
}

/** One Recording marker: the element's locator is resolved by the host. */
export interface MarkerInfo {
  n: number;
  title: string;
  /** Flash a check mark (passed) or a cross (failed) on this marker. */
  flash?: 'ok' | 'fail';
}

/** Recorder switches, read by every new document through the `__saralState` binding. */
export interface RecorderState {
  enabled: boolean;
  recordClicks: boolean;
  /** The Engine is running steps in this browser (its clicks do not close the Recorder's UI). */
  driving?: boolean;
}

const AncestorSchema = z.strictObject({
  tag: z.string(),
  attrs: z.record(z.string(), z.string()),
});

/**
 * Raw capture sent by the in-page recorder through the `__saralCapture` binding. Plain facts about
 * the element; the interpreter turns it into a semantic draft step. Never persisted as-is.
 */
export const RawCaptureSchema = z.strictObject({
  action: CaptureActionSchema,
  url: z.string(),
  frameUrl: z.string(),
  tag: z.string(),
  attrs: z.record(z.string(), z.string()),
  text: z.string(),
  /** Composed path from the element up to the document (crosses shadow roots), max 25 entries. */
  path: z.array(AncestorSchema),
  /** Custom-element (LWC/Aura) host tags on the path, innermost first. */
  hosts: z.array(z.string()),
  /** `sfdc:RecordField.Obj.Field` / `sfdc:StandardButton.Obj.Name`… found on the path or inside its layout item. */
  selectionName: z.string().nullable(),
  /** `field-name` / `data-field-name` on the path. */
  fieldName: z.string().nullable(),
  /** Label of the enclosing layout item (or the control's own label). */
  label: z.string().nullable(),
  /** Compound sub-field key (`data-field` on the path: lastName, street…). */
  subField: z.string().nullable(),
  /** Current value of the control, if any. */
  value: z.string().nullable(),
  button: z
    .strictObject({
      name: z.string().nullable(),
      label: z.string(),
      area: z.enum(['header', 'modalFooter', 'form', 'other']),
    })
    .nullable(),
  relatedList: z
    .strictObject({
      title: z.string(),
      /** Relationship API name from the View All link (`Contacts`). */
      relationship: z.string().nullable().default(null),
    })
    .nullable(),
  /** Row Scope: the clicked table row (or related-list tile): column labels, cell texts, column. */
  row: z
    .strictObject({
      columns: z.array(z.string()),
      cells: z.array(z.string()),
      /** Index of the clicked cell; -1 = not in a cell. */
      column: z.number().int(),
      tiles: z.boolean(),
    })
    .nullable()
    .default(null),
  modal: z.strictObject({ title: z.string() }).nullable(),
  /** Inside a list / related-list table row. */
  inTableRow: z.boolean(),
  /** Text of the toast the element is in (M12a-3): drafted as a Page Message check. */
  toast: z.string().nullable().default(null),
  /** Item of the app's navigation bar (M12a-3): drafted as a UI Navigate. */
  navItem: z.strictObject({ label: z.string(), href: z.string() }).nullable().default(null),
  /**
   * Part of a record page the element is in (M12a-5): the Record header title, a Highlights
   * field (its label), a Path stage (its name; `value` is the current stage), a tab or a related
   * list's header. `value` is the text the header, highlights field or path shows.
   */
  /**
   * Role and accessible name of the element (or the nearest interactive element around it), as
   * a screen reader would announce it (M12a-5). Null when it has neither.
   */
  control: z.strictObject({ role: z.string(), name: z.string() }).nullable().default(null),
  /**
   * Nearest labelled container (M12a-5): an open modal, the "We hit a snag" error dialog, a
   * toast, a card (title) or a form section (heading).
   */
  container: z
    .strictObject({
      kind: z.enum(['modal', 'errorDialog', 'toast', 'card', 'section']),
      label: z.string().nullable(),
    })
    .nullable()
    .default(null),
  /** Text of the Salesforce error the element is in (error dialog, page error box; M12a-5). */
  pageError: z.string().nullable().default(null),
  /**
   * Custom component host on the path (a `c-` or namespaced LWC / Aura tag), innermost; such
   * elements get a Smart locator, not a Salesforce control (M12a-5).
   */
  customHost: z.string().nullable().default(null),
  /**
   * Values of the record shown on the page (header title, highlights fields, form field
   * values): a Smart locator never uses them, since they change with the record (M12a-5).
   */
  recordValues: z.array(z.string()).max(200).default([]),
  region: z
    .strictObject({
      kind: z.enum(['header', 'highlights', 'path', 'tab', 'relatedListHeader']),
      label: z.string().nullable(),
      value: z.string().nullable(),
    })
    .nullable()
    .default(null),
});
export type RawCapture = z.infer<typeof RawCaptureSchema>;
