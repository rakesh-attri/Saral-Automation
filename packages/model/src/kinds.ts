import type { z } from 'zod';
import { ConnectionSchema } from './schemas/connection';
import { EnvironmentSchema } from './schemas/environment';
import { ProjectSchema } from './schemas/project';
import { TestCaseSchema } from './schemas/testCase';
import { TestPlanSchema } from './schemas/testPlan';
import { PageObjectSchema } from './schemas/pageObject';
import { ProxyProfileSchema } from './schemas/proxy';
import { LayoutBaselineSchema } from './layout';

export const PROJECT_FILE = 'saral.project.yaml';

export type FileKind =
  | 'project'
  | 'environment'
  | 'connection'
  | 'test'
  | 'plan'
  | 'pageObject'
  | 'proxy'
  | 'layout'
  | 'data';

export const schemaForKind = {
  project: ProjectSchema,
  environment: EnvironmentSchema,
  connection: ConnectionSchema,
  test: TestCaseSchema,
  plan: TestPlanSchema,
  pageObject: PageObjectSchema,
  proxy: ProxyProfileSchema,
  layout: LayoutBaselineSchema,
} satisfies Partial<Record<FileKind, z.ZodType>>;
export type YamlKind = keyof typeof schemaForKind;

/** Classifies a project-relative path (forward slashes). Returns null for files we don't manage. */
export function kindOf(relPath: string): FileKind | null {
  const p = relPath.replace(/\\/g, '/');
  if (p === PROJECT_FILE) return 'project';
  if (/^environments\/[^/]+\.ya?ml$/.test(p)) return 'environment';
  if (/^connections\/[^/]+\.ya?ml$/.test(p)) return 'connection';
  if (/^tests\/.+\.test\.ya?ml$/.test(p)) return 'test';
  if (/^plans\/[^/]+\.plan\.ya?ml$/.test(p)) return 'plan';
  if (/^pageobjects\/.+\.po\.ya?ml$/.test(p)) return 'pageObject';
  if (/^proxies\/[^/]+\.ya?ml$/.test(p)) return 'proxy';
  if (/^layouts\/.+\.layout\.ya?ml$/.test(p)) return 'layout';
  if (/^data\/.+\.(xlsx|csv|json)$/.test(p)) return 'data';
  return null;
}
