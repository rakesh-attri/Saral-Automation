import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { activeScope, findFrame } from '@saral/locators';
import { MemorySecretStore, openMetadataService } from '@saral/metadata';
import { loadFile, saveFile } from '@saral/model/node';
import { recordViaMenu, type DraftStep } from '@saral/recorder';
import { runTest } from '@saral/steps';
import {
  editsFromDraft,
  fieldDropStep,
  stepFromEdits,
  valueTypeOfField,
  type BuilderEdits,
} from '@saral/steps/builder';
import { fieldDropTarget, newStepId, type TestCase } from '@saral/model';
import { createBuilderHost } from '../apps/studio/main/builder';
import { createDocumentStore } from '../apps/studio/main/documents';
import { connectionFromEnv } from './env';

/**
 * F076 Frame scope: a step recorded inside a Setup page iframe (Custom Settings, a classic page in
 * a frame) is saved with its frame and replays.
 * F061 Re-run Step: an existing step is edited in the Saral Recorder, replaced in place as one
 * undo entry and run again in the same browser.
 */
const conn = connectionFromEnv();
const SETUP_PAGE = '/lightning/setup/CustomSettings/home';
const SETUP_FRAME = '/setup/ui/listCustomSettings.apexp';
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

test('Saral Recorder: Frame scope and Re-run Step', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(420_000);
  const secrets = new MemorySecretStore();
  // F047 / F065: a Password variable the Variables panel must mask.
  await secrets.set('variables', 'E2EPortal', 'Pw-e2e-Secret');
  const root = await mkdtemp(join(tmpdir(), 'saral-m75rec-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  const admin = { ...conn, name: 'AdminDev' };
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  const rel = 'tests/setup/FrameAndRerun.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_m75rec',
    name: 'Frame and Re-run',
    parameters: { portalPassword: { type: 'password', key: 'E2EPortal' } },
    steps: [
      { id: 's_0001', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_0002',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'url', url: SETUP_PAGE },
      },
    ],
  });

  const { service } = await openMetadataService(admin, secrets, { projectRoot: root });
  const drafts: DraftStep[] = [];
  const docs = createDocumentStore({ emit: () => undefined });
  const host = createBuilderHost({
    docs,
    secrets,
    metadata: async () => service,
    profileRoot: join(root, '.profiles'),
    headless: process.env['SARAL_E2E_HEADED'] !== '1',
    emit: (e) => {
      if (e.kind === 'draft') drafts.push(e.draft);
      if (e.kind === 'status' && e.error) console.warn(e.message);
    },
  });

  const record = async (loc: Locator, edit: (e: BuilderEdits) => BuilderEdits) => {
    const n = drafts.length;
    log('record: right-click');
    await recordViaMenu(loc);
    log('record: waiting for draft');
    await expect.poll(() => drafts.length, { timeout: 30_000 }).toBeGreaterThan(n);
    const d = drafts[drafts.length - 1] as DraftStep;
    const e = editsFromDraft(d);
    if (!e) throw new Error(`Unknown target: ${JSON.stringify(d.target)}`);
    log(`record: Add & Run ${JSON.stringify(d.target)}`);
    const r = await host.add({
      step: stepFromEdits(edit(e)),
      pageContext: e.pageContext,
      wrap: true,
      selectedId: null,
      run: true,
    });
    expect(r.passed, r.status).toBe(true);
    return { draft: d, stepId: r.stepId };
  };

  let frameStepId = '';
  try {
    log('launch');
    await host.launch(root, 'AdminDev', rel);
    log('launched');
    const page = host.page();
    if (!page) throw new Error('no page');

    // F076: right-click the "New" button inside the Setup page's frame.
    await page.goto(new URL(SETUP_PAGE, page.url()).toString());
    const frame = await findFrame(page, { url: SETUP_FRAME }, 60_000);
    log('frame found');
    const newButton = frame.getByRole('button', { name: 'New', exact: true });
    await newButton.waitFor({ timeout: 60_000 });
    const inFrame = await record(newButton, (e) => ({
      ...e,
      interaction: 'assertState',
      attribute: 'enabled',
    }));
    frameStepId = inFrame.stepId;
    expect(inFrame.draft.frame).toEqual({ url: SETUP_FRAME });
    expect(inFrame.draft.target).toMatchObject({ kind: 'sfButton', name: 'New' });
    expect(inFrame.draft.subContext).toContain(`Frame: ${SETUP_FRAME}`);

    // F061: record Company on a new Lead, then edit it with Re-run Step.
    await page.goto(new URL('/lightning/o/Lead/new', page.url()).toString());
    const scope = async () => (await activeScope(page)).locator;
    await (await scope()).getByLabel('Company').waitFor({ timeout: 60_000 });
    const company = await record((await scope()).getByLabel('Company'), (e) => ({
      ...e,
      value: 'Rerun One',
    }));
    await expect((await scope()).getByLabel('Company')).toHaveValue('Rerun One');
    const before = await docs.read(root, rel);
    const at = JSON.stringify(before).indexOf(company.stepId);
    const added = await loadStep(before, company.stepId);
    const r = await host.rerun({
      stepId: company.stepId,
      step: { ...added, value: { type: 'text', expr: 'Rerun Two' } },
      run: true,
    });
    expect(r.passed, r.status).toBe(true);
    await expect((await scope()).getByLabel('Company')).toHaveValue('Rerun Two');
    // Replaced in place: same id at the same position, one undo entry.
    expect(JSON.stringify(r.test).indexOf(company.stepId)).toBe(at);
    expect(JSON.stringify(r.test)).toContain('Rerun Two');
    expect(JSON.stringify(r.test)).not.toContain('Rerun One');
    const undone = await docs.undo(root, rel);
    expect(undone.redoLabel).toBe('Re-run Step');
    expect(JSON.stringify(undone.test)).toContain('Rerun One');
    await docs.redo(root, rel);

    // F065 Variables panel: a read with saveTo shows its variable, scope and value; the
    // Password variable shows ***.
    const readCo = await record((await scope()).getByLabel('Company'), (e) => ({
      ...e,
      interaction: 'read',
      options: { ...e.options, saveTo: 'companyRead' },
    }));
    expect(readCo.draft.target).toMatchObject({ field: 'Company' });
    const vars = host.variables();
    expect(vars.variables).toEqual(
      expect.arrayContaining([
        { name: 'companyRead', scope: 'test', value: 'Rerun Two' },
        { name: 'portalPassword', scope: 'test', value: '***' },
      ]),
    );
    expect(vars.lastOutput).toEqual({ stepId: readCo.stepId, value: 'Rerun Two' });
    expect(JSON.stringify(vars)).not.toContain('Pw-e2e-Secret');

    // F051 Field drop: Lead.Title from the Metadata Explorer onto the Lead UI Page Context.
    const pcId = findPageContextOf(r.test, company.stepId);
    const title = await service.field('Lead', 'Title');
    if (!title) throw new Error('Lead.Title is not in the Metadata Cache');
    const drop = { object: 'Lead', field: title.apiName, valueType: valueTypeOfField(title) };
    const where = fieldDropTarget(r.test, 'Lead', { refId: pcId, position: 'before' });
    if ('problem' in where) throw new Error(where.problem);
    expect(where.to).toEqual({ refId: pcId, position: 'inside' });
    const dropped = await docs.apply(root, rel, {
      kind: 'insert',
      step: fieldDropStep(drop, newStepId(r.test)),
      to: where.to,
    });
    const dropId = dropped.selection?.[0] ?? '';
    const step = loadStep(dropped.test, dropId);
    expect(step).toMatchObject({
      type: 'ui.action',
      target: { kind: 'sfField', object: 'Lead', field: 'Title', section: null },
      interaction: 'set',
    });
    expect(JSON.stringify(step)).not.toMatch(/xpath|css=|selector|locator/i);
    // Fill in the value and run it in the same browser (Save & Run).
    const ran = await host.rerun({
      stepId: dropId,
      step: { ...step, value: { type: 'text', expr: 'Dropped Title' } },
      run: true,
    });
    expect(ran.passed, ran.status).toBe(true);
    await expect((await scope()).getByLabel('Title')).toHaveValue('Dropped Title');
    // The Lead form is left unsaved; the replay below only runs the Setup part.
  } finally {
    await host.close();
    await docs.save(root, rel);
  }

  const yaml = await readFile(join(root, rel), 'utf8');
  await test.info().attach('FrameAndRerun.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).toContain(`url: ${SETUP_FRAME}`);
  expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name|locator\(/i);

  // Replay only the Setup frame step: connect, navigate, its UI Page Context.
  const saved = await loadFile(root, rel, 'test');
  const setupOnly = {
    ...saved,
    steps: saved.steps.filter(
      (s) =>
        s.type !== 'ui.pageContext' ||
        s.steps.some((c) => c.id === frameStepId && c.type === 'ui.action'),
    ),
  };
  const replayRel = 'tests/setup/FrameReplay.test.yaml';
  await saveFile(root, replayRel, 'test', { ...setupOnly, id: 't_m75rep' });
  try {
    const replayed = await runTest(join(root, replayRel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), 'saral-m75rec-run-')),
    });
    const all = flattenResults(replayed.steps);
    const failures = all
      .filter((s) => s.status === 'failed')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    expect(all.find((s) => s.id === frameStepId)?.logs.join('\n')).toContain(
      `in frame ${SETUP_FRAME}`,
    );
    expect(replayed.status).toBe('passed');
  } finally {
    service.cache.close();
  }
});

function loadStep(test: { steps: unknown[] }, id: string): Record<string, unknown> {
  const walk = (steps: unknown[]): Record<string, unknown> | null => {
    for (const s of steps as Record<string, unknown>[]) {
      if (s['id'] === id) return s;
      const kids = s['steps'];
      if (Array.isArray(kids)) {
        const hit = walk(kids);
        if (hit) return hit;
      }
    }
    return null;
  };
  const hit = walk(test.steps);
  if (!hit) throw new Error(`step ${id} not found`);
  return hit;
}

function findPageContextOf(test: TestCase, id: string): string {
  for (const s of test.steps)
    if (s.type === 'ui.pageContext' && s.steps.some((c) => c.id === id)) return s.id;
  throw new Error(`no UI Page Context holds ${id}`);
}
