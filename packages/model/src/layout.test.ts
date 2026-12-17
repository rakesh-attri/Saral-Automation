import { describe, expect, it } from 'vitest';
import {
  baselineFromLightningPage,
  compareLayouts,
  LayoutBaselineSchema,
  kindOf,
  type FieldMeta,
  type LayoutBaseline,
  type LightningPageMeta,
} from './index';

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

const fm = (apiName: string, o: Partial<FieldMeta> = {}): FieldMeta => ({
  apiName,
  label: apiName,
  dataType: 'String',
  length: null,
  precision: null,
  scale: null,
  required: false,
  createable: true,
  updateable: true,
  calculated: false,
  custom: false,
  nameField: false,
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
  ...o,
});

describe('baselineFromLightningPage', () => {
  const lead = {
    apiName: 'Lead',
    fields: [
      fm('Name', { label: 'Full Name', createable: false, updateable: false }),
      fm('FirstName', { compoundFieldName: 'Name' }),
      fm('LastName', { compoundFieldName: 'Name', required: true }),
      fm('Status', { label: 'Lead Status', required: true }),
      fm('Phone'),
      fm('Rating'),
      fm('Industry'),
      fm('CreatedDate', { createable: false, updateable: false }),
    ],
  };
  const page: LightningPageMeta = {
    name: 'Lead_Dynamic_Forms',
    object: 'Lead',
    lastModified: null,
    sections: [
      {
        heading: 'Lead Details',
        conditional: false,
        fields: [
          { field: 'Name', behavior: 'none', conditional: false },
          { field: 'Status', behavior: 'none', conditional: false },
          { field: 'Phone', behavior: 'required', conditional: false },
          { field: 'Rating', behavior: 'readonly', conditional: false },
          { field: 'CreatedDate', behavior: 'none', conditional: false },
        ],
      },
      {
        heading: 'More',
        conditional: false,
        fields: [{ field: 'Industry', behavior: 'none', conditional: true }],
      },
    ],
  };

  it('maps page settings and field rules; compound fields use their parts', () => {
    const b = baselineFromLightningPage(page, lead, 'new');
    expect(b).toMatchObject({
      object: 'Lead',
      source: 'lightningPage',
      lightningPage: 'Lead_Dynamic_Forms',
    });
    expect(at(b, 0).fields).toEqual([
      {
        field: 'Name',
        label: 'Full Name',
        parts: ['FirstName', 'LastName'],
        required: true,
        readOnly: false,
      },
      { field: 'Status', label: 'Lead Status', required: true, readOnly: false },
      { field: 'Phone', required: true, readOnly: false },
      { field: 'Rating', required: false, readOnly: true },
      { field: 'CreatedDate', required: false, readOnly: true },
    ]);
    expect(fieldAt(b, 1, 0).conditional).toBe(true);
    expect(fieldAt(baselineFromLightningPage(page, lead, 'view'), 0, 0).required).toBeNull();
  });

  it('does not report a conditional field or section the page leaves out', () => {
    const expected = baselineFromLightningPage(page, lead, 'new');
    const actual = structuredClone(expected);
    actual.sections = actual.sections.slice(0, 1);
    for (const s of actual.sections) for (const f of s.fields) delete f.conditional;
    expect(compareLayouts(expected, actual)).toEqual([]);
    const strict = structuredClone(expected);
    fieldAt(strict, 1, 0).conditional = false;
    expect(compareLayouts(strict, actual).map((d) => d.message)).toEqual([
      'Section "More" is missing',
      'Field Industry is missing (expected in section "More")',
    ]);
  });
});

describe('Layout baseline files', () => {
  it('are a managed kind and validate', () => {
    expect(kindOf('layouts/sales/Lead.layout.yaml')).toBe('layout');
    expect(LayoutBaselineSchema.safeParse(base).success).toBe(true);
    expect(LayoutBaselineSchema.safeParse({ ...base, mode: 'list' }).success).toBe(false);
  });
});
