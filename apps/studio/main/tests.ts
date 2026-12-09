import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { TestCaseSchema, kindOf, type Step, type TestCase } from '@saral/model';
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
  const steps: Step[] = input.connection
    ? [
        {
          id: 's_0001',
          type: 'ui.connect',
          connection: input.connection,
          waits: {
            before: 'none',
            after: 'none',
            timeoutMs: 120000,
            pollMs: 100,
            waitForRefresh: false,
          },
          options: {
            screenshot: 'onFailure',
            continueOnFail: false,
            retries: 'inherit',
            disabled: false,
            scrollIntoView: true,
            highlight: false,
          },
        },
      ]
    : [];
  const test: TestCase = {
    id: `t_${Date.now().toString(36)}`,
    name,
    tags: [],
    steps,
  };
  await saveFile(root, rel, 'test', test);
  return rel;
}

/** Validates and saves a test edited in Studio. */
export async function saveTest(root: string, relPath: string, test: unknown): Promise<TestCase> {
  const rel = testRelPath(relPath);
  const parsed = TestCaseSchema.parse(test);
  await saveFile(root, rel, 'test', parsed);
  return parsed;
}
