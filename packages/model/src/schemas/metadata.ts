import { z } from 'zod';

/**
 * Normalized org metadata as stored in the per-org SQLite cache.
 * Shapes are our own; they are built from REST / UI API / Tooling responses in packages/metadata.
 */

export const LayoutModeSchema = z.enum(['Create', 'Edit', 'View']);
export type LayoutMode = z.infer<typeof LayoutModeSchema>;

/** The org's "Master" record type id; used when an object has no other record types. */
export const MASTER_RECORD_TYPE_ID = '012000000000000AAA';

export const ObjectSummarySchema = z.strictObject({
  apiName: z.string(),
  label: z.string(),
  labelPlural: z.string(),
  keyPrefix: z.string().nullable(),
  custom: z.boolean(),
  layoutable: z.boolean(),
  queryable: z.boolean(),
});
export type ObjectSummary = z.infer<typeof ObjectSummarySchema>;

export const FieldMetaSchema = z.strictObject({
  apiName: z.string(),
  label: z.string(),
  dataType: z.string(),
  length: z.number().nullable(),
  precision: z.number().nullable(),
  scale: z.number().nullable(),
  required: z.boolean(),
  createable: z.boolean(),
  updateable: z.boolean(),
  calculated: z.boolean(),
  custom: z.boolean(),
  nameField: z.boolean(),
  /** Lookup targets (object API names); empty for non-reference fields. */
  referenceTo: z.array(z.string()),
  relationshipName: z.string().nullable(),
  controllerName: z.string().nullable(),
  inlineHelpText: z.string().nullable(),
  /** Part of a compound field (Name, Address): the compound field's API name. */
  compoundFieldName: z.string().nullable().optional(),
});
export type FieldMeta = z.infer<typeof FieldMetaSchema>;

export const RecordTypeMetaSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  master: z.boolean(),
  available: z.boolean(),
  defaultForUser: z.boolean(),
});
export type RecordTypeMeta = z.infer<typeof RecordTypeMetaSchema>;

export const ObjectMetaSchema = z.strictObject({
  apiName: z.string(),
  label: z.string(),
  labelPlural: z.string(),
  keyPrefix: z.string().nullable(),
  custom: z.boolean(),
  createable: z.boolean(),
  updateable: z.boolean(),
  nameFields: z.array(z.string()),
  defaultRecordTypeId: z.string().nullable(),
  fields: z.array(FieldMetaSchema),
  recordTypes: z.array(RecordTypeMetaSchema),
  /** From the object-info ETag / lastModified; used by "Refresh changed". */
  eTag: z.string().nullable(),
});
export type ObjectMeta = z.infer<typeof ObjectMetaSchema>;

export const PicklistValueSchema = z.strictObject({
  value: z.string(),
  label: z.string(),
  /** Indices into the controlling field's values (dependent picklists). */
  validFor: z.array(z.number()),
});
export const PicklistMetaSchema = z.strictObject({
  field: z.string(),
  recordTypeId: z.string(),
  defaultValue: z.string().nullable(),
  controllerValues: z.record(z.string(), z.number()),
  values: z.array(PicklistValueSchema),
});
export type PicklistMeta = z.infer<typeof PicklistMetaSchema>;

export const LayoutItemSchema = z.strictObject({
  label: z.string(),
  fields: z.array(z.string()),
  required: z.boolean(),
  editable: z.boolean(),
});
export const LayoutSectionSchema = z.strictObject({
  id: z.string(),
  heading: z.string(),
  showHeading: z.boolean(),
  columns: z.number(),
  rows: z.array(z.array(LayoutItemSchema)),
});
export const LayoutMetaSchema = z.strictObject({
  object: z.string(),
  recordTypeId: z.string(),
  mode: LayoutModeSchema,
  layoutId: z.string().nullable(),
  sections: z.array(LayoutSectionSchema),
});
export type LayoutMeta = z.infer<typeof LayoutMetaSchema>;

export const ActionMetaSchema = z.strictObject({
  apiName: z.string(),
  label: z.string(),
  type: z.string(),
  /** `quickAction`: a quick action on the record page (describe layout `quickActionList`, M12a-5). */
  source: z.enum(['uiApi', 'layoutButton', 'quickAction']),
});
export type ActionMeta = z.infer<typeof ActionMetaSchema>;

/** A related list of a record page (UI API `related-list-info`, M12a-5). */
export const RelatedListMetaSchema = z.strictObject({
  /** Relationship API name, as in the View All link (`CampaignMembers`). */
  relationship: z.string(),
  label: z.string(),
  /** Object of the list's records. */
  object: z.string().nullable(),
});
export type RelatedListMeta = z.infer<typeof RelatedListMetaSchema>;

export const ComponentKindSchema = z.enum(['app', 'flexipage', 'lwc', 'aura', 'vf']);
export type ComponentKind = z.infer<typeof ComponentKindSchema>;

/** Apps, Lightning pages, LWC/Aura bundles and VF pages share one row shape. */
export const ComponentMetaSchema = z.strictObject({
  kind: ComponentKindSchema,
  id: z.string(),
  name: z.string(),
  label: z.string(),
  /** FlexiPage: the object it belongs to (if any). */
  object: z.string().nullable(),
  /** FlexiPage type, e.g. RecordPage / AppPage; app navType. */
  subtype: z.string().nullable(),
  lastModified: z.string().nullable(),
});
export type ComponentMeta = z.infer<typeof ComponentMetaSchema>;

/** A field of a Lightning record page field section (Dynamic Forms). */
export const LightningPageFieldSchema = z.strictObject({
  /** Field API name (`Record.Phone` → `Phone`). */
  field: z.string(),
  /** The page's own setting: `required`, `readonly` or `none` (the field's own rules). */
  behavior: z.enum(['required', 'readonly', 'none']),
  /** Shown only when a visibility rule holds. */
  conditional: z.boolean(),
});
export const LightningPageSectionSchema = z.strictObject({
  heading: z.string(),
  /** Fields column by column (the order the page shows them in). */
  fields: z.array(LightningPageFieldSchema),
  conditional: z.boolean(),
});
/** Lightning record page (FlexiPage): its field sections, in page order. */
export const LightningPageMetaSchema = z.strictObject({
  name: z.string(),
  object: z.string().nullable(),
  sections: z.array(LightningPageSectionSchema),
  lastModified: z.string().nullable(),
});
export type LightningPageMeta = z.infer<typeof LightningPageMetaSchema>;

/** An app's Lightning record page assignment (app default or per profile / record type). */
export const PageAssignmentSchema = z.strictObject({
  object: z.string(),
  page: z.string(),
  formFactor: z.string().nullable(),
  profile: z.string().nullable(),
  recordType: z.string().nullable(),
});
export type PageAssignment = z.infer<typeof PageAssignmentSchema>;

export const ReloadModeSchema = z.enum(['reconnect', 'changed', 'all']);
export type ReloadMode = z.infer<typeof ReloadModeSchema>;
