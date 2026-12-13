import type { PageObject, PoTable, Target } from '@saral/model';
import type { Locator } from 'playwright';
import { topPage, type Surface } from './frame';
import { poItem, isPoTable, resolvePoLocators } from './pageObject';
import { activeScope } from './scope';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const css = (s: string) => s.replace(/["\\]/g, '\\$&');

/**
 * A table the Row Scope and table asserts work on. `grid`: an HTML table (`lightning-datatable`
 * in list views and related-list pages, or a Page-object table). `tiles`: a related list shown
 * as preview cards on a record page (title + label/value pairs).
 */
export interface TableHandle {
  kind: 'grid' | 'tiles';
  /** Whether `loadMore` adds rows below the loaded ones (scrolling) instead of replacing them. */
  appends: boolean;
  root: Locator;
  describe: string;
  columns(): Promise<string[]>;
  /** Data rows currently loaded. */
  rows(): Locator;
  /** Cell of `column` in `row`; null when the table has no such column. */
  cell(row: Locator, column: string): Promise<Locator | null>;
  /** The row's action-menu button. */
  rowAction(row: Locator): Locator;
  heading(): Promise<string>;
  /** Loads more rows (scroll, next page, View All). Returns whether anything changed. */
  loadMore(): Promise<boolean>;
}

/** First non-empty line of an element's text (drops assistive text such as "Sort by:"). */
export async function cellText(loc: Locator): Promise<string> {
  const t = await loc.innerText({ timeout: 5000 }).catch(() => '');
  const lines = t
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  return lines[0] ?? '';
}

/** Column label of a header cell: `aria-label`, `title`, else its text without sort hints. */
async function headerLabel(th: Locator): Promise<string> {
  const aria = await th.getAttribute('aria-label');
  if (aria) return aria.trim();
  const lines = (await th.innerText().catch(() => ''))
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s && !/^(Sort by:|Sorted|Show .* column actions)/i.test(s));
  return lines[0] ?? (await th.getAttribute('title')) ?? '';
}

const sameColumn = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface GridSpec {
  row: string;
  header: string;
  cell: string;
  columns: string[];
  next?: string | undefined;
}
const LIGHTNING_GRID: GridSpec = {
  row: 'tbody tr',
  header: 'thead th',
  cell: ':scope > th, :scope > td',
  columns: [],
};

function gridHandle(
  root: Locator,
  spec: GridSpec,
  describe: string,
  heading: () => Promise<string>,
  /** Page or frame the table is on (the Next control is looked up there). */
  surface?: Surface,
): TableHandle {
  const rows = () => root.locator(spec.row).filter({ visible: true });
  const columns = async (): Promise<string[]> => {
    if (spec.columns.length) return spec.columns;
    const ths = root.locator(spec.header);
    const n = await ths.count();
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(await headerLabel(ths.nth(i)));
    return out;
  };
  return {
    kind: 'grid',
    appends: !spec.next,
    root,
    describe,
    columns,
    rows,
    async cell(row, column) {
      const i = (await columns()).findIndex((c) => sameColumn(c, column));
      return i < 0 ? null : row.locator(spec.cell).nth(i);
    },
    rowAction: (row) =>
      row
        .locator(
          'lightning-button-menu button, button[aria-haspopup], button:has-text("Show Actions")',
        )
        .last(),
    heading,
    async loadMore() {
      const before = await rows().count();
      const firstBefore = before ? await cellText(rows().first()) : '';
      if (spec.next) {
        const next = (surface ?? root.page()).locator(spec.next).filter({ visible: true }).first();
        if (!(await next.count()) || !(await next.isEnabled().catch(() => false))) return false;
        await next.click();
        for (let i = 0; i < 40; i++) {
          await sleep(250);
          const n = await rows().count();
          if (n !== before || (n && (await cellText(rows().first())) !== firstBefore)) return true;
        }
        return false;
      }
      // Lightning datatables load the next rows when scrolled to the bottom.
      const scrolled = await root
        .evaluate((t) => {
          let s: Element | null = t;
          while (
            s &&
            !(
              s.scrollHeight > s.clientHeight + 2 &&
              /auto|scroll/.test(getComputedStyle(s).overflowY)
            )
          )
            s = s.parentElement;
          const el = s ?? document.scrollingElement;
          if (!el) return false;
          const was = el.scrollTop;
          el.scrollTop = el.scrollHeight;
          return el.scrollTop !== was;
        })
        .catch(() => false);
      if (!scrolled) return false;
      for (let i = 0; i < 24; i++) {
        await sleep(250);
        if ((await rows().count()) > before) return true;
      }
      return false;
    },
  };
}

/** Related list shown as preview tiles: title link + label/value pairs. */
function tileHandle(root: Locator, describe: string, heading: () => Promise<string>): TableHandle {
  const rows = () => root.locator('lst-related-preview-card').filter({ visible: true });
  const labels = async (): Promise<string[]> => {
    const first = rows().first();
    if (!(await first.count())) return [];
    return (await first.locator('dt').allInnerTexts()).map((t) => t.trim().replace(/:$/, ''));
  };
  const handle: TableHandle = {
    kind: 'tiles',
    appends: false,
    root,
    describe,
    rows,
    columns: async () => ['Name', ...(await labels())],
    async cell(row, column) {
      const want = column.trim().replace(/:$/, '').toLowerCase();
      const dts = row.locator('dt');
      const n = await dts.count();
      for (let i = 0; i < n; i++) {
        const label = (await dts.nth(i).innerText()).trim().replace(/:$/, '').toLowerCase();
        if (label === want) return row.locator('dd').nth(i);
      }
      // The tile title is the record name column (`Name`, `Contact Name`, …).
      if (/name$/i.test(want)) return row.locator('.slds-tile__title').first();
      return null;
    },
    rowAction: (row) => row.locator('lst-list-view-row-level-action button').first(),
    heading,
    async loadMore() {
      const all = root
        .locator('a[href*="/related/"]')
        .filter({ hasText: /View All/i })
        .first();
      if (!(await all.count())) return false;
      await all.click();
      return true;
    },
  };
  return handle;
}

export interface TableOptions {
  timeoutMs?: number;
  /** Page object of a `poField` table target. */
  pageObject?: PageObject;
}

/** The record-page "Related" tab, when related lists sit behind it. Returns whether it clicked. */
async function openRelatedTab(page: Surface): Promise<boolean> {
  const scope = (await activeScope(page)).locator;
  const tab = scope.getByRole('tab', { name: 'Related', exact: true }).filter({ visible: true });
  if ((await tab.count()) !== 1 || (await tab.getAttribute('aria-selected')) === 'true')
    return false;
  await tab.click();
  return true;
}

/** Visible datatable / grid in the active scope (list view, related-list page). */
function mainGrid(scope: Locator): Locator {
  return scope
    .locator('lightning-datatable table, table[role="grid"], table.slds-table')
    .filter({ visible: true })
    .first();
}

/**
 * Resolves a table target for Row Scope: a list view, a related list (on the record page or its
 * View All page) or a Page-object table. Polls until the table shows.
 */
export async function tableHandle(
  target: Target,
  page: Surface,
  opts: TableOptions = {},
): Promise<TableHandle> {
  const deadline = Date.now() + (opts.timeoutMs ?? 15_000);
  if (target.kind === 'poField') {
    const po = opts.pageObject;
    if (!po) throw new Error('A page-object table needs its Page object');
    const item = poItem(po, target.pageObject.element ?? '');
    if (!isPoTable(item))
      throw new Error(`${po.name}.${item.name} is an element, not a table: map it under tables`);
    const t: PoTable = item;
    const m = await resolvePoLocators(page, po, t, Math.max(500, deadline - Date.now()));
    return gridHandle(
      m.locator,
      { row: t.row, header: t.header, cell: t.cell, columns: t.columns, next: t.next },
      `${po.name}.${t.name}`,
      async () => '',
      m.surface,
    );
  }
  let relatedTried = false;
  for (;;) {
    const scope = (await activeScope(page)).locator;
    const pageHeading = async () =>
      cellText(scope.locator('.slds-page-header__title, h1').filter({ visible: true }).last());
    if (target.kind === 'sfListView') {
      const grid = mainGrid(scope);
      if (await grid.count())
        return gridHandle(grid, LIGHTNING_GRID, `${target.object} list view`, pageHeading);
    } else if (target.kind === 'sfRelatedList') {
      const rel = css(target.relationship);
      const path = new URL(topPage(page).url()).pathname;
      if (path.includes(`/related/${target.relationship}/view`)) {
        const grid = mainGrid(scope);
        if (await grid.count())
          return gridHandle(
            grid,
            LIGHTNING_GRID,
            `${target.relationship} related list`,
            pageHeading,
          );
      } else {
        const card = scope
          .locator(
            'lst-related-list-single-container, force-related-list-single-container, article',
          )
          .filter({ has: page.locator(`a[href*="/related/${rel}/view"]`) })
          .filter({ visible: true })
          .last();
        if (await card.count()) {
          const heading = async () =>
            (await cellText(card.locator('h2').first())).replace(/\s*\(\d+\+?\)$/, '');
          const grid = card.locator('table').filter({ visible: true }).first();
          if (await grid.count())
            return gridHandle(grid, LIGHTNING_GRID, `${target.relationship} related list`, heading);
          if (await card.locator('lst-related-preview-card').count())
            return tileHandle(card, `${target.relationship} related list`, heading);
          // An empty related list: a handle with no rows.
          if (Date.now() > deadline - 2000)
            return tileHandle(card, `${target.relationship} related list`, heading);
        } else if (!relatedTried) {
          relatedTried = await openRelatedTab(page);
          if (relatedTried) continue;
        }
      }
    } else throw new Error(`${target.kind} is not a table target`);
    if (Date.now() >= deadline)
      throw new Error(
        target.kind === 'sfListView'
          ? `No list view table on the page for ${target.object}`
          : `No ${target.relationship} related list on the page`,
      );
    await sleep(250);
  }
}
