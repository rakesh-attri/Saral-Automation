import {
  ActionMetaSchema,
  ComponentMetaSchema,
  FieldMetaSchema,
  LayoutMetaSchema,
  MASTER_RECORD_TYPE_ID,
  ObjectMetaSchema,
  ObjectSummarySchema,
  PicklistMetaSchema,
  RelatedListMetaSchema,
  type ActionMeta,
  type ComponentKind,
  type ComponentMeta,
  type FieldMeta,
  type LayoutMeta,
  type LayoutMode,
  type ObjectMeta,
  type ObjectSummary,
  type PicklistMeta,
} from '@saral/model';
import type { SfApi } from './api';

// ---- Raw response shapes (only the parts we read) ----

interface RawGlobal {
  sobjects: {
    name: string;
    label: string;
    labelPlural: string;
    keyPrefix: string | null;
    custom: boolean;
    layoutable: boolean;
    queryable: boolean;
  }[];
}

interface RawField {
  apiName: string;
  label: string;
  dataType: string;
  length?: number | null;
  precision?: number | null;
  scale?: number | null;
  required?: boolean;
  createable?: boolean;
  updateable?: boolean;
  calculated?: boolean;
  custom?: boolean;
  nameField?: boolean;
  referenceToInfos?: { apiName: string }[];
  relationshipName?: string | null;
  controllerName?: string | null;
  inlineHelpText?: string | null;
  compoundFieldName?: string | null;
}

export interface RawObjectInfo {
  apiName: string;
  label: string;
  labelPlural: string;
  keyPrefix?: string | null;
  custom?: boolean;
  createable?: boolean;
  updateable?: boolean;
  nameFields?: string[];
  defaultRecordTypeId?: string | null;
  eTag?: string | null;
  fields: Record<string, RawField>;
  recordTypeInfos?: Record<
    string,
    {
      recordTypeId: string;
      name: string;
      master: boolean;
      available: boolean;
      defaultRecordTypeMapping: boolean;
    }
  >;
}

interface RawPicklists {
  picklistFieldValues: Record<
    string,
    {
      controllerValues?: Record<string, number>;
      defaultValue?: { value: string } | null;
      values: { value: string; label: string; validFor?: number[] }[];
    }
  >;
}

interface RawLayout {
  id?: string | null;
  sections: {
    /** Null in compact layouts. */
    id: string | null;
    heading: string | null;
    useHeading?: boolean;
    columns: number;
    layoutRows: {
      layoutItems: {
        label: string;
        required?: boolean;
        editableForNew?: boolean;
        editableForUpdate?: boolean;
        layoutComponents: { apiName: string | null; componentType: string }[];
      }[];
    }[];
  }[];
}

// ---- Normalizers (pure; unit tested against fixtures) ----

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The UI API HTML-escapes labels ("D&amp;B Company ID"); the page shows them plain. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#')
      return String.fromCodePoint(
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10),
      );
    return NAMED[e.toLowerCase()] ?? m;
  });
}
const plain = <T extends string | null | undefined>(s: T): T =>
  (typeof s === 'string' ? decodeEntities(s) : s) as T;

export function normalizeGlobal(raw: RawGlobal): ObjectSummary[] {
  return raw.sobjects.map((s) =>
    ObjectSummarySchema.parse({
      apiName: s.name,
      label: s.label,
      labelPlural: s.labelPlural,
      keyPrefix: s.keyPrefix ?? null,
      custom: s.custom,
      layoutable: s.layoutable,
      queryable: s.queryable,
    }),
  );
}

function normalizeField(f: RawField): FieldMeta {
  return FieldMetaSchema.parse({
    apiName: f.apiName,
    label: plain(f.label),
    dataType: f.dataType,
    length: f.length ?? null,
    precision: f.precision ?? null,
    scale: f.scale ?? null,
    required: f.required ?? false,
    createable: f.createable ?? false,
    updateable: f.updateable ?? false,
    calculated: f.calculated ?? false,
    custom: f.custom ?? false,
    nameField: f.nameField ?? false,
    referenceTo: (f.referenceToInfos ?? []).map((r) => r.apiName),
    relationshipName: f.relationshipName ?? null,
    controllerName: f.controllerName ?? null,
    inlineHelpText: plain(f.inlineHelpText) ?? null,
    ...(f.compoundFieldName ? { compoundFieldName: f.compoundFieldName } : {}),
  });
}

export function normalizeObjectInfo(raw: RawObjectInfo): ObjectMeta {
  const fields = Object.values(raw.fields)
    .map(normalizeField)
    .sort((a, b) => a.label.localeCompare(b.label));
  const recordTypes = Object.values(raw.recordTypeInfos ?? {}).map((r) => ({
    id: r.recordTypeId,
    name: r.name,
    master: r.master,
    available: r.available,
    defaultForUser: r.defaultRecordTypeMapping,
  }));
  return ObjectMetaSchema.parse({
    apiName: raw.apiName,
    label: plain(raw.label),
    labelPlural: plain(raw.labelPlural),
    keyPrefix: raw.keyPrefix ?? null,
    custom: raw.custom ?? false,
    createable: raw.createable ?? false,
    updateable: raw.updateable ?? false,
    nameFields: raw.nameFields ?? [],
    defaultRecordTypeId: raw.defaultRecordTypeId ?? null,
    fields,
    recordTypes,
    eTag: raw.eTag ?? null,
  });
}

export function normalizePicklists(raw: RawPicklists, recordTypeId: string): PicklistMeta[] {
  return Object.entries(raw.picklistFieldValues).map(([field, p]) =>
    PicklistMetaSchema.parse({
      field,
      recordTypeId,
      defaultValue: p.defaultValue?.value ?? null,
      controllerValues: p.controllerValues ?? {},
      values: p.values.map((v) => ({
        value: v.value,
        label: plain(v.label),
        validFor: v.validFor ?? [],
      })),
    }),
  );
}

export function normalizeLayout(
  raw: RawLayout,
  object: string,
  mode: LayoutMode,
  recordTypeId: string,
): LayoutMeta {
  return LayoutMetaSchema.parse({
    object,
    recordTypeId,
    mode,
    layoutId: raw.id ?? null,
    sections: raw.sections.map((s, i) => ({
      id: s.id ?? `section-${i + 1}`,
      heading: plain(s.heading ?? ''),
      showHeading: s.useHeading ?? true,
      columns: s.columns,
      rows: s.layoutRows.map((r) =>
        r.layoutItems.map((i) => ({
          label: plain(i.label),
          fields: i.layoutComponents
            .filter((c) => c.componentType === 'Field' && c.apiName)
            .map((c) => c.apiName as string),
          required: i.required ?? false,
          editable:
            mode === 'Create' ? (i.editableForNew ?? false) : (i.editableForUpdate ?? false),
        })),
      ),
    })),
  });
}

// ---- Fetchers ----

const enc = encodeURIComponent;

export const fetchGlobalDescribe = async (api: SfApi) =>
  normalizeGlobal(await api.get<RawGlobal>('/sobjects'));

export const fetchObjectInfo = async (api: SfApi, object: string) =>
  normalizeObjectInfo(await api.get<RawObjectInfo>(`/ui-api/object-info/${enc(object)}`));

export const fetchPicklists = async (api: SfApi, object: string, recordTypeId: string) =>
  normalizePicklists(
    await api.get<RawPicklists>(
      `/ui-api/object-info/${enc(object)}/picklist-values/${enc(recordTypeId)}`,
    ),
    recordTypeId,
  );

export const fetchLayout = async (
  api: SfApi,
  object: string,
  mode: LayoutMode,
  recordTypeId: string = MASTER_RECORD_TYPE_ID,
) =>
  normalizeLayout(
    await api.get<RawLayout>(
      `/ui-api/layout/${enc(object)}?layoutType=Full&mode=${mode}&recordTypeId=${enc(recordTypeId)}`,
    ),
    object,
    mode,
    recordTypeId,
  );

interface RawActions {
  actions: Record<string, { actions: { apiName: string; label: string; type: string }[] }>;
}
interface RawDescribeLayout {
  buttonLayoutSection?: { detailButtons?: { name: string; label: string }[] } | null;
  quickActionList?: {
    quickActionListItems?: { quickActionName: string; label: string; type?: string | null }[];
  } | null;
}

/** Object-level actions (UI API) plus detail-page buttons from the describe layout. */
export async function fetchActions(
  api: SfApi,
  object: string,
  recordTypeId: string = MASTER_RECORD_TYPE_ID,
): Promise<ActionMeta[]> {
  const out: ActionMeta[] = [];
  const [ui, layout] = await Promise.allSettled([
    api.get<RawActions>(`/ui-api/actions/object/${enc(object)}/record-create`),
    api.get<RawDescribeLayout>(`/sobjects/${enc(object)}/describe/layouts/${enc(recordTypeId)}`),
  ]);
  if (ui.status === 'fulfilled')
    for (const group of Object.values(ui.value.actions))
      for (const a of group.actions)
        out.push(
          ActionMetaSchema.parse({
            apiName: a.apiName,
            label: a.label,
            type: a.type,
            source: 'uiApi',
          }),
        );
  if (layout.status === 'fulfilled')
    for (const b of layout.value.buttonLayoutSection?.detailButtons ?? [])
      if (!out.some((a) => a.apiName === b.name))
        out.push(
          ActionMetaSchema.parse({
            apiName: b.name,
            label: b.label,
            type: 'Button',
            source: 'layoutButton',
          }),
        );
  // Quick actions shown on the record page (New Case, New Note…): record actions (M12a-5).
  if (layout.status === 'fulfilled')
    for (const q of layout.value.quickActionList?.quickActionListItems ?? [])
      if (!out.some((a) => a.apiName === q.quickActionName))
        out.push(
          ActionMetaSchema.parse({
            apiName: q.quickActionName,
            label: plain(q.label),
            type: q.type ?? 'QuickAction',
            source: 'quickAction',
          }),
        );
  return out;
}

/**
 * The compact layout of a record page (UI API `layoutType=Compact`): the record header's title
 * field and the highlights panel fields (M12a-5). Stored as a View layout.
 */
export const fetchCompactLayout = async (
  api: SfApi,
  object: string,
  recordTypeId: string = MASTER_RECORD_TYPE_ID,
) =>
  normalizeLayout(
    await api.get<RawLayout>(
      `/ui-api/layout/${enc(object)}?layoutType=Compact&mode=View&recordTypeId=${enc(recordTypeId)}`,
    ),
    object,
    'View',
    recordTypeId,
  );

interface RawRelatedLists {
  relatedLists?: {
    relatedListId?: string | null;
    label?: string | null;
    entityApiName?: string | null;
  }[];
}

/** The related lists of an object's record page (UI API `related-list-info`, M12a-5). */
export async function fetchRelatedLists(
  api: SfApi,
  object: string,
  recordTypeId: string = MASTER_RECORD_TYPE_ID,
) {
  const raw = await api.get<RawRelatedLists>(
    `/ui-api/related-list-info/${enc(object)}?recordTypeId=${enc(recordTypeId)}`,
  );
  return (raw.relatedLists ?? [])
    .filter((r) => r.relatedListId)
    .map((r) =>
      RelatedListMetaSchema.parse({
        relationship: r.relatedListId,
        label: plain(r.label ?? r.relatedListId ?? ''),
        object: r.entityApiName ?? null,
      }),
    );
}

interface RawApps {
  apps: { appId: string; developerName: string; label: string; navType?: string | null }[];
}
interface ToolingRow {
  Id: string;
  DeveloperName?: string;
  Name?: string;
  MasterLabel?: string;
  NamespacePrefix?: string | null;
  EntityDefinitionId?: string | null;
  Type?: string | null;
  LastModifiedDate?: string | null;
}

const qualified = (r: ToolingRow) => {
  const n = r.DeveloperName ?? r.Name ?? r.Id;
  return r.NamespacePrefix ? `${r.NamespacePrefix}__${n}` : n;
};

const TOOLING: Record<Exclude<ComponentKind, 'app'>, string> = {
  flexipage:
    'SELECT Id, DeveloperName, MasterLabel, NamespacePrefix, EntityDefinitionId, Type, LastModifiedDate FROM FlexiPage',
  lwc: 'SELECT Id, DeveloperName, MasterLabel, NamespacePrefix, LastModifiedDate FROM LightningComponentBundle',
  aura: 'SELECT Id, DeveloperName, MasterLabel, NamespacePrefix, LastModifiedDate FROM AuraDefinitionBundle',
  vf: 'SELECT Id, Name, MasterLabel, NamespacePrefix, LastModifiedDate FROM ApexPage',
};

export async function fetchComponents(api: SfApi, kind: ComponentKind): Promise<ComponentMeta[]> {
  if (kind === 'app') {
    const raw = await api.get<RawApps>('/ui-api/apps?formFactor=Large');
    return raw.apps.map((a) =>
      ComponentMetaSchema.parse({
        kind,
        id: a.appId,
        name: a.developerName,
        label: a.label,
        object: null,
        subtype: a.navType ?? null,
        lastModified: null,
      }),
    );
  }
  const rows = await api.toolingQuery<ToolingRow>(TOOLING[kind]);
  return rows.map((r) =>
    ComponentMetaSchema.parse({
      kind,
      id: r.Id,
      name: qualified(r),
      label: r.MasterLabel ?? qualified(r),
      object: r.EntityDefinitionId ?? null,
      subtype: r.Type ?? null,
      lastModified: r.LastModifiedDate ?? null,
    }),
  );
}

/**
 * "Refresh changed": object API names whose fields, layouts or record types changed since `since`
 * (Tooling `LastModifiedDate`), plus whether any FlexiPage / LWC / Aura / VF changed.
 */
export async function fetchChangedSince(
  api: SfApi,
  since: string,
): Promise<{ objects: Set<string>; components: Set<ComponentKind> }> {
  const objects = new Set<string>();
  const components = new Set<ComponentKind>();
  const customObjects = await api.toolingQuery<ToolingRow>(
    'SELECT Id, DeveloperName, NamespacePrefix, LastModifiedDate FROM CustomObject',
  );
  const byId = new Map(customObjects.map((o) => [o.Id.slice(0, 15), `${qualified(o)}__c`]));
  for (const o of customObjects)
    if (o.LastModifiedDate && o.LastModifiedDate > since) objects.add(`${qualified(o)}__c`);
  const table = (t: string) => byId.get(t.slice(0, 15)) ?? t;
  const where = `WHERE LastModifiedDate > ${since}`;
  const [fields, layouts, rts] = await Promise.all([
    api.toolingQuery<{ TableEnumOrId: string }>(`SELECT TableEnumOrId FROM CustomField ${where}`),
    api.toolingQuery<{ TableEnumOrId: string }>(`SELECT TableEnumOrId FROM Layout ${where}`),
    api.query<{ SobjectType: string }>(`SELECT SobjectType FROM RecordType ${where}`),
  ]);
  for (const f of [...fields, ...layouts]) objects.add(table(f.TableEnumOrId));
  for (const r of rts) objects.add(r.SobjectType);
  for (const kind of ['flexipage', 'lwc', 'aura', 'vf'] as const) {
    const changed = await api.toolingQuery<ToolingRow>(`${TOOLING[kind]} ${where} LIMIT 200`);
    if (changed.length) components.add(kind);
    if (kind === 'flexipage')
      for (const p of changed) if (p.EntityDefinitionId) objects.add(table(p.EntityDefinitionId));
  }
  return { objects, components };
}
