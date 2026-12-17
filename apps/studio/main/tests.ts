import { access, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { TestCaseSchema, kindOf, seedRecording, type TestCase } from '@saral/model';
import { saveFile } from '@saral/model/node';
import type { NewTestInput } from '../shared/ipc';

const SAFE = /^[A-Za-z0-9][\w .-]*$/;

/** Checks a project-relative test path (no escaping the project, must be `*.test.yaml`). */
export function testRelPath(relPath: string): string {
  const rel = relPath.replaceAll('\\', '/');
  if (rel.split('/').some((p) => p === '..' || p === '') || /^[a-z]:|^\//i.test(rel))
    throw new Error(`Not a test file in this project: ${relPath}`);
  if (kindOf(rel) !== 'test') throw new Error(`Not a test file in this project: ${relPath}`);
  return rel;
}

/** Creates `tests/<folder>/<Name>.test.yaml`; returns its project-relative path. */
export async function createTest(root: string, input: NewTestInput): Promise<string> {
  const name = input.name.trim();
  if (!SAFE.test(name)) throw new Error('Test name may use letters, digits, space, . - _');
  const folder = input.folder
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
  if (folder.some((p) => !SAFE.test(p) || p === '..'))
    throw new Error('Folder may use letters, digits, space, . - _ and /');
  const file = `${name.replace(/\s+/g, '')}.test.yaml`;
  const rel = testRelPath(['tests', ...folder, file].join('/'));
  const exists = await access(join(root, rel)).then(
    () => true,
    () => false,
  );
  if (exists) throw new Error(`${rel} already exists`);
  const empty: TestCase = { id: `t_${Date.now().toString(36)}`, name, tags: [], steps: [] };
  const test = input.connection
    ? seedRecording(empty, input.connection, {
        app: input.app ?? null,
        startPage: input.startPage ?? null,
      })
    : empty;
  await saveFile(root, rel, 'test', test);
  return rel;
}

/** Creates `tests/<folder>` (New Test dialog, *New folder*); returns the folder under `tests/`. */
export async function createTestFolder(root: string, folder: string): Promise<string> {
  const parts = folder
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
  if (!parts.length || parts.some((p) => !SAFE.test(p) || p === '..'))
    throw new Error('Folder may use letters, digits, space, . - _ and /');
  await mkdir(join(root, 'tests', ...parts), { recursive: true });
  return parts.join('/');
}

/** Folders under `tests/` (forward slashes), for the New Test dialog. */
export async function listTestFolders(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string[]) => {
    const entries = await readdir(join(root, 'tests', ...rel), { withFileTypes: true }).catch(
      () => [],
    );
    for (const e of entries)
      if (e.isDirectory()) {
        out.push([...rel, e.name].join('/'));
        await walk([...rel, e.name]);
      }
  };
  await walk([]);
  return out.sort();
}

/** Validates and saves a test edited in Studio. */
export async function saveTest(root: string, relPath: string, test: unknown): Promise<TestCase> {
  const rel = testRelPath(relPath);
  const parsed = TestCaseSchema.parse(test);
  await saveFile(root, rel, 'test', parsed);
  return parsed;
}
