import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DraftFileSchema, type DraftFile, type TestCase } from '@saral/model';

/** Where a project's autosaved drafts live (ignored by the project scan and by git). */
export const draftDir = (root: string) => join(root, '.saral', 'drafts');

const draftPath = (root: string, relPath: string) =>
  join(draftDir(root), `${createHash('sha1').update(relPath).digest('hex').slice(0, 20)}.json`);

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** sha256 of a file's bytes, or null when it doesn't exist. */
export async function hashFile(abs: string): Promise<string | null> {
  try {
    return sha256(await readFile(abs, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

/** Draft files of a project: write atomically, read with validation, delete. */
export const drafts = {
  async write(root: string, relPath: string, test: TestCase, baseHash: string | null) {
    const file: DraftFile = DraftFileSchema.parse({
      version: 1,
      relPath,
      savedAt: new Date().toISOString(),
      baseHash,
      test,
    });
    await mkdir(draftDir(root), { recursive: true });
    const abs = draftPath(root, relPath);
    const tmp = `${abs}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(file, null, 1), 'utf8');
    await rename(tmp, abs);
  },

  /** The draft for a test; null when there is none or it is unreadable (not ours / corrupt). */
  async read(root: string, relPath: string): Promise<DraftFile | null> {
    let text: string;
    try {
      text = await readFile(draftPath(root, relPath), 'utf8');
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    try {
      const r = DraftFileSchema.safeParse(JSON.parse(text));
      return r.success && r.data.relPath === relPath ? r.data : null;
    } catch {
      return null;
    }
  },

  async remove(root: string, relPath: string) {
    await rm(draftPath(root, relPath), { force: true });
  },

  /** Every readable draft in the project. */
  async list(root: string): Promise<DraftFile[]> {
    let names: string[];
    try {
      names = await readdir(draftDir(root));
    } catch (err) {
      if (isMissing(err)) return [];
      throw err;
    }
    const out: DraftFile[] = [];
    for (const n of names.filter((x) => x.endsWith('.json')).sort()) {
      try {
        const r = DraftFileSchema.safeParse(
          JSON.parse(await readFile(join(draftDir(root), n), 'utf8')),
        );
        if (r.success) out.push(r.data);
      } catch {
        // Corrupt or half-written file: not offered.
      }
    }
    return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  },
};
