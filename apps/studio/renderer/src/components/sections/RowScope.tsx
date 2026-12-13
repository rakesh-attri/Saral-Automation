import type { AssertOp, RowScope, RowWhere, UiActionStep } from '@saral/model';

const OPS: AssertOp[] = [
  'equals',
  'contains',
  'matches',
  'notEquals',
  'notContains',
  'empty',
  'notEmpty',
];
const TABLE_ATTRS = ['column', 'columnVisible', 'heading', 'rowCount'] as const;

/** Whether the step's target is a table (Row Scope / table asserts apply). */
export function isTableStep(step: UiActionStep): boolean {
  const k = step.target.kind;
  return (
    k === 'sfListView' || k === 'sfRelatedList' || !!step.row || step.interaction === 'assertTable'
  );
}

/** Row Scope editor: where conditions (or a row number), the cell column and paging. */
export function RowScopeSection({
  step,
  onChange,
}: {
  step: UiActionStep;
  onChange: (s: UiActionStep) => void;
}) {
  if (step.interaction === 'assertTable') {
    const attr = step.attribute ?? 'column';
    return (
      <fieldset className="row-scope" aria-label="Table assert">
        <legend>Table assert</legend>
        <label>
          Check
          <select
            aria-label="Table check"
            value={attr}
            onChange={(e) => onChange({ ...step, attribute: e.target.value })}
          >
            {TABLE_ATTRS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        {(attr === 'column' || attr === 'columnVisible') && (
          <label>
            Column
            <input
              aria-label="Table column"
              value={step.column ?? ''}
              onChange={(e) => onChange({ ...step, column: e.target.value })}
            />
          </label>
        )}
        <label>
          Expected {attr === 'column' ? '(values joined with ;)' : ''}
          <input
            aria-label="Table expected"
            value={step.assertion?.expected ?? ''}
            onChange={(e) =>
              onChange({
                ...step,
                assertion: { op: step.assertion?.op ?? 'equals', expected: e.target.value },
              })
            }
          />
        </label>
      </fieldset>
    );
  }
  const row: RowScope = step.row ?? {
    where: [{ column: '', op: 'equals', value: '' }],
    paginate: true,
  };
  const set = (r: RowScope) => onChange({ ...step, row: r });
  const where = row.where ?? [];
  const setWhere = (i: number, w: RowWhere) =>
    set({ ...row, where: where.map((x, j) => (j === i ? w : x)) });
  const byIndex = row.index !== undefined;
  return (
    <fieldset className="row-scope" aria-label="Row Scope">
      <legend>Row Scope</legend>
      <label>
        <input
          type="checkbox"
          checked={byIndex}
          onChange={(e) => {
            const { index: _i, where: _w, ...rest } = row;
            void _i;
            void _w;
            set(
              e.target.checked
                ? { ...rest, index: '1' }
                : {
                    ...rest,
                    where: where.length ? where : [{ column: '', op: 'equals', value: '' }],
                  },
            );
          }}
        />{' '}
        By row number
      </label>
      {byIndex ? (
        <label>
          Row number
          <input
            aria-label="Row number"
            value={row.index ?? ''}
            onChange={(e) => set({ ...row, index: e.target.value })}
          />
        </label>
      ) : (
        <table aria-label="Row conditions">
          <tbody>
            {where.map((w, i) => (
              <tr key={i}>
                <td>
                  <input
                    aria-label={`Condition ${i + 1} column`}
                    placeholder="Column"
                    value={w.column}
                    onChange={(e) => setWhere(i, { ...w, column: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Condition ${i + 1} operator`}
                    value={w.op}
                    onChange={(e) => setWhere(i, { ...w, op: e.target.value as AssertOp })}
                  >
                    {OPS.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`Condition ${i + 1} value`}
                    placeholder="Value"
                    value={w.value}
                    onChange={(e) => setWhere(i, { ...w, value: e.target.value })}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    disabled={where.length === 1}
                    onClick={() => set({ ...row, where: where.filter((_, j) => j !== i) })}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>
                <button
                  type="button"
                  onClick={() =>
                    set({ ...row, where: [...where, { column: '', op: 'equals', value: '' }] })
                  }
                >
                  Add condition
                </button>
              </td>
            </tr>
          </tfoot>
        </table>
      )}
      <label>
        Cell (column)
        <input
          aria-label="Cell column"
          placeholder="the row itself"
          value={row.cell ?? ''}
          onChange={(e) => {
            const { cell: _c, ...rest } = row;
            void _c;
            set(e.target.value ? { ...rest, cell: e.target.value } : rest);
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={row.paginate}
          onChange={(e) => set({ ...row, paginate: e.target.checked })}
        />{' '}
        Scroll / page until found
      </label>
    </fieldset>
  );
}
