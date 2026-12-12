import { describe, expect, it } from 'vitest';
import { loadRows } from '@saral/engine';
import { runSteps, unitProject } from '../test-util';

describe('Write Excel', () => {
  it('appends, updates where a condition holds, and replaces', async () => {
    const root = await unitProject();
    const write = (extra: object, rows: unknown) =>
      runSteps(
        [
          {
            id: 's_w',
            type: 'writeExcel',
            file: 'results/out.xlsx',
            sheet: 'Leads',
            rows: '{rows}',
            ...extra,
          },
        ],
        { rows },
        { projectRoot: root },
      );
    await write({ mode: 'append' }, [{ Name: 'Ada', Status: 'New' }]);
    await write({ mode: 'append' }, [{ Name: 'Bob', Status: 'New', Score: 3 }]);
    const src = { file: 'results/out.xlsx', sheet: 'Leads' } as never;
    expect(await loadRows(root, src)).toEqual([
      { Name: 'Ada', Status: 'New', Score: '' },
      { Name: 'Bob', Status: 'New', Score: 3 },
    ]);
    const u = await write({ mode: 'update', where: '{Name = "Bob"}' }, { Status: 'Done' });
    expect(u.steps[0]?.output).toBe(1);
    expect((await loadRows(root, src)).map((r) => r['Status'])).toEqual(['New', 'Done']);
    await write({ mode: 'replace' }, [{ Only: 1 }]);
    expect(await loadRows(root, src)).toEqual([{ Only: 1 }]);
  });
  it('refuses paths outside the project', async () => {
    const r = await runSteps(
      [{ id: 's_w', type: 'writeExcel', file: '../x.xlsx', rows: '{rows}' }],
      { rows: [] },
    );
    expect(r.steps[0]?.error?.message).toMatch(/outside the project/);
  });
});
