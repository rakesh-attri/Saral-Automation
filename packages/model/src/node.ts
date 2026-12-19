import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { z } from 'zod';
import { PROJECT_FILE, kindOf, schemaForKind, type FileKind, type YamlKind } from './kinds';
import type { Connection } from './schemas/connection';
import type { Environment } from './schemas/environment';
import type { Project } from './schemas/project';
import type { TestCase } from './schemas/testCase';
import type { PageObject } from './schemas/pageObject';
import type { TestPlan } from './schemas/testPlan';
import type { ProxyProfile } from './schemas/proxy';
import { ModelValidationError, parseYaml, toYaml } from './yaml';

export interface ProjectFile {
  path: string; // project-relative, forward slashes
  kind: FileKind;
}

export interface LoadedProject {
  root: string;
  project: Project | null;
  files: ProjectFile[];
  environments: Record<string, Environment>;
  connections: Record<string, Connection>;
  tests: Record<string, TestCase>;
  plans: Record<string, TestPlan>;
  pageObjects: Record<string, PageObject>;
  proxies: Record<string, ProxyProfile>;
  errors: ModelValidationError[];
}

const IGNORED_DIRS = new Set(['.saral', '.git', 'node_modules']);

async function walk(root: string, dir = root): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name)) out.push(...(await walk(root, join(dir, e.name))));
    } else {
      out.push(relative(root, join(dir, e.name)).split(sep).join('/'));
    }
  }
  return out.sort();
}

export async function loadFile<K extends YamlKind>(
  root: string,
  relPath: string,
  kind: K,
): Promise<z.output<(typeof schemaForKind)[K]>> {
  const text = await readFile(join(root, relPath), 'utf8');
  return parseYaml(text, schemaForKind[kind], relPath) as z.output<(typeof schemaForKind)[K]>;
}

/** Validates and writes atomically (tmp file + rename). */
export async function saveFile<K extends YamlKind>(
  root: string,
  relPath: string,
  kind: K,
  value: z.input<(typeof schemaForKind)[K]>,
): Promise<void> {
  const text = toYaml(value, schemaForKind[kind], relPath);
  const abs = join(root, relPath);
  await mkdir(dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await renameRetrying(tmp, abs);
}

/**
 * Windows refuses to replace a file another process has open for a moment (a virus scanner, the
 * search indexer, an editor reading it): retry the rename briefly before failing (M12a-5).
 */
export async function renameRetrying(from: string, to: string, attempts = 8): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= attempts || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
      await new Promise((r) => setTimeout(r, 50 * i));
    }
  }
}

export async function isProjectDir(dir: string): Promise<boolean> {
  try {
    await readFile(join(dir, PROJECT_FILE));
    return true;
  } catch {
    return false;
  }
}

/** Loads every managed file; per-file errors are collected instead of aborting. */
export async function loadProject(root: string): Promise<LoadedProject> {
  const result: LoadedProject = {
    root,
    project: null,
    files: [],
    environments: {},
    connections: {},
    tests: {},
    plans: {},
    pageObjects: {},
    proxies: {},
    errors: [],
  };
  for (const path of await walk(root)) {
    const kind = kindOf(path);
    if (!kind) continue;
    result.files.push({ path, kind });
    try {
      switch (kind) {
        case 'project':
          result.project = await loadFile(root, path, 'project');
          break;
        case 'environment':
          result.environments[path] = await loadFile(root, path, 'environment');
          break;
        case 'connection':
          result.connections[path] = await loadFile(root, path, 'connection');
          break;
        case 'test':
          result.tests[path] = await loadFile(root, path, 'test');
          break;
        case 'plan':
          result.plans[path] = await loadFile(root, path, 'plan');
          break;
        case 'pageObject':
          result.pageObjects[path] = await loadFile(root, path, 'pageObject');
          break;
        case 'proxy':
          result.proxies[path] = await loadFile(root, path, 'proxy');
          break;
        case 'layout':
          // Layout baselines: validated here, read by Check Page Layout when it runs.
          await loadFile(root, path, 'layout');
          break;
        default:
          break;
      }
    } catch (e) {
      if (e instanceof ModelValidationError) result.errors.push(e);
      else throw e;
    }
  }
  if (!result.files.some((f) => f.kind === 'project')) {
    result.errors.push(
      new ModelValidationError(PROJECT_FILE, [
        { path: '', message: 'Missing project file', line: 0, column: 0 },
      ]),
    );
  }
  return result;
}

/** Creates a new project skeleton in `dir` (must not already be a project). */
export async function createProject(dir: string, name: string): Promise<void> {
  if (await isProjectDir(dir)) throw new Error(`${dir} already contains ${PROJECT_FILE}`);
  for (const sub of ['environments', 'connections', 'tests', 'pageobjects', 'data', 'plans']) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  await writeFile(join(dir, '.gitignore'), '.saral/cache/\n.saral/drafts/\n', 'utf8');
  await saveFile(dir, PROJECT_FILE, 'project', { name, version: 1, defaultEnvironment: 'dev' });
  await saveFile(dir, 'environments/dev.yaml', 'environment', {
    name: 'dev',
    connections: {},
    variables: {},
  });
}
