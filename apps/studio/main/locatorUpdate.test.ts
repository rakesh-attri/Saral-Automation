import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { UiActionStep, UiPageContextStep } from '@saral/model';
import { createProject, saveFile } from '@saral/model/node';
import { createDocumentStore } from './documents';
import { updateLocator } from './locatorUpdate';
import { addPoElement, readPageObject } from './pageObjects';

const PO = 'pageobjects/SaralRowTable.po.yaml';

async function project() {
  const root = join(await mkdtemp(join(tmpdir(), 'saral-upd-')), 'p');
  await createProject(root, 'p');
  await addPoElement(root, PO, {
    name: 'addTaskButton',
    locators: [
      { kind: 'css', value: 'button.gone' },
      { kind: 'text', value: 'Add task' },
    ],
    valueType: 'button',
    waits: { before: 'auto', after: 'auto' },
  });
  const rel = 'tests/Tasks.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_tasks',
    name: 'Tasks',
    steps: [
      {
        id: 's_pc',
        type: 'ui.pageContext',
        connection: 'Dev',
        page: { kind: 'sfApp', recordType: null },
        steps: [
          {
            id: 's_smart',
            type: 'ui.action',
            interaction: 'click',
            target: {
              kind: 'smart',
              name: 'Saral Tasks card · Add task',
              locators: [
                { kind: 'attr', name: 'data-id', value: 'addTask' },
                { kind: 'role', role: 'button', name: 'Add task' },
                { kind: 'text', value: 'Add task' },
              ],
              within: { kind: 'card', label: 'Saral Tasks' },
            },
          },
          {
            id: 's_po',
            type: 'ui.action',
            interaction: 'click',
            target: { kind: 'poField', pageObject: { path: PO, element: 'addTaskButton' } },
          },
        ],
      },
    ],
  });
  return { root, rel };
}

describe('Update locator (M12a-5)', () => {
  it('a Smart locator: the fallback that matched becomes primary, as one undoable edit', async () => {
    const { root, rel } = await project();
    const docs = createDocumentStore({ emit: () => undefined });
    expect(await updateLocator(docs, root, rel, 's_smart', 1)).toEqual({
      updated: 'test',
      path: rel,
    });
    const step = () =>
      docs.read(root, rel).then((t) => (t.steps[0] as UiPageContextStep).steps[0] as UiActionStep);
    const t1 = (await step()).target;
    expect(t1.kind === 'smart' && t1.locators.map((l) => l.kind)).toEqual(['role', 'attr', 'text']);
    expect(docs.dirty(root).map((d) => d.relPath)).toEqual([rel]);
    await docs.undo(root, rel);
    const t0 = (await step()).target;
    expect(t0.kind === 'smart' && t0.locators[0]?.kind).toBe('attr');
  });

  it('a page-object element: its locators are reordered in the page object file', async () => {
    const { root, rel } = await project();
    const docs = createDocumentStore({ emit: () => undefined });
    expect(await updateLocator(docs, root, rel, 's_po', 1)).toEqual({
      updated: 'pageObject',
      path: PO,
    });
    const po = await readPageObject(root, PO);
    expect(po.pageObject?.elements[0]?.locators.map((l) => l.kind)).toEqual(['text', 'css']);
  });

  it('other steps have no fallback locators', async () => {
    const { root, rel } = await project();
    const docs = createDocumentStore({ emit: () => undefined });
    await expect(updateLocator(docs, root, rel, 's_pc', 1)).rejects.toThrow(/not a UI Action/);
    await expect(updateLocator(docs, root, rel, 's_smart', 7)).rejects.toThrow(/no locator 8/);
  });
});
