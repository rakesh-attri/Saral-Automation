import { describe, expect, it } from 'vitest';
import {
  PageObjectRefSchema,
  PageObjectSchema,
  StepSchema,
  TestCaseSchema,
  findUsages,
  renamePageObjectRefs,
} from './index';

const PO = {
  name: 'Invoices',
  url: '/apex/Invoices',
  elements: [
    { name: 'amount', locators: [{ kind: 'shadowPath', value: ['c-card', 'input'] }] },
    { name: 'note', locators: [{ kind: 'js', value: 'return root.querySelector("#n")' }] },
  ],
  tables: [{ name: 'lines', locators: [{ kind: 'css', value: 'table.lines' }] }],
};

describe('Page objects', () => {
  it('validate with defaults, ranked locators and unique names', () => {
    const po = PageObjectSchema.parse(PO);
    expect(po.elements[0]?.valueType).toBe('text');
    expect(po.elements[0]?.waits).toEqual({ before: 'auto', after: 'auto' });
    expect(po.tables[0]).toMatchObject({ row: 'tbody tr', header: 'thead th', columns: [] });
    expect(() =>
      PageObjectSchema.parse({
        ...PO,
        tables: [{ name: 'amount', locators: [{ kind: 'id', value: 'x' }] }],
      }),
    ).toThrow(/Duplicate name amount/);
    expect(() => PageObjectSchema.parse({ ...PO, url: '(' })).toThrow(/regular expression/);
    expect(() =>
      PageObjectSchema.parse({ name: 'X', elements: [{ name: 'a', locators: [] }] }),
    ).toThrow();
  });

  it('migrates pre-M10 .po.ts refs to .po.yaml with element', () => {
    expect(
      PageObjectRefSchema.parse({ path: 'pageobjects/a/B.po.ts', export: 'B', field: 'f' }),
    ).toEqual({ path: 'pageobjects/a/B.po.yaml', element: 'f' });
    expect(() => PageObjectRefSchema.parse({ path: 'tests/x.yaml' })).toThrow(/po\.yaml/);
  });

  it('Row Scope needs a where condition or an index', () => {
    const base = {
      id: 's_1',
      type: 'ui.action',
      target: { kind: 'sfListView', object: 'Lead' },
      interaction: 'read',
    };
    expect(() => StepSchema.parse({ ...base, row: { paginate: true } })).toThrow(
      /where condition or a row index/,
    );
    const s = StepSchema.parse({ ...base, row: { where: [{ column: 'Name', value: 'A' }] } });
    if (s.type !== 'ui.action') throw new Error('bad parse');
    expect(s.row).toEqual({
      where: [{ column: 'Name', op: 'equals', value: 'A' }],
      paginate: true,
    });
  });

  it('Find Usages and rename / move rewrite every reference', () => {
    const ref = (element?: string) => ({
      path: 'pageobjects/Invoices.po.yaml',
      ...(element ? { element } : {}),
    });
    const test = TestCaseSchema.parse({
      id: 't_1',
      name: 'T',
      steps: [
        {
          id: 's_pc',
          type: 'ui.pageContext',
          connection: 'A',
          page: { kind: 'pageObject', pageObject: ref() },
          steps: [
            {
              id: 's_a',
              type: 'ui.action',
              target: { kind: 'poField', pageObject: ref('amount') },
              interaction: 'read',
            },
            {
              id: 's_b',
              type: 'ui.action',
              target: { kind: 'poField', pageObject: ref('lines') },
              interaction: 'read',
              row: { index: '1' },
            },
          ],
        },
      ],
    });
    const src = { tests: { 'tests/a.test.yaml': test } };
    expect(
      findUsages(src, { kind: 'pageObject', path: 'pageobjects/Invoices.po.yaml' }).map(
        (u) => u.what,
      ),
    ).toEqual(['UI Page Context page object', 'amount', 'Row Scope on lines']);
    expect(
      findUsages(src, {
        kind: 'pageObject',
        path: 'pageobjects/Invoices.po.yaml',
        element: 'amount',
      }),
    ).toHaveLength(1);

    const moved = renamePageObjectRefs(test, {
      from: 'pageobjects/Invoices.po.yaml',
      to: 'pageobjects/billing/Bills.po.yaml',
      element: { from: 'amount', to: 'total' },
    });
    expect(moved.changed).toBe(3);
    expect(JSON.stringify(moved.test)).not.toContain('pageobjects/Invoices.po.yaml');
    expect(
      findUsages(
        { tests: { t: moved.test } },
        { kind: 'pageObject', path: 'pageobjects/billing/Bills.po.yaml', element: 'total' },
      ),
    ).toHaveLength(1);
    expect(renamePageObjectRefs(test, { from: 'pageobjects/Other.po.yaml', to: 'x' }).changed).toBe(
      0,
    );
  });
});
