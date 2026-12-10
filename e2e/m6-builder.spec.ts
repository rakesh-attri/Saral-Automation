import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect, openMetadataService } from '@saral/metadata';
import { recordViaMenu, type DraftStep } from '@saral/recorder';
import { runTest } from '@saral/steps';
import { editsFromDraft, stepFromEdits } from '@saral/steps/builder';
import { loadFile, saveFile } from '@saral/model/node';
import { createBuilderHost } from '../apps/studio/main/builder';
import { createDocumentStore } from '../apps/studio/main/documents';
import { connectionFromEnv } from './env';

/**
 * M6: record "Create Lead" by right-clicking in the real Builder browser (recorder → interpreter →
 * draft → Add & Run through the Studio Builder host and the engine), then replay the saved YAML.
 */
const conn = connectionFromEnv();

test('record Create Lead with the Builder, then replay it', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(420_000);
  const secrets = new MemorySecretStore();
  const root = await mkdtemp(join(tmpdir(), 'saral-m6-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  const admin = { ...conn, name: 'AdminDev' };
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  const rel = 'tests/lead/RecordedLead.test.yaml';
  // Navigation is not recorded by right-click in M6; the test starts with it.
  await saveFile(root, rel, 'test', {
    id: 't_m6rec',
    name: 'Recorded Lead',
    tags: ['m6'],
    steps: [
      { id: 's_0001', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_0002',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'new', object: 'Lead' },
      },
    ],
  });

  const { service } = await openMetadataService(admin, secrets, { projectRoot: root });
  const drafts: DraftStep[] = [];
  // Builder edits land in the open test document; Save writes the YAML (M7).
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
  const ids: string[] = [];
  let replayed: Awaited<ReturnType<typeof runTest>> | undefined;
  try {
    await host.launch(root, 'AdminDev', rel);
    // Navigation is seeded in the YAML; in the Builder the user just goes there.
    const page = host.page();
    if (!page) throw new Error('no page');
    await page.goto(new URL('/lightning/o/Lead/new', page.url()).toString());
    const scope = async () => (await activeScope(page)).locator;
    await (await scope()).getByLabel('Last Name').waitFor({ timeout: 60_000 });

    const record = async (loc: Locator, value: string | null, saveTo?: string) => {
      const n = drafts.length;
      await recordViaMenu(loc);
      await expect.poll(() => drafts.length, { timeout: 30_000 }).toBeGreaterThan(n);
      const d = drafts[drafts.length - 1] as DraftStep;
      const e = editsFromDraft(d);
      if (!e) throw new Error(`Unknown target: ${JSON.stringify(d.target)}`);
      const r = await host.add({
        step: stepFromEdits({
          ...e,
          ...(value !== null ? { value } : {}),
          options: { ...e.options, ...(saveTo ? { saveTo } : {}) },
        }),
        pageContext: e.pageContext,
        wrap: false,
        selectedId: null,
        run: true,
      });
      expect(r.passed, r.status).toBe(true);
      return d;
    };

    const ln = await record((await scope()).getByLabel('Last Name'), 'Builder {UniqueId()}');
    expect(ln.target).toMatchObject({ kind: 'sfField', object: 'Lead', field: 'LastName' });
    const co = await record((await scope()).getByLabel('Company'), 'Acme Corp');
    expect(co.target).toMatchObject({ field: 'Company' });
    const st = await record(
      (await scope()).getByRole('combobox', { name: 'Lead Status' }),
      'Working - Contacted',
    );
    expect(st.target).toMatchObject({ field: 'Status' });
    expect(st.valueType).toBe('picklist');
    expect(st.picklistValues).toContain('Working - Contacted');
    const sv = await record(
      (await scope()).getByRole('button', { name: 'Save', exact: true }),
      null,
      'leadId',
    );
    expect(sv.target).toMatchObject({ kind: 'sfButton' });
    await page.waitForURL(/\/lightning\/r\/(Lead\/)?00Q\w+\/view/, { timeout: 60_000 });
    const recId = /00Q\w{12,15}/.exec(page.url())?.[0];
    if (recId) ids.push(recId);
  } finally {
    await host.close();
    await docs.save(root, rel);
  }

  // Saved YAML: one Page Context Lead/new with 4 semantic steps, no selectors.
  const yaml = await readFile(join(root, rel), 'utf8');
  await test.info().attach('RecordedLead.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name|locator\(/i);
  const saved = await loadFile(root, rel, 'test');
  const on = saved.steps.filter((s) => s.type === 'ui.pageContext');
  expect(on).toHaveLength(1);
  const children = on[0]?.type === 'ui.pageContext' ? on[0].steps : [];
  expect(children.map((s) => (s.type === 'ui.action' ? s.target : null))).toEqual([
    { kind: 'sfField', object: 'Lead', field: 'LastName', section: null },
    { kind: 'sfField', object: 'Lead', field: 'Company', section: null },
    { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
    expect.objectContaining({ kind: 'sfButton' }),
  ]);

  try {
    replayed = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), 'saral-m6-run-')),
    });
    const id = replayed.variables['leadId'];
    if (typeof id === 'string') ids.push(id);
    const failures = flattenResults(replayed.steps)
      .filter((s) => s.status === 'failed')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    expect(replayed.status).toBe('passed');
    expect(id).toMatch(/^00Q/);
  } finally {
    const { conn: api } = await connect(admin, secrets);
    for (const id of ids)
      await api
        .sobject('Lead')
        .destroy(id)
        .catch(() => undefined);
    service.cache.close();
  }
});
