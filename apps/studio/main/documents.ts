import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ModelValidationError,
  TestDocument,
  TreeOpSchema,
  type TestCase,
  type TreeOp,
} from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';
import type { DocEvent, DocStateDto, OpenDocResult } from '../shared/ipc';
import { testRelPath } from './tests';

export interface DocumentDeps {
  /** Pushes every change (tree edits, Builder edits, undo/redo, save) to the renderer. */
  emit: (e: DocEvent) => void;
}

interface Entry {
  root: string;
  relPath: string;
  doc: TestDocument;
  /** File mtime when last loaded or saved; a newer file replaces a clean document. */
  mtimeMs: number;
}

const mtime = async (abs: string) => (await stat(abs)).mtimeMs;

/**
 * The single writer of test files: one in-memory `TestDocument` (with its operation log) per open
 * test. Tree edits from the renderer and Builder edits both go through here, one at a time, and the
 * file is only written on `save`.
 */
export function createDocumentStore(deps: DocumentDeps) {
  const docs = new Map<string, Entry>();
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  };
  const key = (root: string, rel: string) => `${root}\0${rel}`;

  const state = (e: Entry, selection?: string[]): DocStateDto => ({
    root: e.root,
    relPath: e.relPath,
    test: e.doc.test,
    ...e.doc.state(),
    ...(selection ? { selection } : {}),
  });
  const changed = (e: Entry, selection?: string[]): DocStateDto => {
    const s = state(e, selection);
    deps.emit({ root: e.root, relPath: e.relPath, state: s });
    return s;
  };

  /** Loads (or re-loads when clean and changed on disk). Throws ModelValidationError when invalid. */
  const load = async (root: string, relPath: string): Promise<Entry> => {
    const rel = testRelPath(relPath);
    const k = key(root, rel);
    const hit = docs.get(k);
    if (hit?.doc.dirty) return hit;
    const m = await mtime(join(root, rel));
    if (hit && hit.mtimeMs === m) return hit;
    const test = await loadFile(root, rel, 'test');
    if (hit) {
      hit.doc.reset(test);
      hit.mtimeMs = m;
      return hit;
    }
    const e: Entry = { root, relPath: rel, doc: new TestDocument(test), mtimeMs: m };
    docs.set(k, e);
    return e;
  };

  return {
    open: (root: string, relPath: string): Promise<OpenDocResult> =>
      serial(async () => {
        try {
          return { ok: true, state: state(await load(root, relPath)) } as const;
        } catch (err) {
          if (err instanceof ModelValidationError)
            return { ok: false, error: err.toJSON() } as const;
          throw err;
        }
      }),

    /** The current (possibly unsaved) test. */
    read: (root: string, relPath: string): Promise<TestCase> =>
      serial(async () => (await load(root, relPath)).doc.test),

    /** A tree operation from the renderer (validated here). */
    apply: (root: string, relPath: string, op: unknown): Promise<DocStateDto> =>
      serial(async () => {
        const e = await load(root, relPath);
        const r = e.doc.applyOp(TreeOpSchema.parse(op) as TreeOp);
        return changed(e, r.selection);
      }),

    /** Any other edit (the Builder's), logged under `label` so it can be undone. */
    edit: <R extends { test: TestCase }>(
      root: string,
      relPath: string,
      label: string | ((r: R) => string),
      fn: (test: TestCase) => R | Promise<R>,
    ): Promise<R> =>
      serial(async () => {
        const e = await load(root, relPath);
        const before = e.doc.test;
        const r = await fn(before);
        e.doc.apply(label, () => r);
        if (e.doc.test !== before) changed(e);
        return r;
      }),

    undo: (root: string, relPath: string): Promise<DocStateDto> =>
      serial(async () => {
        const e = await load(root, relPath);
        e.doc.undo();
        return changed(e);
      }),

    redo: (root: string, relPath: string): Promise<DocStateDto> =>
      serial(async () => {
        const e = await load(root, relPath);
        e.doc.redo();
        return changed(e);
      }),

    save: (root: string, relPath: string): Promise<DocStateDto> =>
      serial(async () => {
        const e = await load(root, relPath);
        await saveFile(e.root, e.relPath, 'test', e.doc.test);
        e.doc.markSaved();
        e.mtimeMs = await mtime(join(e.root, e.relPath));
        return changed(e);
      }),

    /** Drops unsaved changes and the log, and re-reads the file(s). */
    discard: (root: string, relPath?: string): Promise<null> =>
      serial(async () => {
        const rel = relPath === undefined ? undefined : testRelPath(relPath);
        const gone = [...docs.entries()].filter(
          ([, e]) => e.root === root && (rel === undefined || e.relPath === rel),
        );
        for (const [k, e] of gone) {
          docs.delete(k);
          if (!e.doc.dirty) continue;
          await load(root, e.relPath).then(
            (fresh) => changed(fresh),
            () => undefined,
          );
        }
        return null;
      }),

    /** Project-relative paths of unsaved tests (all projects when `root` is omitted). */
    dirty: (root?: string): { root: string; relPath: string }[] =>
      [...docs.values()]
        .filter((e) => e.doc.dirty && (root === undefined || e.root === root))
        .map((e) => ({ root: e.root, relPath: e.relPath })),
  };
}

export type DocumentStore = ReturnType<typeof createDocumentStore>;
