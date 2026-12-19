import { EvidenceSchema, cleanEvidence, type Evidence } from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';

const PROJECT = 'saral.project.yaml';

/** The project's Evidence (`evidence` in saral.project.yaml); unset fields use the defaults. */
export async function readProjectEvidence(root: string): Promise<Evidence> {
  const project = await loadFile(root, PROJECT, 'project');
  return project.evidence ?? {};
}

/** Saves `evidence` into saral.project.yaml (validated; an empty block is removed). */
export async function saveProjectEvidence(root: string, input: Evidence): Promise<Evidence> {
  const evidence = cleanEvidence(EvidenceSchema.parse(input));
  const project = await loadFile(root, PROJECT, 'project');
  if (evidence) project.evidence = evidence;
  else delete project.evidence;
  await saveFile(root, PROJECT, 'project', project);
  return evidence ?? {};
}
