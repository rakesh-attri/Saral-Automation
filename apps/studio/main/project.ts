import { isAbsolute, normalize, relative, resolve } from 'node:path';
import { ModelValidationError, kindOf } from '@saral/model';
import { loadFile, loadProject } from '@saral/model/node';
import type { ProjectSnapshot, ReadTestResult } from '../shared/ipc';

export async function snapshotProject(root: string): Promise<ProjectSnapshot> {
  const p = await loadProject(root);
  const errorFiles = new Set(p.errors.map((e) => e.file));
  return {
    root,
    name: p.project?.name ?? root,
    files: p.files.map((f) => ({ ...f, hasError: errorFiles.has(f.path) })),
    errors: p.errors.map((e) => e.toJSON()),
  };
}

/** Reads a test, refusing paths that escape the project root or are not test files. */
export async function readTest(root: string, relPath: string): Promise<ReadTestResult> {
  const abs = resolve(root, relPath);
  const rel = relative(root, abs).split('\\').join('/');
  if (
    rel.startsWith('..') ||
    isAbsolute(rel) ||
    kindOf(normalize(rel).split('\\').join('/')) !== 'test'
  ) {
    throw new Error(`Not a test file in this project: ${relPath}`);
  }
  try {
    return { ok: true, test: await loadFile(root, rel, 'test') };
  } catch (e) {
    if (e instanceof ModelValidationError) return { ok: false, error: e.toJSON() };
    throw e;
  }
}
