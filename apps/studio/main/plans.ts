import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { ModelValidationError, TestPlanSchema, kindOf, parseYaml } from '@saral/model';
import { saveFile } from '@saral/model/node';
import type { PlanDto } from '../shared/ipc';

/** A project-relative `plans/<name>.plan.yaml` path, or an error. */
export function planRelPath(root: string, relPath: string): string {
  const rel = relative(root, resolve(root, relPath)).split('\\').join('/');
  if (rel.startsWith('..') || isAbsolute(rel) || kindOf(rel) !== 'plan')
    throw new Error(`Not a test plan in this project: ${relPath}`);
  return rel;
}

/** Plan editor: the plan (null when it does not validate) and its YAML source. */
export async function readPlan(root: string, relPath: string): Promise<PlanDto> {
  const rel = planRelPath(root, relPath);
  const source = await readFile(join(root, rel), 'utf8');
  try {
    return { path: rel, plan: parseYaml(source, TestPlanSchema, rel), source, error: null };
  } catch (e) {
    const message =
      e instanceof ModelValidationError ? e.message : String((e as Error).message ?? e);
    return { path: rel, plan: null, source, error: message };
  }
}

/** Validates with TestPlanSchema and writes the plan. */
export async function savePlan(root: string, relPath: string, value: unknown): Promise<PlanDto> {
  const rel = planRelPath(root, relPath);
  const r = TestPlanSchema.safeParse(value);
  if (!r.success)
    throw new Error(
      `Test plan is not valid: ${r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`,
    );
  await saveFile(root, rel, 'plan', r.data);
  return readPlan(root, rel);
}

/** New test plan: `plans/<name>.plan.yaml` selecting every test. */
export async function createPlan(root: string, name: string): Promise<string> {
  const n = name.trim();
  if (!/^[A-Za-z][\w-]*$/.test(n))
    throw new Error('Plan name: start with a letter; letters, digits, - and _ only');
  const rel = `plans/${n}.plan.yaml`;
  if (
    await stat(join(root, rel)).then(
      () => true,
      () => false,
    )
  )
    throw new Error(`${rel} already exists`);
  await saveFile(root, rel, 'plan', { name: n, include: ['tests/**/*.test.yaml'] });
  return rel;
}
