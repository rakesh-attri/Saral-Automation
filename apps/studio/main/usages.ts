import { UsageQuerySchema, findUsages, type TestCase, type Usage } from '@saral/model';
import { loadProject } from '@saral/model/node';
import type { DocumentStore } from './documents';

/**
 * Find Usages over the project: test files as saved, except tests open with unsaved edits, which
 * are searched as edited.
 */
export async function findProjectUsages(
  root: string,
  docs: DocumentStore,
  query: unknown,
): Promise<Usage[]> {
  const q = UsageQuerySchema.parse(query);
  const project = await loadProject(root);
  const tests: Record<string, TestCase> = { ...project.tests };
  for (const d of docs.dirty(root)) tests[d.relPath] = await docs.read(root, d.relPath);
  return findUsages(
    { tests, connections: project.connections, environments: project.environments },
    q,
  );
}
