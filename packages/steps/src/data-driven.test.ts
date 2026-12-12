import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { runSteps } from './test-util';

const csv = 'LastName,Company,Status\nAda,M8 A,Open\nBob,M8 B,Closed\nCy,M8 C,Open\n';

describe('data-driven runs (Data source)', () => {
  it('runs once per row with columns as variables; one result per row', async () => {
    const r = await runSteps(
      [
        { id: 's_a', type: 'assert', actual: '{Company}', op: 'contains', expected: 'M8' },
        {
          id: 's_b',
          type: 'assert',
          actual: '{DataRow.LastName}',
          op: 'equals',
          expected: '{LastName}',
        },
        { id: 's_c', type: 'assert', actual: '{DataRowNumber}', op: 'notEquals', expected: '2' },
      ],
      {},
      { test: { data: { file: 'data/leads.csv' } }, files: { 'data/leads.csv': csv } },
    );
    expect(r.rows?.map((x) => [x.index, x.status])).toEqual([
      [1, 'passed'],
      [2, 'failed'],
      [3, 'passed'],
    ]);
    expect(r.status).toBe('failed');
    expect(r.steps.map((s) => s.label)).toEqual([
      'Row 1 · LastName=Ada, Company=M8 A, Status=Open',
      'Row 2 · LastName=Bob, Company=M8 B, Status=Closed',
      'Row 3 · LastName=Cy, Company=M8 C, Status=Open',
    ]);
    expect(r.rows?.[0]?.values).toEqual({ LastName: 'Ada', Company: 'M8 A', Status: 'Open' });
  });
  it('applies the row filter and an xlsx sheet range', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Leads');
    ws.addRow(['title row']);
    ws.addRow(['LastName', 'Status', 'Ignored']);
    ws.addRow(['Ada', 'Open', 'x']);
    ws.addRow(['Bob', 'Closed', 'y']);
    ws.addRow(['Cy', 'Open', 'z']);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const r = await runSteps(
      [{ id: 's_a', type: 'assert', actual: '{Status}', op: 'equals', expected: 'Open' }],
      {},
      {
        test: {
          data: {
            file: 'data/leads.xlsx',
            sheet: 'Leads',
            range: 'A2:B5',
            filter: '{Status = "Open"}',
          },
        },
        files: { 'data/leads.xlsx': bytes },
      },
    );
    expect(r.status).toBe('passed');
    expect(r.rows?.map((x) => x.values['LastName'])).toEqual(['Ada', 'Cy']);
    expect(r.rows?.[0]?.values).not.toHaveProperty('Ignored');
  });
  it('fails with no rows', async () => {
    const r = await runSteps(
      [],
      {},
      {
        test: { data: { file: 'data/e.json' } },
        files: { 'data/e.json': '[]' },
      },
    );
    expect(r.status).toBe('failed');
    expect(r.error?.message).toMatch(/no rows/);
  });
});
