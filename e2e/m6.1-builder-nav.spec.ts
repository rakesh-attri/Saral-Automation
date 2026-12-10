import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect, openMetadataService } from '@saral/metadata';
import type { UiPageContextStep } from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';
import { recordViaClick, recordViaMenu, type DraftStep, type NavProposal } from '@saral/recorder';
import { runTest } from '@saral/steps';
import { editsFromDraft, stepFromEdits } from '@saral/steps/builder';
import { createBuilderHost } from '../apps/studio/main/builder';
import { createDocumentStore } from '../apps/studio/main/documents';
import { createTest } from '../apps/studio/main/tests';
import type { BuilderEvent } from '../apps/studio/shared/ipc';
import { connectionFromEnv } from './env';

/**
 * M6.1: record Connect → New Lead → 3 fields → Save entirely through the Builder recorder (session
 * start inserts Connect, navigation proposals accepted, button left-clicks recorded, right-click
 * Add & Run for fields, record id stored), then replay the saved YAML with runTest.
 */
const conn = connectionFromEnv();

test('record navigation, clicks and the record id with the Builder, then replay', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(480_000);
  const secrets = new MemorySecretStore();
  const root = await mkdtemp(join(tmpdir(), 'saral-m61-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  const admin = { ...conn, name: 'AdminDev' };
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  // Empty test: no Connect, no navigation.
  const rel = await createTest(root, {
    name: 'Recorded Nav Lead',
    folder: 'lead',
    connection: null,
  });
  expect((await loadFile(root, rel, 'test')).steps).toEqual([]);

  const { service } = await openMetadataService(admin, secrets, { projectRoot: root });
  const events: BuilderEvent[] = [];
  // Builder edits land in the open test document; Save writes the YAML (M7).
  const docs = createDocumentStore({ emit: () => undefined });
  const host = createBuilderHost({
    docs,
    secrets,
    metadata: async () => service,
    profileRoot: join(root, '.profiles'),
    headless: process.env['SARAL_E2E_HEADED'] !== '1',
    emit: (e) => {
      events.push(e);
      if (e.kind === 'status' && e.error) console.warn(e.message);
    },
  });
  const ids: string[] = [];
  const seen = new Set<string>();
  /** Next unanswered proposal matching `pred` (ignores ones already used). */
  const proposal = async (pred: (p: NavProposal) => boolean): Promise<NavProposal> => {
    let hit: NavProposal | undefined;
    await expect
      .poll(
        () => {
          hit = events
            .flatMap((e) => (e.kind === 'navigation' ? [e.proposal] : []))
            .find((p) => !seen.has(p.id) && pred(p));
          return !!hit;
        },
        { timeout: 60_000 },
      )
      .toBe(true);
    if (!hit) throw new Error('no proposal');
    seen.add(hit.id);
    return hit;
  };
  const count = (k: BuilderEvent['kind']) => events.filter((e) => e.kind === k).length;

  try {
    await host.launch(root, 'AdminDev', rel);
    expect((await docs.read(root, rel)).steps.map((s) => s.type)).toEqual(['ui.connect']);
    expect((await host.setRecordClicks(true)).recordClicks).toBe(true);
    const page = host.page();
    if (!page) throw new Error('no page');
    const scope = async () => (await activeScope(page)).locator;

    // The user types the Leads list URL: a Navigate proposal with a semantic list target.
    await page.goto(new URL('/lightning/o/Lead/list?filterName=Recent', page.url()).toString());
    const toList = await proposal((p) => p.page.kind === 'sfList' && p.page.object === 'Lead');
    expect(toList.kind).toBe('navigate');
    expect(toList.to).toMatchObject({ kind: 'list', object: 'Lead' });
    await host.acceptNav(toList, null);

    // Left-click New: recorded as a button click, then a Page Context proposal for the form.
    const recorded = count('recorded');
    await recordViaClick((await scope()).getByRole('button', { name: 'New', exact: true }));
    await expect.poll(() => count('recorded'), { timeout: 30_000 }).toBe(recorded + 1);
    const toNew = await proposal((p) => p.page.kind === 'sfRecord' && p.page.mode === 'new');
    expect(toNew.kind).toBe('pageContext');
    const onNew = await host.acceptNav(toNew, null);
    await (await scope()).getByLabel('Last Name').waitFor({ timeout: 60_000 });

    // Fields: right-click → Add & Run (M6 path).
    let selected = onNew.stepId;
    const record = async (loc: Locator, value: string) => {
      const n = count('draft');
      await recordViaMenu(loc);
      await expect.poll(() => count('draft'), { timeout: 30_000 }).toBeGreaterThan(n);
      const ev = events.filter((e) => e.kind === 'draft').at(-1);
      const d = (ev?.kind === 'draft' ? ev.draft : null) as DraftStep;
      const e = editsFromDraft(d);
      if (!e) throw new Error(`Unknown target: ${JSON.stringify(d.target)}`);
      const r = await host.add({
        step: stepFromEdits({ ...e, value }),
        pageContext: e.pageContext,
        wrap: false,
        selectedId: selected,
        run: true,
      });
      expect(r.passed, r.status).toBe(true);
      selected = r.stepId;
    };
    await record((await scope()).getByLabel('Last Name'), 'NavBuilder {UniqueId()}');
    await record((await scope()).getByLabel('Company'), 'Acme Nav');
    await record(
      (await scope()).getByRole('combobox', { name: 'Lead Status' }),
      'Working - Contacted',
    );
    host.setCursor(selected);
    // Engine clicks (Add & Run) were not recorded as extra steps.
    expect(count('recorded')).toBe(recorded + 1);

    // A person doesn't click within the 150 ms after Add & Run where engine clicks are ignored.
    await page.waitForTimeout(500);
    // Left-click Save: recorded, then the record id offer and a Page Context proposal for the view.
    await recordViaClick((await scope()).getByRole('button', { name: 'Save', exact: true }));
    await expect.poll(() => count('saveOffer'), { timeout: 60_000 }).toBe(1);

    const offer = events.find((e) => e.kind === 'saveOffer');
    if (offer?.kind !== 'saveOffer') throw new Error('no save offer');
    expect(offer.recordId).toMatch(/^00Q/);
    ids.push(offer.recordId);
    await host.storeRecordId(offer.stepId, 'LastRecordId', offer.recordId);
    const toView = await proposal((p) => p.page.kind === 'sfRecord' && p.page.mode === 'view');
    expect(toView.kind).toBe('pageContext');
    await host.acceptNav(toView, null);
  } finally {
    await host.close();
    await docs.save(root, rel);
  }

  // Saved YAML: Connect, Navigate(list), Page Context list[New], Page Context new[3 fields, Save], view.
  const yaml = await readFile(join(root, rel), 'utf8');
  await test.info().attach('RecordedNavLead.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name|locator\(/i);
  expect(yaml).not.toMatch(/\/lightning\/|00Q[a-zA-Z0-9]{12}/);
  const saved = await loadFile(root, rel, 'test');
  expect(saved.steps.map((s) => s.type)).toEqual([
    'ui.connect',
    'ui.navigate',
    'ui.pageContext',
    'ui.pageContext',
    'ui.pageContext',
  ]);
  const [, nav, onList, onNewForm, onView] = saved.steps as [
    unknown,
    { to: unknown },
    UiPageContextStep,
    UiPageContextStep,
    UiPageContextStep,
  ];
  expect(nav.to).toMatchObject({ kind: 'list', object: 'Lead' });
  expect(onList.page).toMatchObject({ kind: 'sfList', object: 'Lead' });
  expect(onList.steps.map((s) => (s.type === 'ui.action' ? s.target : null))).toEqual([
    expect.objectContaining({ kind: 'sfButton', name: expect.stringMatching(/^New$/i) }),
  ]);
  expect(onNewForm.page).toMatchObject({ kind: 'sfRecord', object: 'Lead', mode: 'new' });
  const kids = onNewForm.steps.map((s) => (s.type === 'ui.action' ? s : null));
  expect(kids.map((s) => s?.target)).toEqual([
    { kind: 'sfField', object: 'Lead', field: 'LastName', section: null },
    { kind: 'sfField', object: 'Lead', field: 'Company', section: null },
    { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
    expect.objectContaining({ kind: 'sfButton' }),
  ]);
  expect(kids[3]?.options.saveTo).toBe('LastRecordId');
  expect(onView.page).toMatchObject({ kind: 'sfRecord', object: 'Lead', mode: 'view' });

  try {
    const replayed = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), 'saral-m61-run-')),
    });
    const id = replayed.variables['LastRecordId'];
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
