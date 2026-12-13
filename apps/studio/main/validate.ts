import type { ProjectProblem, TestCase } from '@saral/model';
import { validateProjectFiles as validateFiles } from '@saral/engine';
import type { DocumentStore } from './documents';

/** Validate Project for Studio: open tests with unsaved edits are checked as edited. */
export async function validateProjectFiles(
  root: string,
  docs: DocumentStore,
): Promise<ProjectProblem[]> {
  const edited: Record<string, TestCase> = {};
  for (const d of docs.dirty(root)) edited[d.relPath] = await docs.read(root, d.relPath);
  return validateFiles(root, edited);
}
