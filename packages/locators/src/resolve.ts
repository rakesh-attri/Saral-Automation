import type { FieldMeta, LayoutMeta, LayoutMode, PageContext, Target } from '@saral/model';
import type { Locator } from 'playwright';
import type { Surface } from './frame';
import { activeScope } from './scope';
import { BUTTON_CHAIN, FIELD_CHAIN, compoundKey } from './strategies';
import type { MetadataSource, ResolveOptions, Resolved, StrategyName } from './types';
import { isPoTable, poItem, resolvePoLocators } from './pageObject';
import { resolveControl } from './controls';
import { resolveSmart } from './smart';
import {
  HEADER_CHAIN,
  highlightsChain,
  pathChain,
  recordScope,
  relatedListHeaderChain,
  type RegionCandidate,
} from './regions';

export class LocatorNotFoundError extends Error {
  constructor(
    readonly target: Target,
    readonly tried: StrategyName[],
    detail: string,
  ) {
    super(`Could not locate ${describeTarget(target)} (tried ${tried.join(' → ')}): ${detail}`);
    this.name = 'LocatorNotFoundError';
  }
}

export function describeTarget(t: Target): string {
  switch (t.kind) {
    case 'sfField':
      if (t.area === 'header') return `${t.object} header ${t.field}`;
      if (t.area === 'highlights') return `${t.object} highlights field ${t.field}`;
      return `field ${t.object}.${t.field}`;
    case 'smart':
      return t.name;
    case 'sfControl':
      return `${t.role} "${t.name}"${t.within ? ` in the ${t.within.kind}${t.within.label ? ` "${t.within.label}"` : ''}` : ''}`;
    case 'sfPath':
      return t.stage ? `${t.object} path stage "${t.stage}"` : `${t.object} path (current stage)`;
    case 'sfButton':
      return `button "${t.name}"`;
    case 'sfAction':
      return `action "${t.name}"`;
    case 'sfTab':
      return `tab "${t.name}"`;
    case 'sfRelatedList':
      return `${t.relationship} related list`;
    case 'sfListView':
      return `${t.object} list view`;
    case 'poField':
      return `page object ${t.pageObject.path}#${t.pageObject.element ?? ''}`;
  }
}

export function layoutModeFor(ctx: PageContext): LayoutMode {
  return ctx.mode === 'edit' ? 'Edit' : ctx.mode === 'view' ? 'View' : 'Create';
}

/** Label of the layout item that holds `field` (compound items such as "Name" or "Address" included). */
export function layoutItemLabel(layout: LayoutMeta | null, field: string): string | null {
  const f = field.toLowerCase();
  for (const s of layout?.sections ?? [])
    for (const row of s.rows)
      for (const item of row)
        if (item.fields.some((x) => x.toLowerCase() === f)) return item.label || null;
  return null;
}

/** Whether `field` shares its layout item with others (Name, Address): resolve a sub-input inside. */
function isCompound(layout: LayoutMeta | null, field: string): boolean {
  const f = field.toLowerCase();
  for (const s of layout?.sections ?? [])
    for (const row of s.rows)
      for (const item of row)
        if (item.fields.some((x) => x.toLowerCase() === f)) return item.fields.length > 1;
  return false;
}

interface Labels {
  field: FieldMeta | null;
  itemLabel: string | null;
  fieldLabel: string | null;
  subField: string | null;
}

async function labelsFor(
  object: string,
  fieldName: string,
  ctx: PageContext,
  md: MetadataSource | undefined,
  override: string | undefined,
): Promise<Labels> {
  const field = md ? await md.field(object, fieldName) : null;
  const rt = ctx.recordType && /^012/.test(ctx.recordType) ? ctx.recordType : null;
  const layout = md ? await md.layout(object, layoutModeFor(ctx), rt).catch(() => null) : null;
  const itemLabel = override ?? layoutItemLabel(layout, fieldName);
  const compound =
    isCompound(layout, fieldName) || ((!layout || !itemLabel) && compoundKey(fieldName) !== null);
  return {
    field,
    itemLabel,
    fieldLabel: field?.label ?? null,
    subField: compound ? compoundKey(field?.apiName ?? fieldName) : null,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Label of a highlights field: its compact layout item label, else its field label. */
async function highlightsLabel(
  object: string,
  field: string,
  ctx: PageContext,
  md: MetadataSource | undefined,
): Promise<string> {
  const rt = ctx.recordType && /^012/.test(ctx.recordType) ? ctx.recordType : null;
  const compact = md?.compactLayout ? await md.compactLayout(object, rt).catch(() => null) : null;
  const item = layoutItemLabel(compact, field);
  if (item) return item;
  const meta = md ? await md.field(object, field).catch(() => null) : null;
  return meta?.label ?? field;
}

/** Polls a region chain in the record page scope until one candidate matches one visible element. */
async function resolveRegion(
  target: Target,
  chain: [StrategyName, RegionCandidate[]][],
  page: Surface,
  deadline: number,
  label: string | null,
  field: FieldMeta | null = null,
): Promise<Resolved> {
  for (;;) {
    const scope = await recordScope(page);
    const tried: StrategyName[] = [];
    for (const [name, candidates] of chain) {
      for (const c of candidates) {
        const hit = await single(c(scope.locator));
        if (hit)
          return {
            locator: hit,
            strategy: name,
            tried,
            scope: scope.kind,
            label,
            field,
            subField: null,
          };
      }
      tried.push(name);
    }
    if (Date.now() >= deadline)
      throw new LocatorNotFoundError(target, tried, `not found on the record page`);
    await sleep(250);
  }
}

/** Exactly one visible match, or null. */
async function single(loc: Locator | null): Promise<Locator | null> {
  if (!loc) return null;
  const vis = loc.filter({ visible: true });
  return (await vis.count()) === 1 ? vis : null;
}

/**
 * Resolves a semantic target to a Playwright locator using the ordered strategy chain (spec §5),
 * inside the active context (topmost modal → active console sub-tab → active page).
 * Polls the whole chain until one strategy matches exactly one visible element, or times out.
 */
export async function resolve(
  target: Target,
  pageContext: PageContext,
  page: Surface,
  opts: ResolveOptions = {},
): Promise<Resolved> {
  const timeout = opts.timeoutMs ?? 15_000;
  const deadline = Date.now() + timeout;

  // Record header title and Highlights fields (M12a-5): read-only, in the highlights panel.
  if (target.kind === 'sfField' && (target.area === 'header' || target.area === 'highlights')) {
    const field = opts.metadata
      ? await opts.metadata.field(target.object, target.field).catch(() => null)
      : null;
    if (target.area === 'header')
      return resolveRegion(target, HEADER_CHAIN, page, deadline, field?.label ?? null, field);
    const label = await highlightsLabel(target.object, target.field, pageContext, opts.metadata);
    return resolveRegion(target, highlightsChain(label), page, deadline, label, field);
  }

  if (target.kind === 'smart')
    return resolveSmart(
      target,
      page,
      deadline,
      (tried, detail) => new LocatorNotFoundError(target, tried, detail),
    );

  if (target.kind === 'sfControl')
    return resolveControl(
      target,
      page,
      deadline,
      (tried, detail) => new LocatorNotFoundError(target, tried, detail),
    );

  if (target.kind === 'sfPath')
    return resolveRegion(target, pathChain(target.stage), page, deadline, target.stage ?? null);

  // A related list without a Row Scope: its header link (open the list, read its title).
  if (target.kind === 'sfRelatedList')
    return resolveRegion(
      target,
      relatedListHeaderChain(target.relationship),
      page,
      deadline,
      target.relationship,
    );

  if (target.kind === 'sfField') {
    const labels = await labelsFor(
      target.object,
      target.field,
      pageContext,
      opts.metadata,
      opts.label,
    );
    for (;;) {
      const scope = await activeScope(page);
      const tried: StrategyName[] = [];
      for (const [name, candidates] of FIELD_CHAIN) {
        for (const c of candidates) {
          const hit = await single(
            await c({
              page,
              scope: scope.locator,
              object: target.object,
              field: target.field,
              itemLabel: labels.itemLabel,
              fieldLabel: labels.fieldLabel,
              pageObject: opts.pageObject,
            }),
          );
          if (hit)
            return {
              locator: hit,
              strategy: name,
              tried,
              scope: scope.kind,
              label: labels.itemLabel ?? labels.fieldLabel,
              field: labels.field,
              // accessibleName yields the control itself, already the sub-input.
              subField: name === 'accessibleName' ? null : labels.subField,
            };
        }
        tried.push(name);
      }
      if (Date.now() >= deadline)
        throw new LocatorNotFoundError(
          target,
          tried,
          `no strategy matched exactly one visible element in the active ${scope.kind}` +
            ` (labels: ${labels.itemLabel ?? '-'} / ${labels.fieldLabel ?? '-'})`,
        );
      await sleep(250);
    }
  }

  if (target.kind === 'sfButton') {
    let overflowOpened = false;
    for (;;) {
      const scope = await activeScope(page);
      const tried: StrategyName[] = [];
      for (const [name, candidates] of BUTTON_CHAIN) {
        for (const c of candidates) {
          const hit = await single(
            await c({ page, scope: scope.locator, name: target.name, pageObject: opts.pageObject }),
          );
          if (hit)
            return {
              locator: hit,
              strategy: name,
              tried,
              scope: scope.kind,
              label: target.name,
              field: null,
              subField: null,
            };
        }
        tried.push(name);
      }
      if (Date.now() >= deadline)
        throw new LocatorNotFoundError(target, tried, `not found in the active ${scope.kind}`);
      // Record actions beyond the first few live in the overflow menu; open it once and retry.
      if (!overflowOpened) {
        const more = scope.locator
          .getByRole('button', { name: /^Show (\d+ )?more actions$/ })
          .filter({ visible: true });
        if ((await more.count()) > 0) {
          overflowOpened = true;
          await more.first().click();
          continue;
        }
      }
      await sleep(250);
    }
  }

  if (target.kind === 'sfAction')
    return resolve(
      { kind: 'sfButton', name: target.name, object: target.object },
      pageContext,
      page,
      opts,
    );

  if (target.kind === 'sfTab') {
    for (;;) {
      const scope = await activeScope(page);
      for (const loc of [
        scope.locator.getByRole('tab', { name: target.name, exact: true }),
        page.getByRole('tab', { name: target.name, exact: true }),
      ]) {
        const hit = await single(loc);
        if (hit)
          return {
            locator: hit,
            strategy: 'accessibleName',
            tried: [],
            scope: scope.kind,
            label: target.name,
            field: null,
            subField: null,
          };
      }
      if (Date.now() >= deadline)
        throw new LocatorNotFoundError(target, ['accessibleName'], 'no such tab');
      await sleep(250);
    }
  }

  if (target.kind === 'poField') {
    const po = opts.pageObjectDef;
    if (!po)
      throw new LocatorNotFoundError(
        target,
        [],
        `page object ${target.pageObject.path} is not loaded`,
      );
    const item = poItem(po, target.pageObject.element ?? '');
    if (isPoTable(item))
      throw new LocatorNotFoundError(
        target,
        [],
        `${po.name}.${item.name} is a table: use Row Scope`,
      );
    const m = await resolvePoLocators(page, po, item, Math.max(200, deadline - Date.now()));
    const hit = item.locators[m.index];
    return {
      locator: m.locator,
      strategy: 'pageObject',
      matchedIndex: m.index,
      ...(hit ? { matched: `${hit.kind} ${JSON.stringify(hit.value)}` } : {}),
      tried: [],
      scope: 'page',
      label: item.label ?? item.name,
      field: null,
      subField: null,
    };
  }

  throw new LocatorNotFoundError(
    target,
    [],
    `${describeTarget(target)} is a table: add a Row Scope`,
  );
}

/** One row of the Builder's locator preview: what a strategy matches right now. */
export interface LocatorCandidate {
  strategy: StrategyName;
  /** Human-readable description of the query (preview only; never persisted in steps). */
  query: string;
  /** Visible matches in the active scope. */
  count: number;
}

/**
 * Evaluates every candidate of the strategy chain once (no polling) and reports how many visible
 * elements each matches. The first row with `count === 1` is what `resolve` would pick.
 */
export async function listCandidates(
  target: Target,
  pageContext: PageContext,
  page: Surface,
  opts: ResolveOptions = {},
): Promise<LocatorCandidate[]> {
  const scope = await activeScope(page);
  const out: LocatorCandidate[] = [];
  const add = async (strategy: StrategyName, loc: Locator | null) => {
    if (!loc) return;
    const count = await loc
      .filter({ visible: true })
      .count()
      .catch(() => 0);
    out.push({ strategy, query: String(loc), count });
  };
  if (target.kind === 'sfField') {
    const l = await labelsFor(target.object, target.field, pageContext, opts.metadata, opts.label);
    for (const [name, candidates] of FIELD_CHAIN)
      for (const c of candidates)
        await add(
          name,
          await c({
            page,
            scope: scope.locator,
            object: target.object,
            field: target.field,
            itemLabel: l.itemLabel,
            fieldLabel: l.fieldLabel,
            pageObject: opts.pageObject,
          }),
        );
  } else if (target.kind === 'sfButton') {
    for (const [name, candidates] of BUTTON_CHAIN)
      for (const c of candidates)
        await add(
          name,
          await c({ page, scope: scope.locator, name: target.name, pageObject: opts.pageObject }),
        );
  }
  return out;
}
