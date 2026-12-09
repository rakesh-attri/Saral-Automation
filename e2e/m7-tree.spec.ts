import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults, type TestResult } from '@saral/engine';
import { MemorySecretStore, connect } from '@saral/metadata';
import { isDisabled, locate, type Step } from '@saral/model';
import { loadFile } from '@saral/model/node';
import { runTest } from '@saral/steps';
import { createDocumentStore } from '../apps/studio/main/documents';
import { connectionFromEnv } from './env';

/**
 * M7: edit the sample Create Lead test through the tree operations Studio and the Builder share —
 * reorder, group, disable, undo/redo, delete + undo — save, then replay the saved YAML against the
 * Dev org: it passes and the disabled step is skipped.
 */
/** Non-null or fail (the lint rules forbid `!`). */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing value');
  return v;
}

const conn = connectionFromEnv();
const REL = 'tests/lead/CreateLead.test.yaml';

test('reorder, group, disable, undo, save, replay', async () => {
  const info = test.info();
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(300_000);
  const root = await mkdtemp(join(tmpdir(), 'saral-m7-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  const original = await readFile(join(root, REL), 'utf8');
  const docs = createDocumentStore({ emit: () => undefined });
  const opened = await docs.open(root, REL);
  if (!opened.ok) throw new Error('sample test is invalid');

  const fieldsOf = (steps: Step[]) => {
    const on = locate(steps, 's_7f2a')?.step;
    return on && 'steps' in on ? on.steps : [];
  };

  // Reorder: Status before Company.
  let s = await docs.apply(root, REL, {
    kind: 'move',
    ids: ['s_7f2d'],
    to: { refId: 's_7f2c', position: 'before' },
  });
  expect(fieldsOf(s.test.steps).map((x) => x.id)).toEqual(['s_7f2b', 's_7f2d', 's_7f2c', 's_7f2e']);

  // Group the three field sets (multi-select in any order).
  s = await docs.apply(root, REL, {
    kind: 'group',
    ids: ['s_7f2c', 's_7f2b', 's_7f2d'],
    name: 'Lead fields',
  });
  const groupId = s.selection?.[0] ?? '';
  const group = fieldsOf(s.test.steps)[0];
  expect(group).toMatchObject({ id: groupId, type: 'group', name: 'Lead fields' });
  expect(group && 'steps' in group ? group.steps.map((x) => x.id) : []).toEqual([
    's_7f2b',
    's_7f2d',
    's_7f2c',
  ]);

  // Disable the field-level API check, undo, redo.
  s = await docs.apply(root, REL, { kind: 'setDisabled', ids: ['s_9b03'], disabled: true });
  expect(isDisabled(must(locate(s.test.steps, 's_9b03')).step)).toBe(true);
  s = await docs.undo(root, REL);
  expect(isDisabled(must(locate(s.test.steps, 's_9b03')).step)).toBe(false);
  expect(s).toMatchObject({ redoLabel: 'Disable 1 step', undoLabel: 'Group 3 steps' });
  s = await docs.redo(root, REL);
  expect(isDisabled(must(locate(s.test.steps, 's_9b03')).step)).toBe(true);

  // A destructive edit undone: deleting the cleanup step and getting it back.
  s = await docs.apply(root, REL, { kind: 'delete', ids: ['s_9b04'] });
  expect(locate(s.test.steps, 's_9b04')).toBeNull();
  s = await docs.undo(root, REL);
  expect(locate(s.test.steps, 's_9b04')).not.toBeNull();
  expect(s.dirty).toBe(true);
  // Nothing on disk until Save.
  expect(await readFile(join(root, REL), 'utf8')).toBe(original);

  s = await docs.save(root, REL);
  expect(s.dirty).toBe(false);
  const yaml = await readFile(join(root, REL), 'utf8');
  await info.attach('CreateLead.edited.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name|locator\(/i);
  const saved = await loadFile(root, REL, 'test');
  expect(saved.steps.map((x) => x.id)).toEqual(opened.state.test.steps.map((x) => x.id));
  expect(fieldsOf(saved.steps).map((x) => x.id)).toEqual([groupId, 's_7f2e']);
  expect(isDisabled(must(locate(saved.steps, 's_9b03')).step)).toBe(true);

  // Replay the saved YAML.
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
  expect(steps.find((x) => x.id === 's_9b03')?.status).toBe('skipped');
  expect(steps.find((x) => x.id === groupId)?.status).toBe('passed');
  // The reordered fields ran in their new order.
  const order = steps.map((x) => x.id);
  expect(order.indexOf('s_7f2d')).toBeLessThan(order.indexOf('s_7f2c'));
  // The Lead was deleted by the (restored) cleanup step.
  const { conn: api } = await connect(conn, secrets);
  const left = await api.query(
    `SELECT Id FROM Lead WHERE Id = '${String(result.variables['leadId'])}'`,
  );
  expect(left.totalSize).toBe(0);
});
