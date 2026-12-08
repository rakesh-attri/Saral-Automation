import { readFile, stat } from 'node:fs/promises';
import type { z } from 'zod';
import { dirname, join, relative, resolve } from 'node:path';
import {
  ConnectionSchema,
  EnvironmentSchema,
  PROJECT_FILE,
  ProjectSchema,
  TestCaseSchema,
  parseYaml,
  type Connection,
  type Environment,
  type Project,
  type TestCase,
} from '@saral/model';

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/** Walks up from `start` to the folder holding `saral.project.yaml`. */
export async function findProjectRoot(start: string): Promise<string> {
  let dir = resolve(start);
  for (;;) {
    if (await exists(join(dir, PROJECT_FILE))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error(`No ${PROJECT_FILE} found above ${start}`);
    dir = up;
  }
}

async function load<S extends z.ZodType>(
  path: string,
  schema: S,
  root: string,
): Promise<z.output<S>> {
  const text = await readFile(path, 'utf8');
  return parseYaml(text, schema, relative(root, path).replace(/\\/g, '/'));
}

export const loadProject = (root: string): Promise<Project> =>
  load(join(root, PROJECT_FILE), ProjectSchema, root);
export const loadTestCase = (path: string, root: string): Promise<TestCase> =>
  load(path, TestCaseSchema, root);

export async function loadEnvironment(root: string, name: string): Promise<Environment> {
  for (const ext of ['yaml', 'yml']) {
    const p = join(root, 'environments', `${name}.${ext}`);
    if (await exists(p)) return load(p, EnvironmentSchema, root);
  }
  throw new Error(`Environment "${name}" not found in environments/`);
}

export async function loadConnection(root: string, name: string): Promise<Connection> {
  for (const ext of ['yaml', 'yml']) {
    const p = join(root, 'connections', `${name}.${ext}`);
    if (await exists(p)) return load(p, ConnectionSchema, root);
  }
  throw new Error(`Connection "${name}" not found in connections/`);
}
