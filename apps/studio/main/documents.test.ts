import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadFile } from '@saral/model/node';
import type { DocEvent } from '../shared/ipc';
import { draftDir } from './drafts';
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

describe('drafts', () => {
  const files = async (root: string) => readdir(draftDir(root)).catch(() => [] as string[]);
  const disable = { kind: 'setDisabled', ids: ['s_9b03'], disabled: true } as const;

  it('autosaves edited tests, skips unchanged ones and drops drafts on save', async () => {
    const root = await copy();
    const docs = createDocumentStore({ emit: () => undefined });
    await docs.open(root, REL);
    expect(await docs.autosave()).toBe(0);
    expect(await files(root)).toEqual([]);
    await docs.apply(root, REL, disable);
    expect(await docs.autosave()).toBe(1);
    expect(await files(root)).toHaveLength(1);
    expect(await docs.autosave()).toBe(0); // nothing new since the last draft
    await docs.save(root, REL);
    expect(await files(root)).toEqual([]);
    // Undo back to the saved state also clears our draft on the next tick.
    await docs.apply(root, REL, disable);
    await docs.autosave();
    await docs.undo(root, REL);
    await docs.autosave();
    expect(await files(root)).toEqual([]);
  });

  it("offers a crashed session's draft on open and restores it as an undoable edit", async () => {
    const root = await copy();
    const crashed = createDocumentStore({ emit: () => undefined });
    await crashed.open(root, REL);
    await crashed.apply(root, REL, disable);
    await crashed.autosave();
    // "Crash": the store is gone without save or discard.

    const docs = createDocumentStore({ emit: () => undefined });
    expect(await docs.drafts(root)).toEqual([{ relPath: REL, savedAt: expect.any(String) }]);
    const opened = await docs.open(root, REL);
    if (!opened.ok) throw new Error('invalid sample');
    expect(opened.draft).toMatchObject({ stale: false, error: null });
    expect(opened.state.dirty).toBe(false);

    const restored = await docs.restoreDraft(root, REL);
    expect(restored).toMatchObject({ dirty: true, undoLabel: 'Restore unsaved changes' });
    expect(JSON.stringify(restored.test)).toContain('"disabled":true');
    // While the restored edits are unsaved, the draft is not offered again.
    const again = await docs.open(root, REL);
    expect(again.ok && again.draft).toBeFalsy();
    await docs.save(root, REL);
    expect(await files(root)).toEqual([]);
    expect(await readFile(join(root, REL), 'utf8')).toContain('disabled: true');
  });

  it('marks drafts of files changed since as stale, reports invalid ones, and discards', async () => {
    const root = await copy();
    const crashed = createDocumentStore({ emit: () => undefined });
    await crashed.open(root, REL);
    await crashed.apply(root, REL, disable);
    await crashed.autosave();
    await writeFile(join(root, REL), (await readFile(join(root, REL), 'utf8')) + '\n# edited\n');

    const docs = createDocumentStore({ emit: () => undefined });
    const opened = await docs.open(root, REL);
    expect(opened.ok && opened.draft).toMatchObject({ stale: true, error: null });
    await docs.discardDraft(root, REL);
    expect(await files(root)).toEqual([]);
    const reopened = await docs.open(root, REL);
    expect(reopened.ok && reopened.draft).toBeFalsy();

    // A draft whose test no longer validates can only be discarded.
    const [name] = await (async () => {
      await crashed.apply(root, REL, disable).catch(() => undefined);
      await crashed.apply(root, REL, { kind: 'delete', ids: ['s_9b04'] });
      await crashed.autosave();
      return files(root);
    })();
    const abs = join(draftDir(root), name ?? '');
    const draft = JSON.parse(await readFile(abs, 'utf8')) as { test: { name: unknown } };
    draft.test.name = 42;
    await writeFile(abs, JSON.stringify(draft));
    const fresh = createDocumentStore({ emit: () => undefined });
    const bad = await fresh.open(root, REL);
    expect(bad.ok && bad.draft?.error?.issues[0]).toMatchObject({ path: 'name' });
    await expect(fresh.restoreDraft(root, REL)).rejects.toThrow(/name/);
  });

  it('autosaves on an interval and discard removes the draft', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const root = await copy();
      const docs = createDocumentStore({ emit: () => undefined });
      const stop = docs.startAutosave(1000);
      await docs.open(root, REL);
      await docs.apply(root, REL, disable);
      vi.advanceTimersByTime(1000);
      await vi.waitFor(async () => expect(await files(root)).toHaveLength(1));
      stop();
      await docs.discard(root, REL);
      expect(await files(root)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
