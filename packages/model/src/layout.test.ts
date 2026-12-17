import { describe, expect, it } from 'vitest';
import { compareLayouts, LayoutBaselineSchema, kindOf, type LayoutBaseline } from './index';

const base: LayoutBaseline = {
  object: 'Lead',
  mode: 'new',
  sections: [
    {
      heading: 'Info',
      fields: [
        { field: 'Name', parts: ['FirstName', 'LastName'], required: true, readOnly: false },
        { field: 'Company', required: true, readOnly: false },
        { field: 'Phone', required: false, readOnly: false },
      ],
    },
    { heading: 'More', fields: [{ field: 'Website', readOnly: false }] },
  ],
};
const clone = (): LayoutBaseline => structuredClone(base);
/** Section `i`, field `j` of a baseline (throws when missing). */
function at(b: LayoutBaseline, i: number) {
  const s = b.sections[i];
  if (!s) throw new Error(`no section ${i}`);
  return s;
}
function fieldAt(b: LayoutBaseline, i: number, j: number) {
  const f = at(b, i).fields[j];
  if (!f) throw new Error(`no field ${i}.${j}`);
  return f;
}

describe('compareLayouts', () => {
  it('finds no difference against itself; compound parts and labels match', () => {
    const a = clone();
    at(a, 0).fields[0] = { field: 'LastName', required: true, readOnly: false };
    expect(compareLayouts(base, a)).toEqual([]);
  });

  it('lists section, order, required and read-only differences', () => {
    const a = clone();
    at(a, 0).fields.reverse();
    fieldAt(a, 0, 0).required = true; // Phone
    fieldAt(a, 0, 1).readOnly = true; // Company
    at(a, 1).heading = 'Extra';
    const d = compareLayouts(base, a).map((x) => x.message);
    expect(d).toEqual(
      expect.arrayContaining([
        'Section "More" is missing',
        'Extra section "Extra"',
        'Field Website is in section "Extra", expected "More"',
        'Field Phone is required, expected not required',
        'Field Company is read-only, expected editable',
        'Field order in section "Info": expected Name, Company, Phone; page shows Phone, Company, Name',
      ]),
    );
    expect(compareLayouts(base, a, { checks: ['required'] }).map((x) => x.check)).toEqual([
      'required',
    ]);
  });

  it('skips unknown required flags and ignored fields', () => {
    const a = clone();
    fieldAt(a, 0, 1).required = null;
    at(a, 0).fields.splice(2, 1);
    expect(compareLayouts(base, a, { ignoreFields: ['Phone'] })).toEqual([]);
  });
});

describe('Layout baseline files', () => {
  it('are a managed kind and validate', () => {
    expect(kindOf('layouts/sales/Lead.layout.yaml')).toBe('layout');
    expect(LayoutBaselineSchema.safeParse(base).success).toBe(true);
    expect(LayoutBaselineSchema.safeParse({ ...base, mode: 'list' }).success).toBe(false);
  });
});
