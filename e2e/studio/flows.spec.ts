import { cp, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect } from '@saral/metadata';
import { recordViaMenu } from '@saral/recorder';
import { saveFile } from '@saral/model/node';
import { connectionFromEnv } from '../env';
import { launchStudio, projectMenu, recordPanel, type Studio } from './studio';

/**
 * Recon flows covered by M0–M7.5, driven through the real Studio window (Electron) against the
 * Dev org. The Saral Recorder's browser is reached over the Debug port and used like a user:
 * right-click a field, choose Open in Recorder, then type in the Studio side panel.
 *
 * F01 first test from scratch · F02 record steps · F07 Re-run Step · test tree editing ·
 * Metadata Explorer, Find Usages, Validate Project.
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const tag = Date.now().toString(36);
const lastName = `Studio ${tag}`;

test.describe.configure({ mode: 'serial' });
test.skip(typeof conn === 'string' || !alias, 'Studio flows need SARAL_SF_CLI_ALIAS');
test.skip(
  process.env['SARAL_BROWSER'] === 'firefox',
  'The Debug port is Chromium-only; Studio flows run on chromium',
);

let s: Studio;
let w: Page;
let sf: Browser;
let p: Page;
let projectDir = '';
const testFile = () => join(projectDir, 'Studio Flows', 'tests', 'lead', 'CreateLead.test.yaml');
const recorder = () => w.getByRole('complementary', { name: 'Saral Recorder' });
const steps = () => w.getByRole('tree', { name: 'Steps' });
/** Clicks a step row by its text and waits until it is the selection. */
async function row(text: RegExp): Promise<void> {
  const selected = steps().locator('[aria-selected=true]').getByText(text).first();
  await steps().getByText(text).first().click();
  await expect(selected).toBeVisible();
  // B04: clicking the selected step again keeps it selected.
  await steps().getByText(text).first().click();
  await expect(selected).toBeVisible();
}
const scope = async () => (await activeScope(p)).locator;

test.beforeAll(async () => {
  s = await launchStudio();
  w = s.win;
  projectDir = await mkdtemp(join(tmpdir(), 'saral-studio-proj-'));
});

test.afterAll(async () => {
  // No console errors in the Studio window over the whole session.
  const errs = s?.errors ?? [];
  await sf?.close().catch(() => undefined);
  await s?.close();
  if (typeof conn !== 'string') {
    const { conn: api } = await connect({ ...conn, name: 'Cleanup' }, new MemorySecretStore());
    const r = await api.query<{ Id: string }>(`SELECT Id FROM Lead WHERE LastName = '${lastName}'`);
    for (const l of r.records)
      await api
        .sobject('Lead')
        .destroy(l.Id)
        .catch(() => undefined);
  }
  expect(errs, 'Studio console errors').toEqual([]);
});

test('F01-H1 create a project from the Welcome screen', async () => {
  await w.getByRole('textbox', { name: 'Project name' }).fill('Studio Flows');
  await s.pickNext(projectDir);
  await w.getByRole('button', { name: 'Create…' }).click();
  await expect(w.getByRole('tree', { name: 'Project explorer' })).toBeVisible();
  await expect(w.getByRole('button', { name: 'saral.project.yaml' })).toBeVisible();
});

test('F01-H2 add a connection and test it', async () => {
  await w.getByRole('banner').getByRole('button', { name: 'Connections' }).click();
  const region = w.getByRole('region', { name: 'Connections' });
  await region.getByRole('button', { name: 'Add connection' }).click();
  await region.getByRole('textbox', { name: 'Name', exact: true }).fill('AdminDev');
  await region
    .getByRole('combobox', { name: 'Type' })
    .selectOption({ label: 'Salesforce CLI alias' });
  await region.getByRole('textbox', { name: /CLI alias/ }).fill(alias ?? '');
  await region.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(w.getByRole('button', { name: 'AdminDev.yaml' })).toBeVisible();
  await region.getByRole('button', { name: 'Test connection' }).click();
  await expect(region.getByText('Org ID')).toBeVisible({ timeout: 60_000 });
});

test('F01-E1 a bad CLI alias fails with a message, not a crash', async () => {
  const region = w.getByRole('region', { name: 'Connections' });
  await region.getByRole('button', { name: 'Add connection' }).click();
  await region.getByRole('textbox', { name: 'Name', exact: true }).fill('BadAlias');
  await region.getByRole('textbox', { name: /CLI alias/ }).fill('no-such-alias-xyz');
  await region.getByRole('button', { name: 'Save', exact: true }).click();
  const row = region.getByRole('listitem').filter({ hasText: 'BadAlias' });
  await row.getByRole('button', { name: 'Test connection' }).click();
  await expect(region.getByRole('alert').or(region.locator('.error')).first()).toBeVisible({
    timeout: 60_000,
  });
  w.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0, { timeout: 10_000 });
});

test('M3 Metadata Explorer: Sync Metadata, then Lead fields and picklist values', async () => {
  test.setTimeout(300_000);
  await w.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }).click();
  await w.getByRole('button', { name: 'Sync Metadata…' }).click();
  const dlg = w.getByRole('dialog', { name: 'Sync Metadata' });
  await dlg.getByRole('button', { name: 'Sync' }).click();
  await expect(dlg.getByRole('status')).toContainText('Done', { timeout: 120_000 });
  await dlg.getByRole('button', { name: 'Close' }).click();
  // B03: searching "Lead Status" loads Lead and finds the field without opening Lead first.
  const search = w.getByRole('searchbox', { name: 'Search metadata' });
  await search.fill('Lead Status');
  const hit = w
    .getByRole('list', { name: 'Field matches' })
    .getByRole('button', { name: /^Lead\.Status/ });
  await expect(hit).toBeVisible({ timeout: 120_000 });
  // A field of an object not opened yet: the hint says how to find it.
  await search.fill('Probability');
  await expect(w.getByRole('note', { name: 'Search hint' })).toBeVisible({ timeout: 30_000 });
  await search.fill('Lead Status');
  await expect(hit).toBeVisible({ timeout: 30_000 });
  await hit.click();
  await expect(w.getByText('Open - Not Contacted').first()).toBeVisible({ timeout: 30_000 });
  // B02: labels come out plain, not HTML-escaped.
  await search.fill('Company ID');
  await expect(w.getByText('D&B Company ID').first()).toBeVisible({ timeout: 30_000 });
  await expect(w.getByText('D&amp;B Company ID')).toHaveCount(0);
});

test('F01-H3 New Test with Launch Saral Recorder opens the recorder on the org', async () => {
  test.setTimeout(180_000);
  await w.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
  const f = w.getByRole('form', { name: 'New test' });
  await f.getByRole('textbox', { name: 'Name' }).fill('Create Lead');
  await f.getByRole('textbox', { name: 'Folder under tests/' }).fill('lead');
  await expect(f.getByRole('checkbox', { name: 'Launch Saral Recorder' })).toBeChecked();
  // These flows use the Recorder panel inside Studio (the Docked Recorder: m13a-recorder).
  await f.getByRole('checkbox', { name: /Docked Recorder/ }).uncheck();
  await f.getByRole('button', { name: 'Create' }).click();
  await expect(w.getByRole('heading', { name: 'Create Lead' })).toBeVisible();
  await expect(recorder()).toBeVisible({ timeout: 120_000 });
  // B01: the panel says Saral Recorder, never the internal code name.
  await expect(recorder().getByText(/Saral Recorder is running on/)).toBeVisible({
    timeout: 120_000,
  });
  await expect(recorder()).not.toContainText('Builder');
  sf = await chromium.connectOverCDP(`http://127.0.0.1:${s.debugPort}`);
  await expect
    .poll(() => sf.contexts()[0]?.pages().length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  const first = sf.contexts()[0]?.pages()[0];
  if (!first) throw new Error('no Saral Recorder page');
  p = first;
});

/** Right-click → Open in Recorder, wait for the draft in the step card. */
async function capture(target: Locator): Promise<Locator> {
  await target.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500); // let the modal stop scrolling before aiming
  await recordViaMenu(target);
  const form = recorder().getByRole('form', { name: 'New step' });
  await expect(form).toBeVisible({ timeout: 30_000 });
  return form;
}

test('F02-H1 record the New Lead form: accept the navigation, set fields, save', async () => {
  test.setTimeout(300_000);
  await p.goto(new URL('/lightning/o/Lead/new', p.url()).toString(), {
    waitUntil: 'domcontentloaded',
  });
  await (await scope()).getByLabel('Last Name').waitFor({ timeout: 60_000 });
  const proposal = recorder().getByRole('group', { name: /^Proposal Navigate/ });
  await expect(proposal).toBeVisible({ timeout: 30_000 });
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(steps().getByRole('treeitem', { name: /Navigate/ })).toHaveCount(1, {
    timeout: 30_000,
  });

  let form = await capture((await scope()).getByLabel('Last Name'));
  await expect(form.getByRole('combobox', { name: 'Field name', includeHidden: true })).toHaveValue(
    'LastName',
  );
  // M11.6: the five Saral Recorder sections, by their stable test ids.
  for (const [id, title] of [
    ['location', 'Location'],
    ['element', 'Element'],
    ['action', 'Action'],
    ['timing', 'Timing'],
    ['behaviour', 'Behaviour'],
  ] as const)
    await expect(form.getByTestId(`recorder-section-${id}`).locator(':scope > summary')).toHaveText(
      title,
    );
  // M12a-2: Location is under Advanced, in plain words.
  await form.locator('details.advanced > summary').click();
  await form.getByRole('checkbox', { name: 'Start a new page section' }).check();
  await form.getByLabel('Value', { exact: true }).fill(lastName);
  await form.getByLabel('Value', { exact: true }).press('Enter'); // Enter = Save & Run
  await expect(recorder().getByRole('status')).toContainText(/^Done/, {
    timeout: 60_000,
  });
  await expect((await scope()).getByLabel('Last Name')).toHaveValue(lastName);

  form = await capture((await scope()).getByLabel('Company'));
  await expect(form.getByRole('combobox', { name: 'Field name', includeHidden: true })).toHaveValue(
    'Company',
  );
  await form.getByLabel('Value', { exact: true }).fill('Studio Co');
  await form.getByRole('button', { name: 'Save & Run' }).click();
  await expect((await scope()).getByLabel('Company')).toHaveValue('Studio Co', { timeout: 60_000 });

  form = await capture((await scope()).getByRole('button', { name: 'Save', exact: true }));
  await expect(form.getByRole('radio', { name: 'Click', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await form.getByRole('button', { name: 'Save & Run' }).click();
  // Over CDP the page's cached URL can miss Lightning's history updates: ask the page.
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);

  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect.poll(() => readFile(testFile(), 'utf8'), { timeout: 15_000 }).toContain('SaveEdit');
  const yaml = await readFile(testFile(), 'utf8');
  expect(yaml).toContain('ui.navigate');
  expect(yaml).toContain('field: LastName');
  expect(yaml).toContain('field: Company');
  expect(yaml).toContain('SaveEdit');
  expect(yaml).not.toMatch(/xpath|css=|\/\/div/i);
});

test('F07-H1 Re-run Step: edit a recorded step and Save & Run it', async () => {
  test.setTimeout(240_000);
  await p.goto(new URL('/lightning/o/Lead/new', p.url()).toString(), {
    waitUntil: 'domcontentloaded',
  });
  await (await scope()).getByLabel('Company').waitFor({ timeout: 60_000 });
  const ignore = recorder()
    .getByRole('group', { name: /^Proposal/ })
    .getByRole('button', { name: 'Ignore' });
  if (
    await ignore
      .first()
      .isVisible()
      .catch(() => false)
  )
    await ignore.first().click();
  const expand = w.getByRole('button', { name: 'Expand all' });
  if (await expand.isEnabled()) await expand.click();
  await row(/^Set Company/);
  await w.getByRole('button', { name: 'Re-run Step' }).click();
  const form = recorder().getByRole('form', { name: 'Re-run Step' });
  await expect(form).toBeVisible();
  await form.getByLabel('Value', { exact: true }).fill('Studio Co Edited');
  await form.getByRole('button', { name: 'Save & Run' }).click();
  await expect((await scope()).getByLabel('Company')).toHaveValue('Studio Co Edited', {
    timeout: 60_000,
  });
  await expect(steps().getByRole('treeitem', { name: /Company/ })).toHaveCount(1);
  // M12a-2: after saving, the step card closes.
  await expect(form).toHaveCount(0);
});

test('M7 tree editing: clone, disable, group, undo, redo, save', async () => {
  const items = steps().getByRole('treeitem');
  const before = await items.count();
  await row(/^Set Company/);
  await w.getByRole('button', { name: 'Clone' }).click();
  await expect(items).toHaveCount(before + 1);
  await w.getByRole('button', { name: 'Undo' }).click();
  await expect(items).toHaveCount(before);
  await w.getByRole('button', { name: 'Redo' }).click();
  await expect(items).toHaveCount(before + 1);
  await w.getByRole('button', { name: 'Undo' }).click();
  await row(/^Set Company/);
  await w.getByRole('button', { name: 'Disable' }).click();
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect
    .poll(() => readFile(testFile(), 'utf8'), { timeout: 15_000 })
    .toMatch(/disabled: true/);
  await w.getByRole('button', { name: 'Undo' }).click();
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect
    .poll(() => readFile(testFile(), 'utf8'), { timeout: 15_000 })
    .not.toMatch(/disabled: true/);
});

test('F16 Find Usages for a field and a connection', async () => {
  await w.getByRole('banner').getByRole('button', { name: 'Connections' }).click();
  const region = w.getByRole('region', { name: 'Connections' });
  await region.getByRole('button', { name: 'Find Usages' }).first().click();
  await expect(w.getByText('CreateLead.test.yaml').last()).toBeVisible({ timeout: 30_000 });
});

test('F15 Validate Project finds no problems in the recorded project', async () => {
  await projectMenu(w, 'Validate Project');
  const v = w.getByRole('region', { name: 'Validate Project' }).or(w.getByRole('dialog'));
  await expect(v.first()).toBeVisible();
  await expect(v.first()).toContainText(/no problems|0 problems|valid/i, { timeout: 60_000 });
});

test('F-data build a data-driven test: data file, Test settings, Call Test by drag, If', async () => {
  test.setTimeout(180_000);
  // The panel hides once the recorder's browser has closed (slower on Chrome and Edge).
  const close = w.getByRole('button', { name: 'Close Saral Recorder' });
  if (await close.isVisible()) await close.click();
  await expect(recorder()).toHaveCount(0, { timeout: 60_000 });
  const proj = join(projectDir, 'Studio Flows');
  await mkdir(join(proj, 'data'), { recursive: true });
  await cp('fixtures/data/leads.xlsx', join(proj, 'data', 'leads.xlsx'));
  await saveFile(proj, 'tests/reusable/MakeLead.test.yaml', 'test', {
    id: 't_mklead',
    name: 'Make Lead',
    reusable: true,
    inputs: { Lead: { required: true } },
    outputs: ['LeadId'],
    steps: [],
  });
  await projectMenu(w, 'Reload');

  // The data file opens as a table.
  await w.getByRole('button', { name: 'leads.xlsx' }).click();
  const table = w.getByRole('table', { name: 'Data preview' });
  await expect(table.locator('tbody tr')).toHaveCount(5);
  await expect(table.getByRole('columnheader', { name: 'Company' })).toBeVisible();

  // New test, bound to the data file in Test settings.
  await w.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
  const dialog = w.getByRole('form', { name: 'New test' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Leads From Data');
  await dialog.getByRole('textbox', { name: 'Folder under tests/' }).fill('m8');
  await dialog.getByRole('combobox', { name: 'Connection' }).selectOption('');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(w.getByRole('heading', { name: 'Leads From Data' })).toBeVisible();
  await w.getByRole('button', { name: 'Test settings' }).click();
  const settings = w.getByRole('region', { name: 'Test settings' });
  // The include switch turns into the Data source fields.
  await settings.getByRole('checkbox', { name: 'Data source (optional)' }).click();
  await settings.getByRole('textbox', { name: 'Data file' }).fill('data/leads.xlsx');
  await settings.getByRole('textbox', { name: 'Sheet' }).fill('Leads');
  await settings.getByRole('textbox', { name: 'Range' }).fill('A1:C6');
  await settings.getByRole('button', { name: 'Close' }).click();

  // Call by drag: the Reusable test from the explorer onto the (empty) step tree.
  await w.getByRole('button', { name: 'MakeLead.test.yaml' }).dragTo(steps());
  await expect(steps().getByText('Call tests/reusable/MakeLead.test.yaml')).toBeVisible();
  // If from the Step Library, after the call.
  await row(/^Call tests/);
  await w.getByRole('button', { name: 'Add step after' }).click();
  const palette = w.getByRole('dialog', { name: 'Step palette' });
  await palette.getByRole('searchbox', { name: 'Search steps' }).fill('If');
  await palette.getByRole('option', { name: /^If if$/ }).click();
  await expect(steps().getByText(/^If \{myVariable\}/)).toBeVisible();
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  const file = join(proj, 'tests', 'm8', 'LeadsFromData.test.yaml');
  await expect
    .poll(() => readFile(file, 'utf8').catch(() => ''), { timeout: 15_000 })
    .toMatch(/type: if/)
    .catch(async (e: unknown) => {
      await p.screenshot({ path: test.info().outputPath('list-view.png') });
      console.log(
        'M10-ROW url',
        p.url(),
        'rows',
        await p.locator('table tbody tr').allInnerTexts(),
      );
      throw e;
    });
  const yaml = await readFile(file, 'utf8');
  expect(yaml).toMatch(/data:\s+file: data\/leads\.xlsx\s+sheet: Leads\s+range: A1:C6/);
  expect(yaml).toMatch(/type: callTest\s+test: tests\/reusable\/MakeLead\.test\.yaml/);
  expect(yaml).toMatch(/inputs:\s+Lead: ""/);

  // Find Usages of the data file lists the new test.
  await w.getByRole('button', { name: 'leads.xlsx' }).click({ button: 'right' });
  await w.getByRole('menuitem', { name: 'Find Usages' }).click();
  await expect(
    w.getByRole('region', { name: 'Usages of data/leads.xlsx' }).getByText(/LeadsFromData/),
  ).toBeVisible();
});

const runView = () => w.getByRole('region', { name: 'Run view' });
const runStatus = () => runView().getByRole('status', { name: 'Run status' });

test('M9 Run: run the recorded Lead test from the Run view; editor tabs and split', async () => {
  test.setTimeout(300_000);
  await w.getByRole('button', { name: 'CreateLead.test.yaml' }).click();
  await w.getByRole('banner').getByRole('button', { name: 'Run', exact: true }).click();
  await expect(runView()).toBeVisible();
  await expect(
    runView().getByRole('tab', { name: /^Run · tests\/lead\/CreateLead/ }),
  ).toBeVisible();
  await expect(runStatus()).toHaveText('passed', { timeout: 240_000 });
  // A passed test's block starts collapsed: open it.
  await runView()
    .getByRole('group', { name: /Test tests\/lead\/CreateLead/ })
    .locator('summary')
    .click();
  const progress = runView().getByRole('tree', { name: /Progress of tests\/lead\/CreateLead/ });
  await expect(progress.getByRole('treeitem', { name: /passed$/ }).first()).toBeVisible();
  await expect(runView().getByLabel('Run summary')).toContainText('1 of 1 passed');
  // Editor tabs: two files open, the second shown beside the first.
  await w.getByRole('button', { name: 'MakeLead.test.yaml' }).click();
  const tabs = w.getByRole('tablist', { name: 'Open files' });
  await expect(tabs.getByRole('tab', { name: /CreateLead/ })).toBeVisible();
  await tabs.getByRole('button', { name: 'Split right' }).click();
  await expect(w.getByRole('region', { name: 'Split editor' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Close split' }).click();
});

test('M9 Debug: data-driven Lead test, breakpoint, variable, continue, per-row HTML report', async () => {
  test.setTimeout(480_000);
  const proj = join(projectDir, 'Studio Flows');
  await saveFile(proj, 'tests/m9/RunLeads.test.yaml', 'test', {
    id: 't_m9runleads',
    name: 'Run Leads',
    data: { file: 'data/leads.xlsx', sheet: 'Leads', range: 'A1:C3' },
    steps: [
      {
        id: 's_m9n',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'new', object: 'Lead' },
        waits: { timeoutMs: 90_000 },
      },
      {
        id: 's_m9pc',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
        steps: [
          { id: 's_m9ff', type: 'ui.fillFields', fields: { Company: 'Company', Status: 'Status' } },
          {
            id: 's_m9ln',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'LastName', section: null },
            interaction: 'set',
            value: { type: 'text', expr: lastName },
          },
          {
            id: 's_m9sv',
            type: 'ui.action',
            target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
            interaction: 'click',
            options: { saveTo: 'LeadId' },
          },
        ],
      },
      { id: 's_m9done', type: 'setValues', values: [{ name: 'SavedLead', expr: '{LeadId}' }] },
    ],
  });
  await projectMenu(w, 'Reload');
  await w.getByRole('button', { name: 'RunLeads.test.yaml' }).click();
  await expect(w.getByRole('heading', { name: 'Run Leads' })).toBeVisible();
  // Breakpoint on the step after the save, then Debug.
  const bp = steps()
    .getByRole('button', { name: /^Breakpoint on Set/ })
    .last();
  await bp.click();
  await expect(bp).toHaveAttribute('aria-pressed', 'true');
  await w.getByRole('banner').getByRole('button', { name: 'Debug', exact: true }).click();
  const paused = runView().getByRole('status', { name: 'Paused' });
  await expect(paused).toContainText('breakpoint', { timeout: 300_000 });
  // The paused step is marked in the editor; the Variables panel shows the saved record id.
  // B05 (watch): the selection once jumped to another file during a debug run; reselect the test.
  const runLeadsTab = w
    .getByRole('tablist', { name: 'Open files' })
    .getByRole('tab', { name: 'RunLeads.test.yaml' });
  if ((await runLeadsTab.getAttribute('aria-selected')) !== 'true') {
    console.log('[B05] selection moved away from RunLeads.test.yaml during the debug run');
    await runLeadsTab.click();
  }
  await expect(steps().locator('.row.paused')).toBeVisible();
  const vars = runView().getByRole('region', { name: 'Variables' });
  await expect(vars.getByRole('row').filter({ hasText: 'LeadId' })).toContainText(/00Q\w{12,15}/);
  await expect(vars.getByRole('row').filter({ hasText: 'DataRowNumber' })).toContainText('1');
  // Remove the breakpoint (the live run picks it up) and continue through row 2.
  await bp.click();
  await runView()
    .getByRole('button', { name: /Continue/ })
    .click();
  await expect(runStatus()).toHaveText('passed', { timeout: 300_000 });
  await runView()
    .getByRole('group', { name: /Test tests\/m9\/RunLeads/ })
    .locator('summary')
    .click();
  const rows = runView().getByRole('table', { name: 'Data rows of tests/m9/RunLeads.test.yaml' });
  await expect(rows.locator('tbody tr')).toHaveCount(2);
  await expect(rows.locator('tbody tr td.passed')).toHaveCount(2);

  // Open HTML report: opened with the OS in real use; here the path is captured and loaded.
  await s.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened?: string };
    shell.openPath = async (p: string) => {
      g.__opened = p;
      return '';
    };
  });
  await runView().getByRole('button', { name: 'Open HTML report' }).click();
  const reportPath = await expect
    .poll(() =>
      s.app.evaluate(() => (globalThis as unknown as { __opened?: string }).__opened ?? ''),
    )
    .toMatch(/report\.html$/)
    .then(() =>
      s.app.evaluate(() => (globalThis as unknown as { __opened?: string }).__opened ?? ''),
    );
  const viewer = await chromium.launch();
  try {
    const page = await viewer.newPage();
    await page.goto(`file:///${reportPath.replace(/\\/g, '/')}`);
    await expect(page.getByRole('region', { name: 'Summary' })).toContainText('passed');
    await expect(page.getByRole('table', { name: 'Run information' })).toContainText('Browser');
    const table = page.getByRole('table', { name: 'Data rows of Run Leads' });
    await expect(table.locator('tbody tr')).toHaveCount(2);
    await expect(table.locator('tbody tr td.passed')).toHaveCount(2);
    await expect(table.locator('tbody tr').first()).toContainText('M8 Data One');
    await expect(table.locator('tbody tr').first()).toContainText(/00Q/);
  } finally {
    await viewer.close();
  }
  expect(await readFile(reportPath.replace(/report\.html$/, 'junit.xml'), 'utf8')).toContain(
    'Run Leads [row 2]',
  );
});

test('M9 Reports: run history, compare two runs, consolidate', async () => {
  await runView().getByRole('tab', { name: 'Run history' }).click();
  const history = runView().getByRole('region', { name: 'Run history' });
  const runs = history.getByRole('table', { name: 'Runs' });
  await expect(runs.locator('tbody tr')).toHaveCount(2, { timeout: 30_000 });
  const picks = runs.getByRole('checkbox');
  await picks.nth(0).check();
  await picks.nth(1).check();
  await history.getByRole('button', { name: 'Compare runs' }).click();
  const cmp = history.getByRole('table', { name: 'Run comparison' });
  await expect(cmp.locator('tbody tr')).toHaveCount(2);
  await expect(cmp).toContainText('added');
  await history.getByRole('button', { name: 'Consolidate reports' }).click();
  await expect(history.getByText(/Consolidated report:/)).toBeVisible();
  await expect(runs.locator('tbody tr')).toHaveCount(3);
  await expect(runs).toContainText('(consolidated)');
});

test('F01-H4 close and reopen the project from Recent projects', async () => {
  await w
    .getByRole('button', { name: 'Close Saral Recorder' })
    .click()
    .catch(() => undefined);
  await projectMenu(w, 'Close project');
  const recent = w.getByRole('list', { name: 'Recent projects' });
  await expect(recent).toBeVisible();
  await recent
    .getByRole('button', { name: /Studio Flows/ })
    .first()
    .click();
  await expect(w.getByRole('button', { name: 'CreateLead.test.yaml' })).toBeVisible();
});

// ---- M10: page objects, Row Scope, Console Tab --------------------------------------------------

const m10Tag = Date.now().toString(36);
const poFile = () => join(projectDir, 'Studio Flows', 'pageobjects', 'SaralM10Page.po.yaml');

test('M10-PO1 record a Visualforce element, then Save to page object: Test locator, Save, Save & Run', async () => {
  test.setTimeout(300_000);
  // A fresh test with its own Saral Recorder.
  await w.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
  const f = w.getByRole('form', { name: 'New test' });
  await f.getByRole('textbox', { name: 'Name' }).fill('Page Objects');
  await f.getByRole('textbox', { name: 'Folder under tests/' }).fill('m10');
  await f.getByRole('checkbox', { name: 'Launch Saral Recorder' }).check();
  await f.getByRole('checkbox', { name: /Docked Recorder/ }).uncheck();
  await f.getByRole('button', { name: 'Create' }).click();
  await expect(w.getByRole('heading', { name: 'Page Objects' })).toBeVisible();
  // After a project reopen the dialog may not start it: use the header button then.
  if (
    !(await recorder()
      .isVisible()
      .catch(() => false))
  )
    await (await recordPanel(w)).getByRole('button', { name: 'Launch Saral Recorder' }).click();
  await expect(recorder().getByText(/Saral Recorder is running on/)).toBeVisible({
    timeout: 120_000,
  });
  await sf?.close().catch(() => undefined);
  sf = await chromium.connectOverCDP(`http://127.0.0.1:${s.debugPort}`);
  await expect
    .poll(() => sf.contexts()[0]?.pages().length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  // The recorder's tab on the org (not a blank or stale page).
  await expect
    .poll(
      () =>
        sf
          .contexts()
          .flatMap((c) => c.pages())
          .some((x) => /^https:/.test(x.url())),
      { timeout: 60_000 },
    )
    .toBe(true);
  p = sf
    .contexts()
    .flatMap((c) => c.pages())
    .find((x) => /^https:/.test(x.url())) as Page;

  await p.goto(new URL('/lightning/n/Saral_M10', p.url()).toString(), {
    waitUntil: 'domcontentloaded',
  });
  const vf = p.frameLocator('iframe[name^="vfFrameId"], iframe[title="Saral Invoices"]').first();
  // The Visualforce frame sometimes stalls on first load in the org: reload once.
  await vf
    .locator('#invRef')
    .waitFor({ timeout: 45_000 })
    .catch(async () => {
      await p.reload({ waitUntil: 'domcontentloaded' });
      await vf.locator('#invRef').waitFor({ timeout: 60_000 });
    });
  await recordViaMenu(vf.locator('#invRef'));
  const form = recorder().getByRole('form', { name: 'New step' });
  // M12a-5: the element gets a Smart locator and can run at once; the page-object form opens
  // on demand with Save to page object.
  await expect(form.getByRole('button', { name: 'Save & Run' })).toBeEnabled({ timeout: 30_000 });
  await form.locator('details.save-po > summary').click();
  const po = form.getByRole('group', { name: 'New page-object element' });
  await expect(po).toBeVisible({ timeout: 30_000 });
  await expect(po.getByLabel('Page object path')).toHaveValue('pageobjects/SaralM10Page.po.yaml');
  // Ranked candidates with their live match count (under Advanced since M12a-3).
  await po.locator('details.advanced > summary').click();
  await expect(po.getByLabel('Locator 1 value')).toHaveValue('invRef');
  // The frame may still be settling: Test locator again until the id matches one element.
  await expect(async () => {
    await po.getByRole('button', { name: 'Test locator' }).click();
    await expect(po.getByLabel('Locator 1 matches'))
      .toHaveText('1', { timeout: 5_000 })
      .catch(async (e: unknown) => {
        console.log(
          'test locator:',
          await po
            .getByRole('status')
            .textContent()
            .catch(() => '-'),
        );
        throw e;
      });
  }).toPass({ timeout: 60_000 });
  await po.getByLabel('Element name').fill('reference');
  await po.getByRole('button', { name: 'Save to page object' }).click();
  // M12a-2: the step card names the element and its page object.
  await expect(form.getByRole('heading', { name: 'reference', exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    form.getByText(/Page object element · pageobjects\/SaralM10Page\.po\.yaml/),
  ).toBeVisible();
  await form.getByLabel('Value', { exact: true }).fill(`PO ${m10Tag}`);
  await form.getByRole('button', { name: 'Save & Run' }).click();
  await expect(recorder().getByRole('status').last()).toContainText(/^Done/, { timeout: 60_000 });
  await expect(vf.locator('#invRef')).toHaveValue(`PO ${m10Tag}`);
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  const po1 = await readFile(poFile(), 'utf8');
  expect(po1).toContain('name: reference');
  expect(po1).toContain('kind: id');
});

test('M10-ROW record a Lead list view cell as a Row Scope step', async () => {
  test.setTimeout(240_000);
  await p.goto(new URL('/lightning/o/Lead/list?filterName=AllOpenLeads', p.url()).toString(), {
    waitUntil: 'domcontentloaded',
  });
  // The Lead recorded in F02 is in the list; its Company cell.
  const cell = p
    .locator('table tbody tr')
    .filter({ hasText: lastName })
    .locator('td[data-label="Company"]');
  // K04: the list renders only the rows in view (sorted by Name); other Leads in the org can push
  // ours below the fold. Search the list for it, and reload if Lightning served a cached list.
  await expect(async () => {
    if (await cell.first().isVisible()) return;
    const search = p.getByPlaceholder(/^Search this list/);
    await search.fill(lastName);
    await search.press('Enter');
    const found = await cell
      .first()
      .waitFor({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    if (!found) {
      await p.reload({ waitUntil: 'domcontentloaded' });
      throw new Error(`"${lastName}" not in the Lead list yet`);
    }
  }).toPass({ timeout: 120_000 });
  await recordViaMenu(cell.first());
  const form = recorder().getByRole('form', { name: 'New step' });
  const rows = form.getByRole('group', { name: 'Row Scope' });
  await expect(rows).toBeVisible({ timeout: 30_000 });
  await expect(rows.getByLabel('Condition 1 column')).toHaveValue('Name');
  await expect(rows.getByLabel('Condition 1 value')).toHaveValue(lastName);
  await expect(rows.getByLabel('Cell column')).toHaveValue('Company');
  await form.getByRole('button', { name: 'Save & Run' }).click();
  await expect(recorder().getByRole('status').last()).toContainText(/^Done/, { timeout: 60_000 });
  await expect(
    steps()
      .getByText(/Row Scope|row where Name/)
      .first(),
  ).toBeVisible();
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
});

test('M10-PO2 page-object editor: form and source, Find Usages, rename everywhere', async () => {
  await w.getByRole('button', { name: 'Close Saral Recorder' }).click();
  await expect(recorder()).toHaveCount(0, { timeout: 60_000 });
  await projectMenu(w, 'Reload');
  await w.getByRole('button', { name: 'SaralM10Page.po.yaml' }).click();
  const ed = w.getByRole('region', { name: 'Page object editor' });
  await expect(ed.getByRole('group', { name: 'Element reference' })).toBeVisible();
  await ed.getByRole('tab', { name: 'Source' }).click();
  await expect(ed.getByLabel('Page object source')).toHaveValue(/name: reference/);
  await ed.getByRole('tab', { name: 'Form' }).click();
  await ed.getByRole('button', { name: 'Find Usages' }).first().click();
  await expect(
    w
      .getByRole('region', { name: 'Usages of pageobjects/SaralM10Page.po.yaml' })
      .getByText(/PageObjects/),
  ).toBeVisible({ timeout: 15_000 });
  const el = ed.getByRole('group', { name: 'Element reference' });
  await el.getByRole('button', { name: 'Rename everywhere' }).click();
  await el.getByLabel('New element name').fill('invoiceRef');
  await el.getByRole('button', { name: 'Rename' }).click();
  await expect(ed.getByText('Updated 1 test')).toBeVisible({ timeout: 15_000 });
  const t = await readFile(
    join(projectDir, 'Studio Flows', 'tests', 'm10', 'PageObjects.test.yaml'),
    'utf8',
  );
  expect(t).toContain('element: invoiceRef');
  expect(await readFile(poFile(), 'utf8')).toContain('name: invoiceRef');
});

test('M10-CON Console Tab from the Step Library', async () => {
  await w
    .getByRole('tree', { name: 'Project explorer' })
    .getByRole('button', { name: 'PageObjects.test.yaml' })
    .click();
  const expand = w.getByRole('button', { name: 'Expand all' });
  if (await expand.isEnabled()) await expand.click();
  await row(/Page context: Lead/);
  await w.getByRole('button', { name: 'Add step after' }).click();
  const palette = w.getByRole('dialog', { name: 'Step palette' });
  await palette.getByRole('searchbox', { name: 'Search steps' }).fill('Console Tab');
  await palette.getByRole('option', { name: /^Console Tab/ }).click();
  await expect(steps().getByText(/Switch to console tab/)).toBeVisible();
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect
    .poll(
      () =>
        readFile(join(projectDir, 'Studio Flows', 'tests', 'm10', 'PageObjects.test.yaml'), 'utf8'),
      {
        timeout: 15_000,
      },
    )
    .toMatch(/type: ui\.consoleTab/);
});
