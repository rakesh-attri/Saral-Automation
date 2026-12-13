import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { MemorySecretStore, connect, openMetadataService } from '@saral/metadata';
import { saveFile, loadFile } from '@saral/model/node';
import { recordViaMenu, type DraftStep } from '@saral/recorder';
import { runTest } from '@saral/steps';
import { editsFromDraft, stepFromEdits } from '@saral/steps/builder';
import type { PoElement, Connection } from '@saral/model';
import { createBuilderHost } from '../apps/studio/main/builder';
import { createDocumentStore } from '../apps/studio/main/documents';
import { addPoElement, savePageObject } from '../apps/studio/main/pageObjects';
import { connectionFromEnv } from './env';

/**
 * M10 against the Dev org (fixtures in fixtures/sf-dev-org: Visualforce tab `Saral_M10`, LWC tab
 * `Saral_M10_LWC`, Lead approval process `Saral_Lead_Approval`):
 * 1. Record page-object steps on the Visualforce page (in its Lightning frame) and inside the
 *    custom LWC's shadow tree with the Saral Recorder, then replay the saved test.
 * 2. Row Scope on a Lead list view (find by Name with scrolling, read a cell, row action Delete)
 *    and on an Account's Contacts related list (tiles on the record page, the grid on View All),
 *    plus table asserts and the Lead approval process.
 * 3. Console Tab: open a workspace tab and a sub-tab, switch between them, close one.
 */
const conn = connectionFromEnv();
const headless = process.env['SARAL_E2E_HEADED'] !== '1';

async function project(prefix: string, admin: Connection) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  return root;
}
/** Org pop-ups (in-app guidance, announcements) open as modals over the page: close them. */
async function closePopups(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const dlg = page
      .locator('section[role="dialog"], div[role="dialog"]')
      .filter({ visible: true })
      .last();
    if (!(await page.locator('.slds-backdrop_open').filter({ visible: true }).count())) return;
    const title = (
      await dlg
        .locator('h1, h2')
        .first()
        .innerText({ timeout: 1000 })
        .catch(() => '')
    ).trim();
    console.log(`closing pop-up "${title}"`);
    const close = dlg
      .getByRole('button', { name: /^(Close|Cancel|Dismiss|Got it|No thanks|Done)/i })
      .first();
    if (await close.count()) await close.click({ timeout: 5000 }).catch(() => undefined);
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }
}
const failuresOf = (r: Awaited<ReturnType<typeof runTest>>) =>
  flattenResults(r.steps)
    .filter((s) => s.status === 'failed')
    .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);

test('record page-object steps on a Visualforce page and a custom LWC, then replay', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(480_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const root = await project('saral-m10-po-', admin);
  const rel = 'tests/m10/PageObjects.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_m10po',
    name: 'Page objects',
    steps: [
      { id: 's_0001', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_0002',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'url', url: '/lightning/n/Saral_M10' },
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
    headless,
    emit: (e) => {
      if (e.kind === 'draft') drafts.push(e.draft);
      if (e.kind === 'status' && e.error) console.warn(e.message);
    },
  });
  const VF = 'pageobjects/SaralInvoices.po.yaml';
  const LWC = 'pageobjects/SaralTasks.po.yaml';
  const tag = Date.now().toString(36);
  const capture = async (loc: Locator) => {
    const p = host.page();
    if (p) await closePopups(p);
    const n = drafts.length;
    await recordViaMenu(loc);
    await expect.poll(() => drafts.length, { timeout: 30_000 }).toBeGreaterThan(n);
    const d = drafts[drafts.length - 1] as DraftStep;
    return d;
  };
  /** New page-object element from the draft: the first candidate matching one element. */
  const saveElement = async (
    d: DraftStep,
    path: string,
    name: string,
    valueType: PoElement['valueType'],
  ) => {
    expect(d.target.kind).toBe('unknown');
    const tested = await host.testPoLocators(d.poCandidates, d.frame);
    const best = tested.counts.findIndex((c) => c === 1);
    expect(best, JSON.stringify({ candidates: d.poCandidates, tested })).toBeGreaterThanOrEqual(0);
    const element: PoElement = {
      name,
      locators: [
        d.poCandidates[best] as PoElement['locators'][number],
        ...d.poCandidates.filter((_, i) => i !== best),
      ],
      valueType,
      waits: { before: 'auto', after: 'auto' },
    };
    await addPoElement(root, path, element);
    return element;
  };
  let wrapNext = false;
  const add = async (d: DraftStep, target: object, over: Record<string, unknown>) => {
    const e = editsFromDraft({ ...d, target: target as DraftStep['target'] });
    if (!e) throw new Error('no edits');
    const r = await host.add({
      step: { ...stepFromEdits(e), ...over },
      pageContext: e.pageContext,
      wrap: wrapNext,
      selectedId: null,
      run: true,
    });
    wrapNext = false;
    expect(r.passed, r.status).toBe(true);
  };
  const po = (path: string, element: string) => ({
    kind: 'poField',
    pageObject: { path, element },
  });
  try {
    await host.launch(root, 'AdminDev', rel);
    const page = host.page() as Page;
    await page.goto(new URL('/lightning/n/Saral_M10', page.url()).toString());
    const vf = page
      .frameLocator('iframe[title="Saral Invoices"], iframe[name^="vfFrameId"]')
      .first();
    await vf.locator('#invRef').waitFor({ timeout: 60_000 });

    // Visualforce in its Lightning frame: three elements recorded as page-object elements.
    const ref = await capture(vf.locator('#invRef'));
    expect(ref.frame?.url).toBe('/apex/SaralM10Page');
    await saveElement(ref, VF, 'reference', 'text');
    await add(ref, po(VF, 'reference'), {
      interaction: 'set',
      value: { type: 'text', expr: `R-${tag}` },
    });
    const kind = await capture(vf.locator('#invKind'));
    await saveElement(kind, VF, 'kind', 'select');
    await add(kind, po(VF, 'kind'), { interaction: 'set', value: { type: 'text', expr: 'Rush' } });
    const help = await capture(vf.locator('#paidHelp'));
    await saveElement(help, VF, 'paidHelp', 'text');
    await add(help, po(VF, 'paidHelp'), {
      interaction: 'assertState',
      attribute: 'tooltip',
      assertion: { op: 'equals', expected: 'Tick when the invoice is paid' },
    });
    const save = await capture(vf.getByRole('button', { name: 'Save invoice' }));
    // A button is recognised by its label: no page object needed.
    expect(save.target).toMatchObject({ kind: 'sfButton', name: 'Save invoice' });
    await add(save, save.target, { interaction: 'click' });
    const result = await capture(vf.locator('#invResult'));
    await saveElement(result, VF, 'result', 'text');
    await add(result, po(VF, 'result'), {
      interaction: 'assert',
      assertion: { op: 'equals', expected: `Saved R-${tag} (Rush, open)` },
    });
    // A table mapped by hand in the page object, paged with its Next button.
    const dto = await savePageObject(root, VF, {
      ...(await loadFile(root, VF, 'pageObject')),
      tables: [
        {
          name: 'lines',
          locators: [{ kind: 'id', value: 'invLines' }],
          row: 'tbody tr',
          header: 'thead th',
          cell: 'td, th',
          columns: [],
          next: '#invNext',
        },
      ],
    });
    expect(dto.error).toBeNull();
    await add(result, po(VF, 'lines'), {
      interaction: 'read',
      row: {
        where: [{ column: 'Number', op: 'equals', value: 'INV-17' }],
        paginate: true,
        cell: 'Amount',
      },
      options: { saveTo: 'lineAmount' },
    });

    // Custom LWC: its input lives in the component's shadow tree.
    await page.goto(new URL('/lightning/n/Saral_M10_LWC', page.url()).toString());
    const note = page.locator('c-saral-row-table input.note');
    await note.waitFor({ timeout: 60_000 });
    // A new UI Page Context for the component's tab (the replay navigates there first).
    wrapNext = true;
    const nd = await capture(note);
    expect(nd.poCandidates.some((c) => c.kind === 'shadowPath')).toBe(true);
    await saveElement(nd, LWC, 'note', 'text');
    await add(nd, po(LWC, 'note'), {
      interaction: 'set',
      value: { type: 'text', expr: `Task ${tag}` },
    });
    const btn = await capture(page.locator('c-saral-row-table button.add'));
    await add(btn, btn.target, { interaction: 'click' });
    await savePageObject(root, LWC, {
      ...(await loadFile(root, LWC, 'pageObject')),
      tables: [
        {
          name: 'tasks',
          locators: [{ kind: 'shadowPath', value: ['c-saral-row-table', 'table.tasks'] }],
          row: 'tbody tr',
          header: 'thead th',
          cell: 'td, th',
          columns: [],
        },
      ],
    });
    await add(btn, po(LWC, 'tasks'), {
      interaction: 'assert',
      row: {
        where: [{ column: 'Task', op: 'equals', value: `Task ${tag}` }],
        paginate: false,
        cell: 'State',
      },
      assertion: { op: 'equals', expected: 'Open' },
    });
  } finally {
    await host.close();
    await docs.save(root, rel);
  }

  // Navigation to the tabs is not recorded from raw URLs: seed it before the component's steps.
  const saved = await loadFile(root, rel, 'test');
  const contexts = saved.steps.filter((s) => s.type === 'ui.pageContext');
  expect(contexts).toHaveLength(2);
  const at = saved.steps.indexOf(contexts[1] as (typeof saved.steps)[number]);
  saved.steps.splice(at, 0, {
    id: 's_navlwc',
    type: 'ui.navigate',
    connection: 'AdminDev',
    to: { kind: 'url', url: '/lightning/n/Saral_M10_LWC' },
    waits: { before: 'none', after: 'none', timeoutMs: 30000, pollMs: 100, waitForRefresh: false },
    options: {
      screenshot: 'onFailure',
      continueOnFail: false,
      retries: 'inherit',
      disabled: false,
      scrollIntoView: true,
      highlight: false,
    },
  });
  await saveFile(root, rel, 'test', saved);
  const yaml = await readFile(join(root, rel), 'utf8');
  await test.info().attach('PageObjects.test.yaml', { body: yaml, contentType: 'text/yaml' });
  await test.info().attach('SaralInvoices.po.yaml', {
    body: await readFile(join(root, VF), 'utf8'),
    contentType: 'text/yaml',
  });
  // Steps hold page-object references only; selectors live in the page objects.
  expect(yaml).not.toMatch(/#inv|xpath|css:|shadowPath/);
  const r = await runTest(join(root, rel), 'dev', {
    secrets,
    connections: { AdminDev: admin },
    headless,
    outDir: await mkdtemp(join(tmpdir(), 'saral-m10-po-run-')),
  });
  expect(failuresOf(r)).toEqual([]);
  expect(r.status).toBe('passed');
});

test('Row Scope on a Lead list view and a related list, table asserts, Lead approval', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(480_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const tag = Date.now().toString(36);
  const leads = await api.sobject('Lead').create([
    { LastName: `M10 Row ${tag} A`, Company: `Rows A ${tag}`, Status: 'Open - Not Contacted' },
    { LastName: `M10 Row ${tag} B`, Company: `Rows B ${tag}`, Status: 'Open - Not Contacted' },
    { LastName: `M10 Approval ${tag}`, Company: `Saral Approval ${tag}` },
  ]);
  const ids = leads.map((l) => (l.success ? l.id : ''));
  const acc = await api.sobject('Account').create({ Name: `M10 Related ${tag}` });
  if (!acc.success) throw new Error('no account');
  const cons = await api.sobject('Contact').create([
    { LastName: `Ann ${tag}`, Title: 'CEO', Email: `ann.${tag}@example.com`, AccountId: acc.id },
    { LastName: `Bob ${tag}`, Title: 'CTO', Email: `bob.${tag}@example.com`, AccountId: acc.id },
  ]);
  const root = await project('saral-m10-rows-', admin);
  const list = { kind: 'sfListView', object: 'Lead' };
  const contacts = { kind: 'sfRelatedList', object: 'Account', relationship: 'Contacts' };
  const act = (id: string, target: object, rest: object) => ({
    id,
    type: 'ui.action',
    target,
    ...rest,
  });
  const pc = (id: string, page: object, steps: object[]) => ({
    id,
    type: 'ui.pageContext',
    connection: 'AdminDev',
    page,
    steps,
  });
  const rel = 'tests/m10/Rows.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_m10rows',
    name: 'Rows',
    steps: [
      { id: 's_r01', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_r02',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'list', object: 'Lead', filter: 'AllOpenLeads' },
      },
      pc('s_r03', { kind: 'sfList', object: 'Lead' }, [
        act('s_r04', list, {
          interaction: 'assert',
          row: { where: [{ column: 'Name', value: `M10 Row ${tag} B` }], cell: 'Company' },
          assertion: { op: 'equals', expected: `Rows B ${tag}` },
        }),
        act('s_r05', list, {
          interaction: 'assertTable',
          attribute: 'columnVisible',
          column: 'Lead Status',
        }),
        act('s_r06', list, {
          interaction: 'rowAction',
          menuItem: 'Delete',
          row: { where: [{ column: 'Name', value: `M10 Row ${tag} A` }] },
        }),
        act('s_r07', { kind: 'sfButton', name: 'Delete' }, { interaction: 'click' }),
        {
          id: 's_r07b',
          type: 'ui.pageMessage',
          source: 'toast',
          op: 'contains',
          expected: 'was deleted',
        },
      ]),
      {
        id: 's_r08',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'record', object: 'Account', recordId: acc.id },
      },
      pc('s_r09', { kind: 'sfRecord', object: 'Account', mode: 'view' }, [
        act('s_r10', contacts, {
          interaction: 'read',
          row: { where: [{ column: 'Title', value: 'CTO' }], cell: 'Name' },
        }),
        act('s_r11', contacts, {
          interaction: 'assert',
          row: { where: [{ column: 'Name', value: `Ann ${tag}` }], cell: 'Email' },
          assertion: { op: 'equals', expected: `ann.${tag}@example.com` },
        }),
        act('s_r12', contacts, {
          interaction: 'assertTable',
          attribute: 'rowCount',
          assertion: { op: 'equals', expected: '2' },
        }),
      ]),
      {
        id: 's_r13',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'url', url: `/lightning/r/Account/${acc.id}/related/Contacts/view` },
      },
      pc('s_r14', { kind: 'sfApp' }, [
        act('s_r15', contacts, {
          interaction: 'assert',
          row: {
            where: [{ column: 'Contact Name', op: 'contains', value: `Bob ${tag}` }],
            cell: 'Title',
          },
          assertion: { op: 'equals', expected: 'CTO' },
        }),
        act('s_r16', contacts, { interaction: 'click', row: { index: '1', cell: 'Contact Name' } }),
      ]),
      pc('s_r17', { kind: 'sfRecord', object: 'Contact', mode: 'view' }, []),
      {
        id: 's_r18',
        type: 'sf.approval',
        connection: 'AdminDev',
        action: 'submit',
        recordId: ids[2],
        comment: 'M10 e2e',
      },
      {
        id: 's_r19',
        type: 'sf.approval',
        connection: 'AdminDev',
        action: 'approve',
        recordId: ids[2],
      },
    ],
  });
  try {
    const r = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless,
      outDir: await mkdtemp(join(tmpdir(), 'saral-m10-rows-run-')),
    });
    expect(failuresOf(r)).toEqual([]);
    const all = flattenResults(r.steps);
    expect(all.find((s) => s.id === 's_r10')?.output).toBe(`Bob ${tag}`);
    expect(all.find((s) => s.id === 's_r18')?.output).toBe('Pending');
    expect(all.find((s) => s.id === 's_r19')?.output).toBe('Approved');
    const gone = await api.query(`SELECT Id FROM Lead WHERE Id = '${ids[0]}'`);
    expect(gone.totalSize).toBe(0);
  } finally {
    for (const c of cons)
      if (c.success)
        await api
          .sobject('Contact')
          .destroy(c.id)
          .catch(() => undefined);
    await api
      .sobject('Account')
      .destroy(acc.id)
      .catch(() => undefined);
    for (const id of ids)
      if (id)
        await api
          .sobject('Lead')
          .destroy(id)
          .catch(() => undefined);
  }
});

test('Console Tab: open a workspace tab and a sub-tab, switch, close', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(420_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const tag = Date.now().toString(36);
  const acc = await api.sobject('Account').create({ Name: `M10 Console ${tag}` });
  const acc2 = await api.sobject('Account').create({ Name: `M10 Other ${tag}` });
  if (!acc.success || !acc2.success) throw new Error('no accounts');
  const con = await api.sobject('Contact').create({ LastName: `Tab ${tag}`, AccountId: acc.id });
  if (!con.success) throw new Error('no contact');
  const root = await project('saral-m10-console-', admin);
  const tab = (id: string, rest: object) => ({
    id,
    type: 'ui.consoleTab',
    connection: 'AdminDev',
    ...rest,
  });
  const rel = 'tests/m10/ConsoleTabs.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_m10con',
    name: 'Console tabs',
    steps: [
      { id: 's_t01', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_t02',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'app', app: 'standard__LightningSalesConsole' },
      },
      { id: 's_t03', type: 'ui.closeTabs', connection: 'AdminDev' },
      tab('s_t04', { action: 'open', record: acc.id, tab: `M10 Console ${tag}` }),
      tab('s_t05', { action: 'open', record: con.id, subtab: true, tab: `Tab ${tag}` }),
      tab('s_t06', { action: 'open', record: acc2.id, tab: `M10 Other ${tag}` }),
      tab('s_t07', { action: 'switch', tab: `M10 Console ${tag}` }),
      {
        id: 's_t08',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Contact', mode: 'view', consoleTab: 'subtab' },
        steps: [],
      },
      tab('s_t09', { action: 'switch', tab: `M10 Console ${tag}`, subtab: true }),
      tab('s_t10', { action: 'close', tab: `M10 Other ${tag}` }),
      { id: 's_t11', type: 'ui.closeTabs', connection: 'AdminDev' },
    ],
  });
  try {
    const r = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless,
      outDir: await mkdtemp(join(tmpdir(), 'saral-m10-console-run-')),
    });
    expect(failuresOf(r)).toEqual([]);
    const all = flattenResults(r.steps);
    expect(String(all.find((s) => s.id === 's_t05')?.output)).toContain(`Tab ${tag}`);
    expect(String(all.find((s) => s.id === 's_t07')?.output)).toContain(`M10 Console ${tag}`);
    expect(String(all.find((s) => s.id === 's_t10')?.output)).not.toContain(`M10 Other ${tag}`);
  } finally {
    await api
      .sobject('Contact')
      .destroy(con.id)
      .catch(() => undefined);
    for (const a of [acc, acc2])
      await api
        .sobject('Account')
        .destroy(a.id)
        .catch(() => undefined);
  }
});
