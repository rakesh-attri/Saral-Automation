import {
  compoundParent,
  countSmart,
  findFrame,
  framePath,
  listCandidates,
  type LocatorCandidate,
  type MetadataSource,
  type Surface,
} from '@saral/locators';
import { ControlRoleSchema } from '@saral/model';
import type {
  ActionMeta,
  FieldMeta,
  FrameScope,
  Interaction,
  LayoutMeta,
  PageContext,
  PicklistMeta,
  PoLocator,
  RowScope,
  Target,
  UiActionStep,
} from '@saral/model';
import type { Page } from 'playwright';
import type { CaptureAction, RawCapture } from './capture';
import { parseUrl } from './url';
import { poCandidates, poElementName, rowDraft } from './candidates';
import { smartCandidates, smartElementName, smartName, smartRole, smartScopeOf } from './smart';

export { parseUrl };

export type ValueType = NonNullable<UiActionStep['value']>['type'];

/** Target as interpreted; `unknown` means "no semantic match — offer a page object field". */
export type DraftTarget = Target | { kind: 'unknown'; description: string };

/** What the Builder side panel edits before Add / Add & Run. */
export interface DraftStep {
  action: CaptureAction;
  pageContext: PageContext;
  /** Breadcrumbs for Element Tree: modal / related list / frame. */
  subContext: string[];
  /** Frame scope when the element was captured inside a frame; null on the top page. */
  frame: FrameScope | null;
  target: DraftTarget;
  field: FieldMeta | null;
  picklistValues: string[];
  valueType: ValueType;
  interaction: Interaction;
  value: string | null;
  locatorCandidates: LocatorCandidate[];
  /** Row Scope when the element is in a list view / related list row. */
  row: RowScope | null;
  /** Unknown element: ranked page-object locator candidates and a suggested element name. */
  poCandidates: PoLocator[];
  poName: string;
  /** Text of the toast the element is in: a check of it becomes a Page Message step (M12a-3). */
  toast?: string | null;
  /** An app navigation bar item for an object (the Leads tab): recorded as Go to (M12a-3). */
  navTo?: { label: string; object: string } | null;
  /** Text of the Salesforce error the element is in: its check is a Check Salesforce message (M12a-5). */
  pageError?: string | null;
  /** Variable suggestion: a variable whose value is the element's value (M12a-5). */
  suggestedVariable?: string | null;
}

/** The object an app navigation bar link opens (`/lightning/o/Lead/home` → Lead). */
export function navObject(href: string): string | null {
  const m = /\/lightning\/o\/([A-Za-z][\w]*)\/(home|list)\b/.exec(href);
  return m?.[1] ?? null;
}

/** Metadata the interpreter uses; `MetadataService` satisfies it. */
export interface InterpreterMetadata extends MetadataSource {
  picklists?(object: string, recordTypeId?: string | null): Promise<PicklistMeta[]>;
  actions?(object: string): Promise<ActionMeta[]>;
  /** Record header title and highlights fields (M12a-5). */
  compactLayout?(object: string, recordTypeId?: string | null): Promise<LayoutMeta>;
}

/** Fields of a compact layout in order: the first is the Record header title (M12a-5). */
export function compactFields(l: LayoutMeta | null): { label: string; field: string }[] {
  const out: { label: string; field: string }[] = [];
  for (const s of l?.sections ?? [])
    for (const row of s.rows)
      for (const item of row) {
        // A compound item (Name: Salutation, FirstName, LastName) stands for its parent field.
        const last = item.fields[item.fields.length - 1];
        const field =
          item.fields.length > 1 && last
            ? (compoundParent(last) ?? item.fields[0])
            : item.fields[0];
        if (field) out.push({ label: item.label, field });
      }
  return out;
}

/** The record action a header button's selection marker names (`sfdc:QuickAction.Global.NewCase`). */
export function actionName(
  selectionName: string | null,
  object: string | undefined,
): string | null {
  const q = /^sfdc:QuickAction\.(.+)$/.exec(selectionName ?? '');
  if (q?.[1]) return q[1];
  const b = /^sfdc:StandardButton\.(\w+)\.(\w+)$/.exec(selectionName ?? '');
  if (b?.[2] && (!object || b[1]?.toLowerCase() === object.toLowerCase())) return b[2];
  return null;
}

/**
 * Salesforce control (tier 2, M12a-5): the element's role and accessible name inside its
 * labelled container. Null for elements of custom components (they get a Smart locator) and for
 * elements without a role and a name.
 */
export function controlTarget(c: RawCapture): Target | null {
  if (c.customHost || !c.control) return null;
  const role = ControlRoleSchema.safeParse(c.control.role);
  if (!role.success || !c.control.name.trim()) return null;
  const within = c.container
    ? { kind: c.container.kind, ...(c.container.label ? { label: c.container.label } : {}) }
    : undefined;
  return {
    kind: 'sfControl',
    role: role.data,
    name: c.control.name.trim(),
    ...(within ? { within } : {}),
  };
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
  const region = c.region;
  if (region?.kind === 'path' && ctx.object)
    return {
      kind: 'sfPath',
      object: ctx.object,
      ...(region.label && c.action !== 'addAssertion' ? { stage: region.label } : {}),
    };
  if (region?.kind === 'tab' && region.label) return { kind: 'sfTab', name: region.label };
  if (region?.kind === 'relatedListHeader' && ctx.object && (c.relatedList || region.label))
    return {
      kind: 'sfRelatedList',
      object: ctx.object,
      relationship: c.relatedList?.relationship ?? c.relatedList?.title ?? region.label ?? '',
    };
  // Record header title: the compact layout's first field; `interpret` checks it against metadata.
  if (region?.kind === 'header' && ctx.object)
    return { kind: 'sfField', object: ctx.object, field: 'Name', section: null, area: 'header' };
  // The error dialog and toasts: their controls (Close error dialog, the toast's close).
  if (c.container?.kind === 'errorDialog' || c.container?.kind === 'toast') {
    const ctl = controlTarget(c);
    if (ctl) return ctl;
  }
  // A button of a custom component (no Salesforce marker): a Smart locator, not a label (tier 3).
  if (c.button && c.button.label && !(c.customHost && !c.selectionName)) {
    // A button of a modal header, card or section (not a page / form / footer action): a
    // Salesforce control in that container.
    if (
      c.button.area === 'other' &&
      c.container &&
      !c.selectionName &&
      ctx.kind !== 'vf' &&
      c.frameUrl === c.url
    ) {
      const ctl = controlTarget(c);
      if (ctl) return ctl;
    }
    // A record action in the header (quick action or standard button marker): its API name.
    // Not in a modal: a form's footer (Save, Cancel) uses the same actions markup.
    const action =
      c.button.area === 'header' && !c.modal ? actionName(c.selectionName, ctx.object) : null;
    if (action)
      return { kind: 'sfAction', ...(ctx.object ? { object: ctx.object } : {}), name: action };
    return {
      kind: 'sfButton',
      ...(ctx.object ? { object: ctx.object } : {}),
      name: c.button.name ?? c.button.label,
    };
  }
  if (c.relatedList && ctx.object)
    return { kind: 'sfRelatedList', object: ctx.object, relationship: c.relatedList.title };
  // Anything else of the standard Salesforce UI with a role and a name (tier 2). Visualforce,
  // site and page-object pages are custom pages, and so is anything in a frame (Visualforce on a
  // Lightning tab): their elements get a Smart locator.
  const custom =
    ctx.kind === 'vf' ||
    ctx.kind === 'community' ||
    ctx.kind === 'pageObject' ||
    c.frameUrl !== c.url;
  const ctl = custom ? null : controlTarget(c);
  if (ctl && !c.inTableRow) return ctl;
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
  if (action === 'clickElement') return 'click';
  // Record header, highlights fields and the current path stage only show values (M12a-5).
  const readOnly =
    (target.kind === 'sfField' && target.area !== undefined && target.area !== 'form') ||
    (target.kind === 'sfPath' && !target.stage);
  if (readOnly) return action === 'setValue' ? 'assert' : 'read';
  // Salesforce controls: inputs are filled, everything else is clicked.
  if (target.kind === 'sfControl')
    return ['textbox', 'searchbox', 'combobox', 'checkbox', 'switch', 'radio'].includes(target.role)
      ? 'set'
      : 'click';
  if (target.kind === 'sfPath') return 'click';
  if (action === 'setValue' && target.kind === 'sfField')
    return valueTypeFor(field) === 'list' ? 'select' : 'set';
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
  /** Web recording (no Salesforce): every element is drafted as a page-object element (M11). */
  web?: boolean | undefined;
}

/** Raw capture → draft step for the side panel. */
export async function interpret(c: RawCapture, opts: InterpretOptions = {}): Promise<DraftStep> {
  // Web recording: the page is checked by the page object's URL rule, not a Salesforce URL.
  const pageContext: PageContext = opts.web
    ? { kind: 'pageObject', recordType: null }
    : parseUrl(c.url, c.modal);
  let target = classify(c, pageContext);
  if (opts.web && target.kind !== 'unknown')
    target = {
      kind: 'unknown',
      description: `${c.tag}${c.label ? ` "${c.label}"` : c.text ? ` "${c.text.slice(0, 40)}"` : ''}`,
    };
  // A click inside a table row (not on a field or a header button): Row Scope on that table.
  let row: RowScope | null = null;
  const inRow =
    (target.kind === 'unknown' && !opts.web) ||
    target.kind === 'sfRelatedList' ||
    (target.kind === 'sfButton' && c.inTableRow);
  const rd = inRow ? rowDraft(c, pageContext, c.url) : null;
  if (rd) {
    target = rd.target;
    row = rd.row;
  }
  const md = opts.metadata;

  // Record header title / Highlights field: the field from the compact layout (M12a-5).
  const region = c.region;
  if (
    !opts.web &&
    pageContext.object &&
    (region?.kind === 'header' || region?.kind === 'highlights')
  ) {
    const compact = md?.compactLayout
      ? compactFields(
          await md.compactLayout(pageContext.object, pageContext.recordType).catch(() => null),
        )
      : [];
    const want = (region.label ?? '').toLowerCase();
    const hit =
      region.kind === 'header'
        ? compact[0]
        : (compact.find((f) => f.label.toLowerCase() === want) ??
          (await (async () => {
            // No compact layout: a field whose label is the highlights label.
            const f = md
              ? await md.field(pageContext.object ?? '', region.label ?? '').catch(() => null)
              : null;
            return f ? { label: f.label, field: f.apiName } : undefined;
          })()));
    if (hit)
      target = {
        kind: 'sfField',
        object: pageContext.object,
        field: hit.field,
        section: null,
        area: region.kind,
      };
    else if (region.kind === 'highlights')
      target = { kind: 'unknown', description: `highlights field "${region.label ?? ''}"` };
  }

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

  let interaction = defaultInteraction(target, field, pageContext, c.action);
  if (row) {
    const actionCell =
      c.row && c.row.column >= 0 && /^action$/i.test(c.row.columns[c.row.column] ?? '');
    interaction =
      c.action === 'addAssertion'
        ? 'assert'
        : c.action === 'clickElement'
          ? 'click'
          : actionCell || c.button
            ? 'rowAction'
            : row.cell
              ? 'read'
              : 'click';
  }
  const subContext: string[] = [];
  if (c.modal) subContext.push(`Modal: ${c.modal.title || '(untitled)'}`);
  if (c.relatedList) subContext.push(`Related list: ${c.relatedList.title}`);
  const frame: FrameScope | null = c.frameUrl !== c.url ? { url: framePath(c.frameUrl) } : null;
  if (frame) subContext.push(`Frame: ${frame.url}`);

  let surface: Surface | undefined = opts.page;
  if (opts.page && frame) surface = await findFrame(opts.page, frame, 2000).catch(() => undefined);

  // Tier 3: an element no metadata or Salesforce pattern describes gets a Smart locator — its
  // best locator and up to two Fallback locators, each matching exactly one element now.
  if (target.kind === 'unknown' && !opts.web && !row) {
    const within = smartScopeOf(c);
    let locators = smartCandidates(c);
    if (surface && locators.length) {
      const counts = await countSmart(surface, within, locators).catch(() => locators.map(() => 0));
      locators = locators.filter((_, i) => counts[i] === 1);
    }
    locators = locators.slice(0, 3);
    if (locators.length)
      target = {
        kind: 'smart',
        name: smartName(c, within, locators, pageContext),
        locators,
        ...(within ? { within } : {}),
      };
  }
  if (target.kind === 'smart' && interaction === 'click' && c.action !== 'clickElement') {
    const role = smartRole(c);
    const typed =
      (role &&
        ['textbox', 'searchbox', 'combobox', 'checkbox', 'switch', 'radio'].includes(role)) ||
      /^(input|textarea|select)$/.test(c.tag);
    if (typed && c.action !== 'addAssertion') interaction = 'set';
  }
  const locatorCandidates =
    surface && (target.kind === 'sfField' || target.kind === 'sfButton')
      ? await listCandidates(target, pageContext, surface, md ? { metadata: md } : {}).catch(
          () => [],
        )
      : [];

  const navObj = c.navItem ? navObject(c.navItem.href) : null;
  const navTo = navObj && c.navItem ? { label: c.navItem.label || navObj, object: navObj } : null;

  let value =
    target.kind === 'sfField' || target.kind === 'sfControl' || target.kind === 'smart'
      ? c.value
      : target.kind === 'sfPath' && !target.stage
        ? (region?.value ?? null)
        : null;
  if (value === '--None--' || value === '') value = null;

  return {
    action: c.action,
    pageContext,
    subContext,
    frame,
    target,
    field,
    picklistValues,
    valueType:
      (target.kind === 'sfControl' && ['checkbox', 'switch', 'radio'].includes(target.role)) ||
      (target.kind === 'smart' && ['checkbox', 'switch', 'radio'].includes(smartRole(c) ?? ''))
        ? 'boolean'
        : valueTypeFor(field),
    interaction,
    value,
    locatorCandidates,
    row,
    // Save to page object: offered for elements without metadata (unknown or Smart locator).
    poCandidates: target.kind === 'unknown' || target.kind === 'smart' ? poCandidates(c) : [],
    poName:
      target.kind === 'smart'
        ? smartElementName(target.name, smartRole(c))
        : target.kind === 'unknown'
          ? poElementName(c)
          : '',
    ...(c.toast ? { toast: c.toast } : {}),
    ...(c.pageError ? { pageError: c.pageError } : {}),
    ...(navTo ? { navTo } : {}),
  };
}
