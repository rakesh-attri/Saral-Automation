import { check, type RunContext, type StepOutcome } from '@saral/engine';
import { cellText, tableHandle, topPage, type Surface, type TableHandle } from '@saral/locators';
import type { PageObject, UiActionStep } from '@saral/model';
import type { Locator } from 'playwright';
import { describeTarget } from './schema';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Rows load after the table frame: wait a moment for the first one. */
async function waitForRows(tb: TableHandle, ms: number): Promise<number> {
  const until = Date.now() + ms;
  for (;;) {
    const n = await tb.rows().count();
    if (n > 0 || Date.now() >= until) return n;
    await sleep(200);
  }
}

async function rowMatches(
  tb: TableHandle,
  row: Locator,
  where: { column: string; op: string; value: string; ignoreCase?: boolean | undefined }[],
): Promise<boolean> {
  for (const w of where) {
    const cell = await tb.cell(row, w.column);
    if (!cell)
      throw new Error(
        `${tb.describe} has no column "${w.column}" (${(await tb.columns()).filter(Boolean).join(', ')})`,
      );
    const actual = await cellText(cell);
    if (!check(actual, w.op as Parameters<typeof check>[1], w.value, { ignoreCase: w.ignoreCase }))
      return false;
  }
  return true;
}

export interface FoundRow {
  tb: TableHandle;
  row: Locator;
  /** 1-based position among the loaded rows. */
  index: number;
}

/** Row Scope: finds the row by index or column values, scrolling / paging when allowed. */
export async function findRow(
  step: UiActionStep,
  ctx: RunContext,
  surface: Surface,
  pageObject: PageObject | undefined,
  left: () => number,
): Promise<FoundRow> {
  const scope = step.row;
  if (!scope) throw new Error('No Row Scope');
  const where = (scope.where ?? []).map((w) => ({ ...w, value: ctx.text(w.value) }));
  const index = scope.index !== undefined ? Number(ctx.text(scope.index)) : undefined;
  if (index !== undefined && (!Number.isInteger(index) || index < 1))
    throw new Error(`Row index must be a whole number from 1 (got "${scope.index}")`);
  const open = () =>
    tableHandle(step.target, surface, { timeoutMs: left(), ...(pageObject ? { pageObject } : {}) });
  let tb = await open();
  await waitForRows(tb, Math.min(5000, left()));
  let checked = 0;
  for (let pages = 0; pages < 200; pages++) {
    const rows = tb.rows();
    const n = await rows.count();
    if (index !== undefined) {
      if (index <= n) return { tb, row: rows.nth(index - 1), index };
    } else {
      // Rows already checked stay loaded when a datatable scrolls; start after them.
      for (let i = tb.appends ? Math.min(checked, n) : 0; i < n; i++)
        if (await rowMatches(tb, rows.nth(i), where)) return { tb, row: rows.nth(i), index: i + 1 };
      checked = n;
    }
    if (!scope.paginate || left() < 500) break;
    const kind = tb.kind;
    if (!(await tb.loadMore())) break;
    ctx.log(kind === 'tiles' ? 'opened View All' : `loaded more rows (${n} before)`);
    if (kind === 'tiles') {
      tb = await open();
      checked = 0;
      await waitForRows(tb, Math.min(8000, left()));
    }
  }
  const sample: string[] = [];
  const rows = tb.rows();
  for (let i = 0; i < Math.min(3, await rows.count()); i++)
    sample.push((await rows.nth(i).innerText()).replace(/\s+/g, ' ').slice(0, 80));
  throw new Error(
    `No row ${index !== undefined ? `number ${index}` : `where ${where.map((w) => `${w.column} ${w.op} "${w.value}"`).join(' and ')}`} in ${describeTarget(step.target)} (${await rows.count()} rows${sample.length ? `: ${sample.join(' | ')}` : ''})`,
  );
}

/** The element a Row Scope step acts on: the cell of `row.cell`, else the row. */
export async function rowElement(found: FoundRow, step: UiActionStep): Promise<Locator> {
  const column = step.row?.cell;
  if (!column) return found.row;
  const cell = await found.tb.cell(found.row, column);
  if (!cell)
    throw new Error(
      `${found.tb.describe} has no column "${column}" (${(await found.tb.columns()).filter(Boolean).join(', ')})`,
    );
  return cell;
}

/** Row action: opens the row's action menu and picks the item. */
export async function rowAction(found: FoundRow, item: string, timeoutMs: number): Promise<void> {
  const btn = found.tb.rowAction(found.row);
  await btn.click({ timeout: timeoutMs });
  const page = topPage(found.row.page());
  await page
    .getByRole('menuitem', { name: item, exact: true })
    .filter({ visible: true })
    .first()
    .click({ timeout: timeoutMs });
}

/** Table assert: a column's values, a column showing, the heading, or the row count. */
export async function tableValue(
  tb: TableHandle,
  attribute: string,
  column: string | undefined,
): Promise<string> {
  await waitForRows(tb, 3000);
  switch (attribute.toLowerCase()) {
    case 'rowcount':
      return String(await tb.rows().count());
    case 'heading':
      return tb.heading();
    case 'columnvisible':
      if (!column) throw new Error('Table assert columnVisible needs a column');
      return String(
        (await tb.columns()).some((c) => c.trim().toLowerCase() === column.trim().toLowerCase()),
      );
    case 'column': {
      if (!column) throw new Error('Table assert column needs a column');
      const rows = tb.rows();
      const out: string[] = [];
      const n = await rows.count();
      for (let i = 0; i < n; i++) {
        const cell = await tb.cell(rows.nth(i), column);
        if (!cell) throw new Error(`${tb.describe} has no column "${column}"`);
        out.push(await cellText(cell));
      }
      return out.join(';');
    }
    default:
      throw new Error(
        `Table assert "${attribute}": use column, columnVisible, heading or rowCount`,
      );
  }
}

export type { StepOutcome };
