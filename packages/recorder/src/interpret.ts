import { listCandidates, type LocatorCandidate, type MetadataSource } from '@saral/locators';
import type {
  ActionMeta,
  FieldMeta,
  Interaction,
  PageContext,
  PicklistMeta,
  Target,
  UiActionStep,
} from '@saral/model';
import type { Page } from 'playwright';
import type { CaptureAction, RawCapture } from './capture';

export type ValueType = NonNullable<UiActionStep['value']>['type'];

/** Target as interpreted; `unknown` means "no semantic match — offer a page object field". */
export type DraftTarget = Target | { kind: 'unknown'; description: string };

/** What the Builder side panel edits before Add / Add & Do. */
export interface DraftStep {
  action: CaptureAction;
  pageContext: PageContext;
  /** Breadcrumbs for Page Structure: modal / related list / frame. */
  subContext: string[];
  target: DraftTarget;
  field: FieldMeta | null;
  picklistValues: string[];
  valueType: ValueType;
  interaction: Interaction;
  value: string | null;
  locatorCandidates: LocatorCandidate[];
}

/** Metadata the interpreter uses; `MetadataService` satisfies it. */
export interface InterpreterMetadata extends MetadataSource {
  picklists?(object: string, recordTypeId?: string | null): Promise<PicklistMeta[]>;
  actions?(object: string): Promise<ActionMeta[]>;
}

const OBJ = '([A-Za-z][\\w]*)';
const ID = '([a-zA-Z0-9]{15,18})';

/** URL → page context (spec §6.2). Unknown pages fall back to `sfApp`. */
export function parseUrl(url: string, modal?: { title: string } | null): PageContext {
  const u = new URL(url);
  const path = u.pathname;
  const base = { recordType: null } as const;
  const match = (re: RegExp): string[] | null => {
    const r = re.exec(path);
    return r ? r.slice(1).map((x) => x ?? '') : null;
  };
  let g: string[] | null;
  if ((g = match(new RegExp(`^/lightning/o/${OBJ}/new`))))
    return { ...base, kind: 'sfRecord', object: g[0] ?? '', mode: 'new' };
  if ((g = match(new RegExp(`^/lightning/r/${OBJ}/${ID}/(view|edit|clone)`)))) {
    const mode = g[2] as 'view' | 'edit' | 'clone';
    // An edit modal over a record view is the edit form.
    const m = modal && mode === 'view' ? 'edit' : mode;
    return { ...base, kind: 'sfRecord', object: g[0] ?? '', mode: m };
  }
  if ((g = match(new RegExp(`^/lightning/o/${OBJ}/(list|home)`)))) {
    // "New Lead" modal over a list view → record form in mode new.
    if (modal && /^new\b/i.test(modal.title))
      return { ...base, kind: 'sfRecord', object: g[0] ?? '', mode: 'new' };
    return { ...base, kind: g[1] === 'list' ? 'sfList' : 'sfHome', object: g[0] ?? '' };
  }
  if (/^\/lightning\/page\/home/.test(path)) return { ...base, kind: 'sfHome' };
  if ((g = match(/^\/apex\/(\w+)/))) return { ...base, kind: 'vf', page: g[0] ?? '' };
  if (/\/s\//.test(path)) return { ...base, kind: 'community' };
  return { ...base, kind: 'sfApp' };
}

/** Capture → semantic target (spec §6.2 "classify"). */
export function classify(c: RawCapture, ctx: PageContext): DraftTarget {
  const rf = /^sfdc:RecordField\.(\w+)\.(\w+)$/.exec(c.selectionName ?? '');
  if (rf) {
    const [, object, field] = rf as unknown as [string, string, string];
    // Compound items (Name, Address) carry the parent; the clicked input names the sub-field.
    const key = c.subField ?? c.attrs['name'] ?? '';
    const sub = SUB_FIELDS[key];
    const resolvedField = sub ? subFieldName(field, sub) : field;
    return { kind: 'sfField', object, field: resolvedField, section: null };
  }
  if (c.fieldName && ctx.object)
    return { kind: 'sfField', object: ctx.object, field: c.fieldName, section: null };
  // Inside a layout item without a marker: the control's `name` is usually the field API name.
  const name = c.attrs['name'];
  if (ctx.object && name && /^[A-Z]\w*$/.test(name) && c.hosts.some((h) => LAYOUT_HOSTS.has(h)))
    return { kind: 'sfField', object: ctx.object, field: name, section: null };
  if (c.button && c.button.label) {
    return {
      kind: 'sfButton',
      ...(ctx.object ? { object: ctx.object } : {}),
      name: c.button.name ?? c.button.label,
    };
  }
  if (c.relatedList && ctx.object)
    return { kind: 'sfRelatedList', object: ctx.object, relationship: c.relatedList.title };
  return {
    kind: 'unknown',
    description: `${c.tag}${c.label ? ` "${c.label}"` : c.text ? ` "${c.text.slice(0, 40)}"` : ''}`,
  };
}

const LAYOUT_HOSTS = new Set([
  'records-record-layout-item',
  'record_flexipage-record-field',
  'force-record-layout-item',
  'lightning-input-field',
]);

const SUB_FIELDS: Record<string, string> = {
  salutation: 'Salutation',
  firstName: 'FirstName',
  middleName: 'MiddleName',
  lastName: 'LastName',
  suffix: 'Suffix',
  street: 'Street',
  city: 'City',
  postalCode: 'PostalCode',
  province: 'State',
  country: 'Country',
};

function subFieldName(parent: string, sub: string): string {
  if (parent === 'Name') return sub;
  // BillingAddress + City → BillingCity; Address + City → City.
  return `${parent.replace(/Address$/, '')}${sub}`;
}

/** Salesforce data type → Builder value type. */
export function valueTypeFor(field: FieldMeta | null): ValueType {
  switch ((field?.dataType ?? '').toLowerCase()) {
    case 'picklist':
    case 'combobox':
      return 'picklist';
    case 'multipicklist':
      return 'list';
    case 'boolean':
      return 'boolean';
    case 'date':
    case 'datetime':
    case 'time':
      return 'date';
    case 'reference':
      return 'lookup';
    case 'currency':
    case 'double':
    case 'int':
    case 'integer':
    case 'long':
    case 'percent':
      return 'number';
    default:
      return 'text';
  }
}

/** Default interaction for the target in this page context (spec §6.2). */
export function defaultInteraction(
  target: DraftTarget,
  field: FieldMeta | null,
  ctx: PageContext,
  action: CaptureAction,
): Interaction {
  if (action === 'addAssertion') return 'assert';
  if (target.kind === 'sfButton' || target.kind === 'sfAction' || target.kind === 'sfTab')
    return 'click';
  if (target.kind === 'sfField') {
    const editableMode = ctx.mode === 'new' || ctx.mode === 'edit' || ctx.mode === 'clone';
    const editable = ctx.mode === 'new' ? (field?.createable ?? true) : (field?.updateable ?? true);
    if (!editableMode || !editable || field?.calculated) return 'read';
    return valueTypeFor(field) === 'list' ? 'select' : 'set';
  }
  return 'click';
}

export interface InterpretOptions {
  metadata?: InterpreterMetadata | undefined;
  /** When given, locator candidates are evaluated live. */
  page?: Page | undefined;
}

/** Raw capture → draft step for the side panel. */
export async function interpret(c: RawCapture, opts: InterpretOptions = {}): Promise<DraftStep> {
  const pageContext = parseUrl(c.url, c.modal);
  let target = classify(c, pageContext);
  const md = opts.metadata;

  // Button: prefer the action API name from metadata over the visible label.
  if (target.kind === 'sfButton' && target.object && md?.actions && !c.button?.name) {
    const label = c.button?.label ?? '';
    const actions = await md.actions(target.object).catch(() => []);
    const hit = actions.find((a) => a.label.toLowerCase() === label.toLowerCase());
    if (hit) target = { ...target, name: hit.label };
  }

  let field: FieldMeta | null = null;
  let picklistValues: string[] = [];
  if (target.kind === 'sfField' && md) {
    field = await md.field(target.object, target.field).catch(() => null);
    // Compound sub-field without metadata hit: keep the parent name if that one exists.
    if (field) target = { ...target, field: field.apiName };
    if (field && /picklist/i.test(field.dataType)) {
      const rt = pageContext.recordType;
      const api = field.apiName;
      const pl = md.picklist
        ? await md.picklist(target.object, api, rt).catch(() => null)
        : ((await md.picklists?.(target.object, rt).catch(() => [])) ?? []).find(
            (p) => p.field === api,
          );
      picklistValues = pl?.values.map((v) => v.label) ?? [];
    }
  }

  const interaction = defaultInteraction(target, field, pageContext, c.action);
  const subContext: string[] = [];
  if (c.modal) subContext.push(`Modal: ${c.modal.title || '(untitled)'}`);
  if (c.relatedList) subContext.push(`Related list: ${c.relatedList.title}`);
  if (c.frameUrl !== c.url) subContext.push(`Frame: ${new URL(c.frameUrl).pathname}`);

  const locatorCandidates =
    opts.page && (target.kind === 'sfField' || target.kind === 'sfButton')
      ? await listCandidates(target, pageContext, opts.page, md ? { metadata: md } : {}).catch(
          () => [],
        )
      : [];

  let value = target.kind === 'sfField' ? c.value : null;
  if (value === '--None--' || value === '') value = null;

  return {
    action: c.action,
    pageContext,
    subContext,
    target,
    field,
    picklistValues,
    valueType: valueTypeFor(field),
    interaction,
    value,
    locatorCandidates,
  };
}
