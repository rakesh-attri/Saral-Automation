import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProject, loadFile, saveFile } from '@saral/model/node';
import { createDocumentStore } from './documents';
import {
  addPoElement,
  listPageObjects,
  readPageObject,
  renamePageObject,
  savePageObject,
} from './pageObjects';

const el = (name: string) => ({
  name,
  locators: [{ kind: 'id' as const, value: name }],
  valueType: 'text' as const,
  waits: { before: 'auto' as const, after: 'auto' as const },
});

describe('page objects in Studio', () => {
  it('creates from the Saral Recorder, edits as source, renames and moves with every test', async () => {
    const root = join(await mkdtemp(join(tmpdir(), 'saral-po-')), 'p');
    await createProject(root, 'p');
    await addPoElement(root, 'pageobjects/billing/Invoices.po.yaml', el('ref'));
    await addPoElement(root, 'pageobjects/billing/Invoices.po.yaml', el('amount'));
    expect(await listPageObjects(root)).toEqual([
      { path: 'pageobjects/billing/Invoices.po.yaml', name: 'Invoices' },
    ]);
    const dto = await readPageObject(root, 'pageobjects/billing/Invoices.po.yaml');
    expect(dto.pageObject?.elements.map((e) => e.name)).toEqual(['ref', 'amount']);
    await expect(
      savePageObject(
        root,
        'pageobjects/billing/Invoices.po.yaml',
        'name: X\nelements: [{ name: a }]',
      ),
    ).rejects.toThrow(/locators/);
    await expect(readPageObject(root, '../x.po.yaml')).rejects.toThrow(/not a page object path/);

    const ref = (element: string) => ({
      kind: 'poField',
      pageObject: { path: 'pageobjects/billing/Invoices.po.yaml', element },
    });
    await saveFile(root, 'tests/a.test.yaml', 'test', {
      id: 't_a',
      name: 'a',
      steps: [
        {
          id: 's_pc',
          type: 'ui.pageContext',
          connection: 'A',
          page: {
            kind: 'pageObject',
            pageObject: { path: 'pageobjects/billing/Invoices.po.yaml' },
          },
          steps: [{ id: 's_1', type: 'ui.action', target: ref('ref'), interaction: 'read' }],
        },
      ],
    });
    const docs = createDocumentStore({ emit: () => undefined });
    const r = await renamePageObject(root, docs, {
      from: 'pageobjects/billing/Invoices.po.yaml',
      to: 'pageobjects/Bills.po.yaml',
      element: { from: 'ref', to: 'reference' },
    });
    expect(r).toEqual({ path: 'pageobjects/Bills.po.yaml', tests: ['tests/a.test.yaml'] });
    const text = await readFile(join(root, 'tests/a.test.yaml'), 'utf8');
    expect(text).toContain('pageobjects/Bills.po.yaml');
    expect(text).toContain('element: reference');
    expect(text).not.toContain('Invoices');
    expect(
      (await loadFile(root, 'pageobjects/Bills.po.yaml', 'pageObject')).elements[0]?.name,
    ).toBe('reference');
    expect(await listPageObjects(root)).toHaveLength(1);
  });
});
