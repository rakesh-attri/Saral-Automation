import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ModelValidationError,
  TestCaseSchema,
  TestDocument,
  TreeOpSchema,
  type DraftFile,
  type TestCase,
  type TreeOp,
} from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';
import type {
  DocEvent,
  DocStateDto,
  DraftInfoDto,
  DraftSummaryDto,
  ModelErrorDto,
  OpenDocResult,
} from '../shared/ipc';
import { drafts, hashFile } from './drafts';
import { testRelPath } from './tests';

/** How often unsaved edits are written to `.saral/drafts/`. */
export const AUTOSAVE_MS = 30_000;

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
  /** sha256 of the file when last loaded or saved (a draft's base). */
  baseHash: string | null;
  /** The test last written as a draft by this session (null: no draft of ours on disk). */
  drafted: TestCase | null;
}

/** A draft's test checked against the schema; issues are reported, never thrown. */
function checkDraft(d: DraftFile): { test: TestCase | null; error: ModelErrorDto | null } {
  const r = TestCaseSchema.safeParse(d.test);
  if (r.success) return { test: r.data, error: null };
  return {
    test: null,
    error: {
      file: `${d.relPath} (recovered draft)`,
      issues: r.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.message,
        line: 0,
        column: 0,
      })),
    },
  };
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
    const baseHash = await hashFile(join(root, rel));
    if (hit) {
      hit.doc.reset(test);
      hit.mtimeMs = m;
      hit.baseHash = baseHash;
      return hit;
    }
    const e: Entry = {
      root,
      relPath: rel,
      doc: new TestDocument(test),
      mtimeMs: m,
      baseHash,
      drafted: null,
    };
    docs.set(k, e);
    return e;
  };

  /** A recovered draft waiting for Restore / Discard (none while the document has edits). */
  const draftInfo = async (e: Entry): Promise<DraftInfoDto | null> => {
    if (e.doc.dirty || e.drafted) return null;
    const d = await drafts.read(e.root, e.relPath);
    if (!d) return null;
    return { savedAt: d.savedAt, stale: d.baseHash !== e.baseHash, error: checkDraft(d).error };
  };

  /** Writes drafts of edited tests and drops our drafts of tests that are clean again. */
  const autosave = (): Promise<number> =>
    serial(async () => {
      let written = 0;
      for (const e of docs.values()) {
        if (e.doc.dirty) {
          if (e.doc.test === e.drafted) continue;
          await drafts.write(e.root, e.relPath, e.doc.test, e.baseHash);
          e.drafted = e.doc.test;
          written++;
        } else if (e.drafted) {
          await drafts.remove(e.root, e.relPath);
          e.drafted = null;
        }
      }
      return written;
    });

  return {
    open: (root: string, relPath: string): Promise<OpenDocResult> =>
      serial(async () => {
        try {
          const e = await load(root, relPath);
          const draft = await draftInfo(e);
          return { ok: true, state: state(e), ...(draft ? { draft } : {}) } as const;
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
        e.baseHash = await hashFile(join(e.root, e.relPath));
        await drafts.remove(e.root, e.relPath);
        e.drafted = null;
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
          if (e.drafted) await drafts.remove(e.root, e.relPath);
          if (!e.doc.dirty) continue;
          await load(root, e.relPath).then(
            (fresh) => changed(fresh),
            () => undefined,
          );
        }
        return null;
      }),

    autosave,

    /** Autosaves every `intervalMs` until the returned function is called. */
    startAutosave: (intervalMs = AUTOSAVE_MS): (() => void) => {
      const t = setInterval(() => void autosave().catch(() => undefined), intervalMs);
      return () => clearInterval(t);
    },

    /** Applies a recovered draft as one undoable edit (the document becomes dirty). */
    restoreDraft: (root: string, relPath: string): Promise<DocStateDto> =>
      serial(async () => {
        const e = await load(root, relPath);
        const d = await drafts.read(e.root, e.relPath);
        if (!d) throw new Error(`No recovered draft for ${e.relPath}`);
        const { test, error } = checkDraft(d);
        if (!test) throw new Error(error?.issues.map((i) => `${i.path}: ${i.message}`).join('\n'));
        e.doc.apply('Restore unsaved changes', () => ({ test }));
        return changed(e);
      }),

    /** Deletes a recovered draft without restoring it. */
    discardDraft: (root: string, relPath: string): Promise<null> =>
      serial(async () => {
        const rel = testRelPath(relPath);
        const hit = docs.get(key(root, rel));
        if (hit) hit.drafted = null;
        await drafts.remove(root, rel);
        return null;
      }),

    /** Recovered drafts in a project (tests with no unsaved edits in this session). */
    drafts: (root: string): Promise<DraftSummaryDto[]> =>
      serial(async () =>
        (await drafts.list(root))
          .filter((d) => {
            const e = docs.get(key(root, d.relPath));
            return !e || (!e.doc.dirty && !e.drafted);
          })
          .map((d) => ({ relPath: d.relPath, savedAt: d.savedAt })),
      ),

    /** Project-relative paths of unsaved tests (all projects when `root` is omitted). */
    dirty: (root?: string): { root: string; relPath: string }[] =>
      [...docs.values()]
        .filter((e) => e.doc.dirty && (root === undefined || e.root === root))
        .map((e) => ({ root: e.root, relPath: e.relPath })),
  };
}

export type DocumentStore = ReturnType<typeof createDocumentStore>;
