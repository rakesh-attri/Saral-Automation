import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runDataDriven, runTestCase, type RunOptions, type TestResult } from '@saral/engine';
import { MemorySecretStore, type Connected } from '@saral/metadata';
import { TestCaseSchema } from '@saral/model';
import { stringify } from 'yaml';
import { builtinRegistry } from './index';

export interface UnitRunOptions {
  /** Extra test-level fields (data, setup, cleanup…). */
  test?: Record<string, unknown>;
  /** Files to put in the project (path → text, a test object (YAML), or bytes). */
  files?: Record<string, string | Uint8Array | object>;
  /** Fake API connection for every connection name. */
  api?: unknown;
  /** Project folder to use (default: a new temp folder). */
  projectRoot?: string;
  extra?: Partial<RunOptions>;
}

/** A temp project with `files` written into it. */
export async function unitProject(
  files: UnitRunOptions['files'] = {},
  root?: string,
): Promise<string> {
  const dir = root ?? (await mkdtemp(join(tmpdir(), 'saral-steps-')));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(
      abs,
      typeof content === 'string' || content instanceof Uint8Array ? content : stringify(content),
    );
  }
  return dir;
}

/** Runs browserless steps through the real engine and registry (data-driven when `test.data`). */
export async function runSteps(
  steps: unknown[],
  env: Record<string, unknown> = {},
  o: UnitRunOptions = {},
): Promise<TestResult> {
  const test = TestCaseSchema.parse({ id: 't_unit', name: 'Unit', steps, ...o.test });
  const projectRoot = await unitProject(o.files, o.projectRoot);
  return runDataDriven(test, {
    registry: builtinRegistry(),
    projectRoot,
    secrets: new MemorySecretStore(),
    variables: { env },
    retryDelayMs: 1,
    ...(o.api
      ? {
          openApi: () =>
            Promise.resolve({
              conn: o.api,
              session: { accessToken: 'fake', instanceUrl: 'https://x' },
            } as unknown as Connected),
        }
      : {}),
    ...o.extra,
  });
}

export { runTestCase };
