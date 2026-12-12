import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MetadataCache } from '@saral/metadata';
import { validateProject, type ProjectProblem, type TestCase } from '@saral/model';
import { loadProject } from '@saral/model/node';
import type { DocumentStore } from './documents';

/**
 * Validate Project for Studio: every file against its schema and its references. Fields are
 * checked against every Metadata Cache in `.saral/cache` (no org connection needed); an object no
 * cache holds is not checked. Open tests with unsaved edits are checked as edited.
 */
export async function validateProjectFiles(
  root: string,
  docs: DocumentStore,
): Promise<ProjectProblem[]> {
  const project = await loadProject(root);
  const tests: Record<string, TestCase> = { ...project.tests };
  for (const d of docs.dirty(root)) tests[d.relPath] = await docs.read(root, d.relPath);
  const rawTests: Record<string, string> = {};
  for (const f of project.files)
    if (f.kind === 'test') rawTests[f.path] = await readFile(join(root, f.path), 'utf8');

  const dir = join(root, '.saral', 'cache');
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.db'));
  const caches = files.map((f) => new MetadataCache(join(dir, f)));
  const seen = new Map<string, ReadonlySet<string> | null>();
  try {
    return validateProject({
      tests,
      connections: project.connections,
      environments: project.environments,
      schemaErrors: project.errors.map((e) => ({ file: e.file, issues: e.issues })),
      rawTests,
      dataFiles: project.files.filter((f) => f.kind === 'data').map((f) => f.path),
      fieldsOf: (object) => {
        const key = object.toLowerCase();
        if (!seen.has(key)) {
          const metas = caches.map((c) => c.object(object)).filter((m) => m !== null);
          seen.set(
            key,
            metas.length ? new Set(metas.flatMap((m) => m.fields.map((x) => x.apiName))) : null,
          );
        }
        return seen.get(key) ?? null;
      },
    });
  } finally {
    for (const c of caches) c.close();
  }
}
