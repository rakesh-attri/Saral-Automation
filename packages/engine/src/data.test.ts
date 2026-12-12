import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { loadRows, parseRange, previewData, projectFile } from './data';

async function project(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'saral-data-'));
  for (const [k, v] of Object.entries(files)) {
    await import('node:fs/promises').then((fs) =>
      fs.mkdir(join(root, k, '..'), { recursive: true }),
    );
    await writeFile(join(root, k), v);
  }
  return root;
}

describe('data sources', () => {
  it('parses A1 ranges (any corner order, multi-letter columns)', () => {
    expect(parseRange('A1:C6')).toEqual({ c1: 1, r1: 1, c2: 3, r2: 6 });
    expect(parseRange('AA10:b2')).toEqual({ c1: 2, r1: 2, c2: 27, r2: 10 });
    expect(() => parseRange('A:C')).toThrow(/A1 notation/);
  });
  it('reads CSV with quotes, BOM and blank lines; a range cuts the grid', async () => {
    const root = await project({
      'data/a.csv': '\uFEFFName,Note,Skip\n"Doe, Jane","said ""hi""",x\n\nBob,,y\n',
    });
    expect(await loadRows(root, { file: 'data/a.csv' })).toEqual([
      { Name: 'Doe, Jane', Note: 'said "hi"', Skip: 'x' },
      { Name: 'Bob', Note: '', Skip: 'y' },
    ]);
    expect(await loadRows(root, { file: 'data/a.csv', range: 'A1:B2' })).toEqual([
      { Name: 'Doe, Jane', Note: 'said "hi"' },
    ]);
  });
  it('reads JSON lists and named lists', async () => {
    const root = await project({
      'data/a.json': JSON.stringify({ Leads: [{ A: 1 }, { A: 2 }] }),
      'data/b.json': '[{"A":1},3]',
    });
    expect(
      await loadRows(root, { file: 'data/a.json', sheet: 'Leads' }, (r) => r['A'] === 2),
    ).toEqual([{ A: 2 }]);
    await expect(loadRows(root, { file: 'data/a.json' })).rejects.toThrow(/list of records/);
    await expect(loadRows(root, { file: 'data/b.json' })).rejects.toThrow(/item 2 is not a record/);
  });
  it('reads xlsx: formulas, dates, rich text; names the sheets when one is missing', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S1');
    ws.addRow(['N', 'Twice', 'When', 'Rich']);
    ws.addRow([
      2,
      { formula: 'A2*2', result: 4 },
      new Date(Date.UTC(2026, 11, 24)),
      { richText: [{ text: 'a' }, { text: 'b' }] },
    ]);
    wb.addWorksheet('S2');
    const root = await project({ 'data/x.xlsx': new Uint8Array(await wb.xlsx.writeBuffer()) });
    expect(await loadRows(root, { file: 'data/x.xlsx' })).toEqual([
      { N: 2, Twice: 4, When: '2026-12-24', Rich: 'ab' },
    ]);
    await expect(loadRows(root, { file: 'data/x.xlsx', sheet: 'Nope' })).rejects.toThrow(
      'no sheet "Nope" (sheets: S1, S2)',
    );
    const p = await previewData(root, 'data/x.xlsx');
    expect(p).toMatchObject({
      sheets: ['S1', 'S2'],
      sheet: 'S1',
      columns: ['N', 'Twice', 'When', 'Rich'],
      total: 1,
    });
  });
  it('keeps paths inside the project', () => {
    expect(() => projectFile('/p', '../etc/x')).toThrow(/outside the project/);
  });
});
