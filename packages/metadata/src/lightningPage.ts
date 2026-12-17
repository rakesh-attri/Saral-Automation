import {
  LightningPageMetaSchema,
  PageAssignmentSchema,
  type LightningPageMeta,
  type PageAssignment,
} from '@saral/model';
import type { SfApi } from './api';

// ---- Raw Tooling `Metadata` shapes (only the parts we read) ----

interface RawProperty {
  name: string;
  value?: string | null;
}
interface RawItem {
  componentInstance?: {
    componentName: string;
    componentInstanceProperties?: RawProperty[] | null;
    visibilityRule?: unknown;
  } | null;
  fieldInstance?: {
    fieldItem: string;
    fieldInstanceProperties?: RawProperty[] | null;
    visibilityRule?: unknown;
  } | null;
}
interface RawRegion {
  name: string;
  type?: string | null;
  itemInstances?: RawItem[] | null;
}
export interface RawFlexiPage {
  flexiPageRegions?: RawRegion[] | null;
  sobjectType?: string | null;
}
interface RawOverride {
  actionName: string;
  content?: string | null;
  formFactor?: string | null;
  pageOrSobjectType: string;
  type?: string | null;
  profile?: string | null;
  recordType?: string | null;
}
export interface RawApplication {
  actionOverrides?: RawOverride[] | null;
  profileActionOverrides?: RawOverride[] | null;
}

const SOQL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** `@@@SFDCLead_InformationSFDC@@@` (a standard label reference) → `Lead Information`. */
export function pageLabel(value: string): string {
  const ref = /^@@@SFDC(.+)SFDC@@@$/.exec(value);
  return ref ? (ref[1] as string).replace(/_/g, ' ') : value;
}

/**
 * The field sections of a FlexiPage in page order: walks the template regions and every facet a
 * component points to (tabs, columns, field sections), so sections inside a Details tab count.
 * Fields are listed column by column, the order the page renders them in.
 */
export function normalizeLightningPage(
  name: string,
  raw: RawFlexiPage,
  lastModified: string | null = null,
): LightningPageMeta {
  const regions = new Map((raw.flexiPageRegions ?? []).map((r) => [r.name, r]));
  const sections: LightningPageMeta['sections'] = [];
  const seen = new Set<string>();

  const fieldsOf = (
    facet: string,
    conditional: boolean,
  ): LightningPageMeta['sections'][number]['fields'] => {
    const region = regions.get(facet);
    if (!region || seen.has(facet)) return [];
    seen.add(facet);
    const out: LightningPageMeta['sections'][number]['fields'] = [];
    for (const item of region.itemInstances ?? []) {
      const f = item.fieldInstance;
      if (f) {
        const behavior = f.fieldInstanceProperties?.find((p) => p.name === 'uiBehavior')?.value;
        out.push({
          field: f.fieldItem.replace(/^Record\./, ''),
          behavior: behavior === 'required' || behavior === 'readonly' ? behavior : 'none',
          conditional: conditional || !!f.visibilityRule,
        });
        continue;
      }
      const c = item.componentInstance;
      if (!c) continue;
      // Columns (and any other wrapper) inside a field section: their facets hold the fields.
      for (const p of c.componentInstanceProperties ?? [])
        if (p.value && regions.has(p.value))
          out.push(...fieldsOf(p.value, conditional || !!c.visibilityRule));
    }
    return out;
  };

  const walk = (regionName: string, conditional: boolean) => {
    const region = regions.get(regionName);
    if (!region || seen.has(regionName)) return;
    seen.add(regionName);
    for (const item of region.itemInstances ?? []) {
      const c = item.componentInstance;
      if (!c) continue;
      const props = c.componentInstanceProperties ?? [];
      const hidden = conditional || !!c.visibilityRule;
      if (c.componentName === 'flexipage:fieldSection') {
        const label = props.find((p) => p.name === 'label')?.value ?? '';
        const fields = props
          .filter((p) => p.name === 'columns' && p.value)
          .flatMap((p) => fieldsOf(p.value as string, hidden));
        sections.push({ heading: pageLabel(label), fields, conditional: hidden });
        continue;
      }
      for (const p of props) if (p.value && regions.has(p.value)) walk(p.value, hidden);
    }
  };

  // Template regions first, in page order; facets are reached through the components.
  for (const r of raw.flexiPageRegions ?? []) if (r.type !== 'Facet') walk(r.name, false);
  return LightningPageMetaSchema.parse({
    name,
    object: raw.sobjectType ?? null,
    sections,
    lastModified,
  });
}

/** `ns__Name` → `[ns, Name]`; a plain name → `[null, Name]`. */
function splitName(name: string): [string | null, string] {
  const i = name.indexOf('__');
  return i > 0 && !name.endsWith('__c') ? [name.slice(0, i), name.slice(i + 2)] : [null, name];
}

/** Reads one FlexiPage's field sections through the Tooling API. */
export async function fetchLightningPage(api: SfApi, name: string): Promise<LightningPageMeta> {
  const [ns, dev] = splitName(name);
  if (!SOQL_NAME.test(dev) || (ns && !SOQL_NAME.test(ns)))
    throw new Error(`Invalid Lightning page name "${name}"`);
  const where = `DeveloperName = '${dev}'${ns ? ` AND NamespacePrefix = '${ns}'` : ''}`;
  const rows = await api.toolingQuery<{ Id: string; LastModifiedDate?: string }>(
    `SELECT Id, LastModifiedDate FROM FlexiPage WHERE ${where}`,
  );
  const row = rows[0];
  if (!row) throw new Error(`No Lightning page "${name}" in the org`);
  // `Metadata` can only be queried one row at a time.
  const [full] = await api.toolingQuery<{ Metadata: RawFlexiPage }>(
    `SELECT Metadata FROM FlexiPage WHERE Id = '${row.Id}'`,
  );
  if (!full) throw new Error(`No Lightning page "${name}" in the org`);
  return normalizeLightningPage(name, full.Metadata, row.LastModifiedDate ?? null);
}

/** The record (View) page assignments of a Lightning app, profile-specific ones first. */
export function normalizeAssignments(raw: RawApplication): PageAssignment[] {
  const rows = [...(raw.profileActionOverrides ?? []), ...(raw.actionOverrides ?? [])];
  return rows
    .filter((o) => o.actionName === 'View' && o.type === 'Flexipage' && o.content)
    .map((o) =>
      PageAssignmentSchema.parse({
        object: o.pageOrSobjectType,
        page: o.content,
        formFactor: o.formFactor ?? null,
        profile: o.profile ?? null,
        recordType: o.recordType ?? null,
      }),
    );
}

/** Reads a Lightning app's record page assignments (app developer name, `ns__Name` allowed). */
export async function fetchPageAssignments(api: SfApi, app: string): Promise<PageAssignment[]> {
  const [ns, dev] = splitName(app);
  if (!SOQL_NAME.test(dev) || (ns && !SOQL_NAME.test(ns)))
    throw new Error(`Invalid app name "${app}"`);
  const rows = await api.toolingQuery<{ Id: string; NamespacePrefix?: string | null }>(
    `SELECT Id, NamespacePrefix FROM CustomApplication WHERE DeveloperName = '${dev}'`,
  );
  // Standard apps carry the `standard` namespace; the UI API reports them without it.
  const row =
    rows.find((r) => (r.NamespacePrefix ?? null) === ns) ??
    rows.find((r) => r.NamespacePrefix === 'standard') ??
    rows[0];
  if (!row) return [];
  const [full] = await api.toolingQuery<{ Metadata: RawApplication }>(
    `SELECT Metadata FROM CustomApplication WHERE Id = '${row.Id}'`,
  );
  return full ? normalizeAssignments(full.Metadata) : [];
}
