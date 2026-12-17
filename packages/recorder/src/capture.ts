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
]);
export type CaptureAction = z.infer<typeof CaptureActionSchema>;
/** Right-click menu actions. */
export type MenuAction = Exclude<CaptureAction, 'click'>;

/** Recorder switches, read by every new document through the `__saralState` binding. */
export interface RecorderState {
  enabled: boolean;
  recordClicks: boolean;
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
});
export type RawCapture = z.infer<typeof RawCaptureSchema>;
