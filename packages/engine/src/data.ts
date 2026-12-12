import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';
import type { DataSource } from '@saral/model';

/** A data row: column name → value (text, number, boolean or date text). */
export type DataRow = Record<string, unknown>;

/** Resolves a project-relative path, refusing paths that leave the project. */
export function projectFile(projectRoot: string, file: string): string {
  const abs = resolve(projectRoot, file);
  const rel = relative(resolve(projectRoot), abs);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${file} is outside the project`);
  return abs;
}

interface Box {
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}

const colNumber = (letters: string) =>
  [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

/** `A1:C6` → 1-based inclusive bounds. */
export function parseRange(range: string): Box {
  const m = /^([A-Za-z]+)(\d+):([A-Za-z]+)(\d+)$/.exec(range.trim());
  if (!m) throw new Error(`Range "${range}": expected A1 notation such as A1:C6`);
  const [c1, r1, c2, r2] = [
    colNumber(m[1] ?? ''),
    Number(m[2]),
    colNumber(m[3] ?? ''),
    Number(m[4]),
  ];
  return { c1: Math.min(c1, c2), r1: Math.min(r1, r2), c2: Math.max(c1, c2), r2: Math.max(r1, r2) };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Excel cell value → plain value (formula results, rich text, links, dates as text). */
function cellValue(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const date = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    const time = v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds();
    return time
      ? `${date}T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}Z`
      : date;
  }
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return cellValue(v.text as ExcelJS.CellValue);
    if ('error' in v) return '';
    return '';
  }
  return v;
}

/** Grid → records: first row is the header; blank header columns and blank rows are dropped. */
function records(grid: unknown[][]): DataRow[] {
  const [head, ...body] = grid;
  if (!head) return [];
  const cols = head.map((h) => String(h ?? '').trim());
  return body
    .filter((r) => r.some((v) => v !== '' && v !== null && v !== undefined))
    .map((r) => {
      const row: DataRow = {};
      cols.forEach((c, i) => {
        if (c) row[c] = r[i] ?? '';
      });
      return row;
    });
}

function cut(grid: unknown[][], range: string | undefined): unknown[][] {
  if (!range) return grid;
  const b = parseRange(range);
  const out: unknown[][] = [];
  for (let r = b.r1; r <= b.r2; r++) {
    const src = grid[r - 1] ?? [];
    const row: unknown[] = [];
    for (let c = b.c1; c <= b.c2; c++) row.push(src[c - 1] ?? '');
    out.push(row);
  }
  return out;
}

async function readWorkbook(abs: string): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(abs);
  return wb;
}

function sheetOf(wb: ExcelJS.Workbook, name: string | undefined, file: string): ExcelJS.Worksheet {
  const ws = name ? wb.getWorksheet(name) : wb.worksheets[0];
  if (!ws)
    throw new Error(
      name
        ? `${file}: no sheet "${name}" (sheets: ${wb.worksheets.map((w) => w.name).join(', ')})`
        : `${file}: no sheets`,
    );
  return ws;
}

function sheetGrid(ws: ExcelJS.Worksheet): unknown[][] {
  const grid: unknown[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, r) => {
    const cells: unknown[] = [];
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      cells[c - 1] = cellValue(cell.value);
    });
    grid[r - 1] = Array.from(cells, (v) => v ?? '');
  });
  return Array.from(grid, (r) => r ?? []);
}

/** Every row of the source as records (before the row filter). */
async function readGrid(projectRoot: string, src: DataSource): Promise<DataRow[]> {
  const abs = projectFile(projectRoot, src.file);
  const ext = extname(abs).toLowerCase();
  if (ext === '.xlsx') {
    const wb = await readWorkbook(abs);
    return records(cut(sheetGrid(sheetOf(wb, src.sheet, src.file)), src.range));
  }
  const text = (await readFile(abs, 'utf8')).replace(/^\uFEFF/, '');
  if (ext === '.csv') {
    const grid = parseCsv(text, { relax_column_count: true, skip_empty_lines: true }) as string[][];
    return records(cut(grid, src.range));
  }
  if (ext === '.json') {
    const data: unknown = JSON.parse(text);
    const list =
      Array.isArray(data) || !src.sheet
        ? data
        : (data as Record<string, unknown> | null)?.[src.sheet];
    if (!Array.isArray(list))
      throw new Error(
        `${src.file}: expected a list of records${src.sheet ? ` under "${src.sheet}"` : ''}`,
      );
    return list.map((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r))
        throw new Error(`${src.file}: item ${i + 1} is not a record`);
      return r as DataRow;
    });
  }
  throw new Error(`${src.file}: data files are .xlsx, .csv or .json`);
}

/**
 * Data source rows: the records of the sheet (or CSV / JSON list) inside `range`, keyed by the
 * header row, then the rows `filter` keeps.
 */
export async function loadRows(
  projectRoot: string,
  src: DataSource,
  filter?: (row: DataRow) => boolean,
): Promise<DataRow[]> {
  const rows = await readGrid(projectRoot, src);
  return filter ? rows.filter(filter) : rows;
}

/** Data file viewer: sheet names, columns and the first rows. */
export interface DataPreview {
  sheets: string[];
  sheet: string | null;
  columns: string[];
  rows: DataRow[];
  total: number;
}

export async function previewData(
  projectRoot: string,
  file: string,
  sheet?: string,
  limit = 50,
): Promise<DataPreview> {
  let sheets: string[] = [];
  let chosen: string | null = null;
  if (extname(file).toLowerCase() === '.xlsx') {
    const wb = await readWorkbook(projectFile(projectRoot, file));
    sheets = wb.worksheets.map((w) => w.name);
    chosen = sheet && sheets.includes(sheet) ? sheet : (sheets[0] ?? null);
  }
  const rows = await readGrid(projectRoot, { file, ...(chosen ? { sheet: chosen } : {}) });
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return { sheets, sheet: chosen, columns, rows: rows.slice(0, limit), total: rows.length };
}

/** Write Excel modes. */
export type WriteMode = 'replace' | 'append' | 'update';

const plain = (v: unknown): ExcelJS.CellValue =>
  v === null || v === undefined
    ? ''
    : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string'
      ? v
      : v instanceof Date
        ? v
        : JSON.stringify(v);

/**
 * Write Excel: `replace` rewrites the sheet with the rows; `append` adds them under the existing
 * rows (new columns are added to the header); `update` sets the first row's values on every
 * existing row `where` keeps. Returns the number of rows written or updated.
 */
export async function writeRows(
  projectRoot: string,
  file: string,
  sheet: string,
  rows: DataRow[],
  mode: WriteMode,
  where?: (row: DataRow) => boolean,
): Promise<number> {
  const abs = projectFile(projectRoot, file);
  const wb = new ExcelJS.Workbook();
  const exists = await stat(abs).then(
    (s) => s.isFile(),
    () => false,
  );
  if (exists) await wb.xlsx.readFile(abs);
  let ws = wb.getWorksheet(sheet);
  if (ws && mode === 'replace') {
    wb.removeWorksheet(ws.id);
    ws = undefined;
  }
  ws ??= wb.addWorksheet(sheet);
  const header = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1).map((v) => String(v ?? ''));
  const columns = header.filter(Boolean).length ? [...header] : [];
  let count = 0;
  if (mode === 'update') {
    if (!where) throw new Error('Write Excel update needs a "where" expression');
    const values = rows[0] ?? {};
    for (const k of Object.keys(values)) if (!columns.includes(k)) columns.push(k);
    columns.forEach((c, i) => (ws.getRow(1).getCell(i + 1).value = c));
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const rec: DataRow = {};
      columns.forEach((c, i) => (rec[c] = cellValue(row.getCell(i + 1).value)));
      if (!where(rec)) continue;
      for (const [k, v] of Object.entries(values))
        row.getCell(columns.indexOf(k) + 1).value = plain(v);
      count++;
    }
  } else {
    for (const rec of rows)
      for (const k of Object.keys(rec)) if (!columns.includes(k)) columns.push(k);
    columns.forEach((c, i) => (ws.getRow(1).getCell(i + 1).value = c));
    for (const rec of rows) {
      ws.addRow(columns.map((c) => plain(rec[c])));
      count++;
    }
  }
  await mkdir(dirname(abs), { recursive: true });
  await wb.xlsx.writeFile(abs);
  return count;
}
