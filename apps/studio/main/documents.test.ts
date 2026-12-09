import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadFile } from '@saral/model/node';
import type { DocEvent } from '../shared/ipc';
import { createDocumentStore } from './documents';

const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const REL = 'tests/lead/CreateLead.test.yaml';
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const copy = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'saral-docs-'));
  temps.push(dir);
  await cp(SAMPLE, dir, { recursive: true });
  return dir;
};

describe('document store', () => {
  it('applies tree ops in memory, undoes them and writes only on save', async () => {
    const root = await copy();
    const events: DocEvent[] = [];
    const docs = createDocumentStore({ emit: (e) => events.push(e) });
    const opened = await docs.open(root, REL);
    if (!opened.ok) throw new Error('invalid sample');
    expect(opened.state).toMatchObject({ dirty: false, canUndo: false });

    const moved = await docs.apply(root, REL, {
      kind: 'move',
      ids: ['s_7f2d'],
      to: { refId: 's_7f2b', position: 'after' },
    });
    expect(moved.selection).toEqual(['s_7f2d']);
    const grouped = await docs.apply(root, REL, { kind: 'group', ids: ['s_9b02', 's_9b03'] });
    const disabled = await docs.apply(root, REL, {
      kind: 'setDisabled',
      ids: ['s_8a02'],
      disabled: true,
    });
    expect(disabled).toMatchObject({ dirty: true, undoLabel: 'Disable 1 step' });
    expect(events).toHaveLength(3);
    expect(docs.dirty(root)).toEqual([{ root, relPath: REL }]);
    expect(await readFile(join(root, REL), 'utf8')).not.toContain('disabled: true');

    const undone = await docs.undo(root, REL);
    expect(undone).toMatchObject({ redoLabel: 'Disable 1 step', undoLabel: 'Group 2 steps' });
    await docs.save(root, REL);
    expect(docs.dirty(root)).toEqual([]);
    const saved = await loadFile(root, REL, 'test');
    expect(saved.steps.map((s) => s.id)).toContain(grouped.selection?.[0]);
    expect(JSON.stringify(saved)).not.toContain('"disabled":true');

    await expect(docs.apply(root, REL, { kind: 'nope' })).rejects.toThrow();
    await expect(docs.open(root, '../outside.test.yaml')).rejects.toThrow();
  });

  it('re-reads a clean document changed on disk, keeps a dirty one, and discards', async () => {
    const root = await copy();
    const docs = createDocumentStore({ emit: () => undefined });
    await docs.read(root, REL);
    const text = await readFile(join(root, REL), 'utf8');
    await writeFile(join(root, REL), text.replace('name: Create Lead', 'name: Renamed'));
    // mtime resolution: make sure the change is visible
    expect((await docs.read(root, REL)).name).toBe('Renamed');
    await docs.apply(root, REL, { kind: 'delete', ids: ['s_9b06'] });
    await writeFile(join(root, REL), text);
    expect((await docs.read(root, REL)).name).toBe('Renamed');
    await docs.discard(root);
    const t = await docs.read(root, REL);
    expect(t.name).toBe('Create Lead');
    expect(t.steps.at(-1)?.id).toBe('s_9b06');
  });

  it('reports invalid YAML as validation errors', async () => {
    const root = await copy();
    await writeFile(join(root, 'tests/bad.test.yaml'), 'id: nope\nname: x\n');
    const docs = createDocumentStore({ emit: () => undefined });
    const r = await docs.open(root, 'tests/bad.test.yaml');
    expect(r.ok).toBe(false);
  });
});
