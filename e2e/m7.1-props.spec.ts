import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults, type TestResult } from '@saral/engine';
import { MemorySecretStore, connect } from '@saral/metadata';
import {
  contextAt,
  defaultStep,
  locate,
  newStepId,
  type DropTarget,
  type Step,
  type StepType,
} from '@saral/model';
import { loadFile } from '@saral/model/node';
import { runTest } from '@saral/steps';
import { nodeAt, pathKey, setAt, stepForm, validateStep, type Path } from '@saral/steps/form';
import { createDocumentStore, type DocumentStore } from '../apps/studio/main/documents';
import { draftDir } from '../apps/studio/main/drafts';
import { connectionFromEnv } from './env';

/**
 * M7.1: add a Set Values step from the palette and fill it through the properties form model
 * (schema-generated form, no YAML), point the Company field and the field check at the new
 * variable the same way, survive a simulated crash via the autosaved draft, save, then replay
 * the saved YAML against the Dev org.
 */
/** Non-null or fail (the lint rules forbid `!`). */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing value');
  return v;
}

const conn = connectionFromEnv();
const REL = 'tests/lead/CreateLead.test.yaml';

/**
 * One form edit, exactly as the properties panel makes it: the path must be a field of the
 * step's generated form, the edited step must validate, and it goes in as a coalescing `replace`.
 */
async function formEdit(
  docs: DocumentStore,
  root: string,
  id: string,
  path: Path,
  value: unknown,
): Promise<Step> {
  const step = must(locate((await docs.read(root, REL)).steps, id)).step;
  const field = must(nodeAt(stepForm(step.type), path));
  expect(field.kind).not.toBe('unsupported');
  const next = setAt(step, path, value);
  expect(validateStep(step.type, next)).toEqual({});
  const s = await docs.apply(root, REL, {
    kind: 'replace',
    id,
    step: next,
    coalesce: `props:${id}:${pathKey(path)}`,
    field: field.label,
  });
  return must(locate(s.test.steps, id)).step;
}

/** The palette's insert: default step at the insertion point, as `TestViewer.pick` does it. */
async function paletteInsert(
  docs: DocumentStore,
  root: string,
  type: StepType,
  to: DropTarget,
): Promise<string> {
  const test = await docs.read(root, REL);
  const step = defaultStep(type, { id: newStepId(test), ...contextAt(test, to) });
  const s = await docs.apply(root, REL, { kind: 'insert', step, to });
  return must(s.selection?.[0]);
}

test('Set Values from the palette via the form, crash-safe draft, save, replay', async () => {
  const info = test.info();
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(300_000);
  const root = await mkdtemp(join(tmpdir(), 'saral-m71-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  const original = await readFile(join(root, REL), 'utf8');

  // --- Session 1: edit through the form, autosave, then "crash" (no save, no discard).
  const crashed = createDocumentStore({ emit: () => undefined });
  if (!(await crashed.open(root, REL)).ok) throw new Error('sample test is invalid');

  const svId = await paletteInsert(crashed, root, 'setValues', {
    refId: 's_1a01',
    position: 'after',
  });
  const placeholder = must(locate((await crashed.read(root, REL)).steps, svId)).step;
  expect(placeholder.type).toBe('setValues');
  await formEdit(crashed, root, svId, ['values', 0, 'name'], 'companyName');
  // Typing the value in a few keystrokes coalesces into one undo entry.
  for (const v of ['Saral', 'Saral M7.1', 'Saral M7.1 {UniqueId()}'])
    await formEdit(crashed, root, svId, ['values', 0, 'expr'], v);
  const sv = must(locate((await crashed.read(root, REL)).steps, svId)).step;
  expect(sv).toMatchObject({
    type: 'setValues',
    values: [{ name: 'companyName', expr: 'Saral M7.1 {UniqueId()}', scope: 'test' }],
  });

  // The Company field and the field check use the new variable (also through the form).
  await formEdit(crashed, root, 's_7f2c', ['value', 'expr'], '{companyName}');
  await formEdit(
    crashed,
    root,
    's_9b03',
    ['expected'],
    '{lastName} / {companyName} / {leadStatus}',
  );
  const opened = await crashed.open(root, REL);
  expect(opened.ok && opened.state).toMatchObject({
    dirty: true,
    undoLabel: 'Edit Assert · Expected',
  });

  expect(await crashed.autosave()).toBe(1);
  expect(await readdir(draftDir(root))).toHaveLength(1);
  expect(await readFile(join(root, REL), 'utf8')).toBe(original);
  const edited = (await crashed.read(root, REL)).steps;

  // --- Session 2: the draft is offered and restored, then saved.
  const docs = createDocumentStore({ emit: () => undefined });
  expect((await docs.drafts(root)).map((d) => d.relPath)).toEqual([REL]);
  const reopened = await docs.open(root, REL);
  expect(reopened.ok && reopened.draft).toMatchObject({ stale: false, error: null });
  const restored = await docs.restoreDraft(root, REL);
  expect(restored.test.steps).toEqual(edited);
  expect(restored.undoLabel).toBe('Restore unsaved changes');
  const saved = await docs.save(root, REL);
  expect(saved.dirty).toBe(false);
  expect(await readdir(draftDir(root))).toEqual([]);

  const yaml = await readFile(join(root, REL), 'utf8');
  await info.attach('CreateLead.m7.1.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name|locator\(/i);
  const onDisk = await loadFile(root, REL, 'test');
  expect(onDisk.steps.map((s) => s.id).slice(0, 3)).toEqual(['s_1a00', 's_1a01', svId]);
  expect(must(locate(onDisk.steps, svId)).step).toMatchObject({
    values: [{ name: 'companyName', expr: 'Saral M7.1 {UniqueId()}' }],
  });
  expect(must(locate(onDisk.steps, 's_7f2c')).step).toMatchObject({
    value: { expr: '{companyName}' },
  });

  // --- Replay the saved YAML.
  const secrets = new MemorySecretStore();
  let result: TestResult | undefined;
  try {
    result = await runTest(join(root, REL), 'dev', {
      secrets,
      connections: { AdminDev: { ...conn, name: 'AdminDev' } },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: join(root, 'results'),
    });
  } finally {
    const id = result?.variables['leadId'];
    if (typeof id === 'string' && result?.status !== 'passed') {
      const { conn: api } = await connect(conn, secrets);
      await api
        .sobject('Lead')
        .destroy(id)
        .catch(() => undefined);
    }
  }
  await info.attach('result.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  });
  const steps = flattenResults(result.steps);
  console.log(
    steps
      .map((x) => `${x.status.padEnd(7)} ${String(x.durationMs).padStart(6)} ms  ${x.label}`)
      .join('\n'),
  );
  expect(
    steps.filter((x) => x.status === 'failed').map((x) => `${x.id}: ${x.error?.message}`),
  ).toEqual([]);
  expect(result.status).toBe('passed');
  expect(steps.find((x) => x.id === svId)?.status).toBe('passed');
  const company = result.variables['companyName'];
  expect(company).toMatch(/^Saral M7\.1 \S+$/);
  // s_9b03 compared the saved Lead's Company with {companyName} through SOQL.
  expect(steps.find((x) => x.id === 's_9b03')?.status).toBe('passed');
  const rows = result.variables['rows'] as { Company?: string }[] | undefined;
  expect(rows?.[0]?.Company).toBe(company);
  // The Lead was deleted by the cleanup step.
  const { conn: api } = await connect(conn, secrets);
  const left = await api.query(
    `SELECT Id FROM Lead WHERE Id = '${String(result.variables['leadId'])}'`,
  );
  expect(left.totalSize).toBe(0);
});
