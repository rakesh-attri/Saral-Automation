import type { PageObject, PoElement, PoLocator, PoTable } from '@saral/model';
import type { Frame, JSHandle, Locator, Page } from 'playwright';
import { framePath, topPage, type Surface } from './frame';
import { activeScope } from './scope';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let jsMarks = 0;

/**
 * Locator for one Page-object locator inside `scope`. Playwright's CSS and text engines pierce
 * open shadow roots, so `css` reaches into custom components too; `shadowPath` pins the path one
 * root at a time. `js` runs its script inside the browser page only (never in Studio or the
 * Engine): the script gets `root` and returns an element, which is marked so a locator can find it.
 */
export async function poLocator(scope: Locator, surface: Surface, l: PoLocator): Promise<Locator> {
  switch (l.kind) {
    case 'id':
      return scope.locator(`[id="${l.value.replace(/["\\]/g, '\\$&')}"]`);
    case 'label':
      return scope.getByLabel(l.value, { exact: true });
    case 'text':
      return scope.getByText(l.value, { exact: true });
    case 'css':
      return scope.locator(l.value);
    case 'xpath':
      return scope.locator(`xpath=${l.value}`);
    case 'shadowPath':
      return l.value.reduce<Locator>((loc, sel) => loc.locator(sel), scope);
    case 'js': {
      const mark = `po${++jsMarks}`;
      // A string evaluates through the browser's debugging protocol, so page CSP does not block it.
      const handle = await surface
        .evaluateHandle(`(function(root){${l.value}\n})(document)`)
        .catch((e: unknown) => {
          throw new Error(`JS locator failed: ${(e as Error).message}`);
        });
      const el = (handle as unknown as JSHandle<Element | null>).asElement();
      if (el) await el.evaluate((n, m) => (n as Element).setAttribute('data-saral-po', m), mark);
      await handle.dispose();
      return surface.locator(`[data-saral-po="${mark}"]`);
    }
  }
}

/** Text of a locator for messages (never persisted in steps). */
export function describePoLocator(l: PoLocator): string {
  return `${l.kind}: ${Array.isArray(l.value) ? l.value.join(' >> ') : l.value}`;
}

/**
 * The surface a Page object lives on: its frame (URL path regex, e.g. a Visualforce page shown
 * in Lightning), else the page. Polls until the frame is attached.
 */
export async function poSurface(
  page: Surface,
  po: PageObject,
  timeoutMs = 15_000,
): Promise<Surface> {
  if (!po.frame) return page;
  const re = new RegExp(po.frame);
  const top = topPage(page);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const hits: Frame[] = top
      .frames()
      .filter((f) => f !== top.mainFrame() && !f.isDetached() && re.test(framePath(f.url())));
    for (const f of hits.reverse()) {
      const el = await f.frameElement().catch(() => null);
      if (el && (await el.isVisible().catch(() => false))) return f;
    }
    if (Date.now() >= deadline)
      throw new Error(
        `Page object ${po.name}: no visible frame matches ${po.frame} (frames: ${
          top
            .frames()
            .slice(1)
            .map((f) => framePath(f.url()))
            .join(', ') || 'none'
        })`,
      );
    await sleep(250);
  }
}

/** Scope inside a surface: a frame's body, or the active Lightning scope of the page. */
async function scopeOf(surface: Surface): Promise<Locator> {
  return 'keyboard' in surface ? (await activeScope(surface)).locator : surface.locator('body');
}

export interface PoMatch {
  locator: Locator;
  /** Index into the element's `locators` that matched. */
  index: number;
  surface: Surface;
}

/**
 * No locator of a page-object element matched exactly one visible element. The message is one
 * plain line (numbered locators with their match counts, an invalid one says so instead of its
 * syntax error and stack); `detail` keeps every
 * locator with its full error for the status history and the log (M12a-3).
 */
export class PoElementNotFoundError extends Error {
  readonly detail: string;
  constructor(
    po: PageObject,
    name: string,
    counts: { locator: PoLocator; count: number; error?: string }[],
  ) {
    const short = counts
      .map(
        (c, i) =>
          `${i + 1}. ${describePoLocator(c.locator)} → ${c.error ? 'not a valid locator' : c.count}`,
      )
      .join('; ');
    super(
      `Could not find ${po.name}.${name}: no locator matched exactly one visible element (${short})`,
    );
    this.name = 'PoElementNotFoundError';
    this.detail = counts
      .map((c) => `${describePoLocator(c.locator)} → ${c.error ?? c.count}`)
      .join('\n');
  }
}

/** Visible-match count of every locator of an element or table (Test locator). */
export async function countPoLocators(
  surface: Surface,
  locators: PoLocator[],
): Promise<{ locator: PoLocator; count: number; error?: string }[]> {
  const scope = await scopeOf(surface);
  const out: { locator: PoLocator; count: number; error?: string }[] = [];
  for (const l of locators) {
    try {
      const loc = await poLocator(scope, surface, l);
      out.push({ locator: l, count: await loc.filter({ visible: true }).count() });
    } catch (e) {
      out.push({ locator: l, count: 0, error: (e as Error).message });
    }
  }
  return out;
}

/** Ranked resolution: the first locator matching exactly one visible element wins; polls. */
export async function resolvePoLocators(
  page: Surface,
  po: PageObject,
  item: PoElement | PoTable,
  timeoutMs = 15_000,
): Promise<PoMatch> {
  const deadline = Date.now() + timeoutMs;
  const surface = await poSurface(page, po, timeoutMs);
  for (;;) {
    const counts = await countPoLocators(surface, item.locators);
    const i = counts.findIndex((c) => c.count === 1);
    const hit = item.locators[i];
    if (hit) {
      const loc = (await poLocator(await scopeOf(surface), surface, hit)).filter({ visible: true });
      return { locator: loc, index: i, surface };
    }
    if (Date.now() >= deadline) throw new PoElementNotFoundError(po, item.name, counts);
    await sleep(250);
  }
}

export function poItem(po: PageObject, name: string): PoElement | PoTable {
  const hit = po.elements.find((e) => e.name === name) ?? po.tables.find((t) => t.name === name);
  if (!hit)
    throw new Error(
      `Page object ${po.name} has no element or table "${name}" (${[...po.elements, ...po.tables]
        .map((e) => e.name)
        .join(', ')})`,
    );
  return hit;
}

export const isPoTable = (item: PoElement | PoTable): item is PoTable => 'row' in item;

/** Page context check for a Page object: the URL path matches its `url` regex. */
export function poUrlMatches(po: PageObject, page: Page): boolean {
  return !po.url || new RegExp(po.url).test(new URL(page.url()).pathname);
}
