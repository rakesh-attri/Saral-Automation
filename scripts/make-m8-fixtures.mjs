// Writes fixtures/data/leads.xlsx: the data-driven Lead test's rows (M8 e2e and Studio flow).
// Run: node scripts/make-m8-fixtures.mjs  (the file is committed; rerun only to change it).
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import ExcelJS from 'exceljs';

const out = resolve(import.meta.dirname, '../fixtures/data/leads.xlsx');
const rows = [
  ['M8 Lead 1', 'M8 Data One', 'Open - Not Contacted'],
  ['M8 Lead 2', 'M8 Data Two', 'Working - Contacted'],
  ['M8 Lead 3', 'M8 Data Three', 'Open - Not Contacted'],
  ['M8 Lead 4', 'M8 Data Four', 'Working - Contacted'],
  ['M8 Lead 5', 'M8 Data Five', 'Closed - Not Converted'],
];
const wb = new ExcelJS.Workbook();
wb.creator = 'SaralAutomation';
wb.created = new Date(Date.UTC(2026, 11, 12));
wb.modified = wb.created;
const ws = wb.addWorksheet('Leads');
ws.addRow(['LastName', 'Company', 'Status']);
for (const r of rows) ws.addRow(r);
ws.getRow(1).font = { bold: true };
ws.columns.forEach((c) => (c.width = 24));
const notes = wb.addWorksheet('Notes');
notes.addRow(['Rows 2-6 of the Leads sheet feed the M8 data-driven Lead test (range A1:C6).']);
await mkdir(dirname(out), { recursive: true });
await wb.xlsx.writeFile(out);
console.log(`wrote ${out}`);
