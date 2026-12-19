import { access, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect } from '@saral/metadata';
import { recordViaMenu, recordViaQuickAdd } from '@saral/recorder';
import { connectionFromEnv } from './env';
import { launchStudio, type Studio } from './studio/studio';

/**
 * M13a Studio flows against the Dev org: Getting started and Connect to Salesforce, the New Test
 * dialog (app Sales, start page Lead · New), the Docked Recorder (browser left, Recorder right,
 * saved split, undock / dock), recording Last Name in the step card, Company / Status and an
 * assertion on Status with Quick add in the browser (M12a-2), Save in the step card,
 * Run test from the Docked Recorder, delete a step and run again, Run from here, Capture
 * Page Layout added from the Step Library, and right-click "Check page layout" on the Sales app's
 * Dynamic Forms Lead page (checked against the Lightning page's metadata).
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const tag = Date.now().toString(36);
const lastName = `M13a ${tag}`;

test.describe.configure({ mode: 'serial' });
test.skip(typeof conn === 'string' || !alias, 'M13a Studio flows need SARAL_SF_CLI_ALIAS');
test.skip(
  process.env['SARAL_BROWSER'] === 'firefox',
  'The Debug port is Chromium-only; Studio flows run on chromium',
);

let s: Studio;
let w: Page;
/** The Docked Recorder window. */
let rw: Page;
let sf: Browser;
let p: Page;
let projectDir = '';
const project = () => join(projectDir, 'M13a Flows');
const testFile = () => join(project(), 'tests', 'm13a', 'NewLead.test.yaml');
const recorder = () => rw.getByRole('complementary', { name: 'Saral Recorder' });
const steps = () => rw.getByRole('tree', { name: 'Steps' });
const scope = async () => (await activeScope(p)).locator;

/** Bounds of the Studio windows (title → bounds). */
const windows = () =>
  s.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((x) => ({
      title: x.getTitle(),
      url: x.webContents.getURL(),
      ...x.getBounds(),
    })),
  );

/** Right-click → Open in Recorder; the draft opens in the Docked Recorder's step card. */
async function capture(target: Locator, field: string | null) {
  await target.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  await recordViaMenu(target, 'addStep');
  const form = recorder().getByRole('form', { name: 'New step' });
  await expect(form).toBeVisible({ timeout: 30_000 });
  // The previous step's form stays up until the new draft arrives: wait for the new one.
  if (field)
    await expect(
      form.getByRole('combobox', { name: 'Field name', includeHidden: true }),
    ).toHaveValue(field, {
      timeout: 30_000,
    });
  return form;
}

/** The one Studio bridge call these flows make directly (Auto page steps off for a moment). */
interface AutoNavBridge {
  saral: { builderSetAutoNav(on: boolean): Promise<unknown> };
}

/**
 * Opens New Lead in the Recorder's browser and fills `fields` (label → value), as a user does
 * before Run from here. Auto page steps are off meanwhile, so this page change is not recorded.
 */
async function openNewLead(fields: Record<string, string>) {
  await w.evaluate(() => (window as unknown as AutoNavBridge).saral.builderSetAutoNav(false));
  try {
    await p.goto(new URL('/lightning/o/Lead/new', p.url()).toString());
    // The New Lead modal opens after the page: read the active scope again until it is there.
    const first = Object.keys(fields)[0] ?? '';
    await expect
      .poll(async () => (await scope()).getByLabel(first).count(), { timeout: 60_000 })
      .toBeGreaterThan(0);
    for (const [label, value] of Object.entries(fields)) {
      const input = (await scope()).getByLabel(label).first();
      await input.fill(value);
      await expect(input).toHaveValue(value);
    }
  } finally {
    await w.evaluate(() => (window as unknown as AutoNavBridge).saral.builderSetAutoNav(true));
  }
}

/** Opens the Docked Recorder's More menu. */
const more = async () => {
  await rw.getByRole('button', { name: 'More' }).click();
  return rw.getByRole('menu', { name: 'More' });
};

async function runAndExpect(button: Locator, result: RegExp) {
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  await expect(rw.getByRole('status', { name: 'Last run' })).toHaveText(/Running/, {
    timeout: 60_000,
  });
  await expect(rw.getByRole('status', { name: 'Last run' })).toHaveText(result, {
    timeout: 240_000,
  });
}

test.beforeAll(async () => {
  s = await launchStudio(9335);
  w = s.win;
  projectDir = await mkdtemp(join(tmpdir(), 'saral-m13a-'));
});

// On failure: what the Docked Recorder showed (status line, alerts), for the log.
// Playwright needs the fixtures argument as an object pattern; none are used here.
// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus || !rw || rw.isClosed()) return;
  const text = await rw
    .locator('main')
    .innerText()
    .catch(() => '');
  console.log(`[Docked Recorder at failure]\n${text.slice(0, 3000)}`);
  // The in-page Recorder UI (menu, popover, badge, chip) in every frame of the browser.
  for (const f of p?.frames() ?? []) {
    const ui = await f
      .evaluate(() => {
        const h = document.querySelector('saral-recorder');
        const r = h?.shadowRoot;
        if (!r) return null;
        return [...r.children]
          .filter((e) => e.tagName !== 'STYLE')
          .map(
            (e) =>
              `${e.className}[${(e as HTMLElement).style.display}]: ${e.textContent?.slice(0, 200)}`,
          )
          .join('\n');
      })
      .catch(() => null);
    if (ui) console.log(`[Recorder UI in ${f.url().slice(0, 80)}]\n${ui}`);
  }
  await rw.screenshot({ path: info.outputPath('docked-recorder.png') }).catch(() => undefined);
});

test.afterAll(async () => {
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
});

test('M13A-HELP1 Getting started, then Connect to Salesforce with no connection', async () => {
  test.setTimeout(240_000);
  const help = w.getByRole('region', { name: 'Getting started' });
  await expect(help).toBeVisible();
  await expect(help.locator('li strong')).toHaveText([
    'Connect',
    'Sync Metadata',
    'New Test',
    'Record',
    'Run',
  ]);
  await w.getByRole('textbox', { name: 'Project name' }).fill('M13a Flows');
  await s.pickNext(projectDir);
  await w.getByRole('button', { name: 'Create…' }).click();
  const prompt = w.getByRole('note', { name: 'No connection' });
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await prompt.getByRole('button', { name: 'Connect to Salesforce' }).click();
  const region = w.getByRole('region', { name: 'Connections' });
  await region.getByRole('button', { name: 'Add connection' }).click();
  await region.getByRole('textbox', { name: 'Name', exact: true }).fill('AdminDev');
  await region
    .getByRole('combobox', { name: 'Type' })
    .selectOption({ label: 'Salesforce CLI alias' });
  await region.getByRole('textbox', { name: /CLI alias/ }).fill(alias ?? '');
  await region.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(w.getByRole('button', { name: 'AdminDev.yaml' })).toBeVisible();
  await expect(prompt).toHaveCount(0, { timeout: 30_000 });

  // Sync Metadata: the New Test dialog lists the org's apps from the Metadata Cache.
  await w.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }).click();
  await w.getByRole('button', { name: 'Sync Metadata…' }).click();
  const dlg = w.getByRole('dialog', { name: 'Sync Metadata' });
  await dlg.getByRole('button', { name: 'Sync' }).click();
  await expect(dlg.getByRole('status')).toContainText('Done', { timeout: 180_000 });
  await dlg.getByRole('button', { name: 'Close' }).click();
});

test('M13A-NT1 New Test: new folder, app Sales, start page Lead · New → docked, logged in, first steps', async () => {
  test.setTimeout(300_000);
  await w.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
  const f = w.getByRole('form', { name: 'New test' });
  await f.getByRole('textbox', { name: 'Name' }).fill('New Lead');
  await f.getByRole('textbox', { name: 'Folder under tests/' }).fill('m13a');
  await f.getByRole('button', { name: 'New folder' }).click();
  await expect(f.getByRole('combobox', { name: 'Existing folder' })).toContainText('m13a');
  await expect(
    f.getByRole('combobox', { name: 'App' }).locator('option', { hasText: 'Sales' }).first(),
  ).toBeAttached({
    timeout: 60_000,
  });
  await f.getByRole('combobox', { name: 'App' }).selectOption({ label: 'Sales' });
  await f.getByRole('combobox', { name: 'Start page' }).selectOption('new');
  await f.getByRole('combobox', { name: 'Start page object' }).selectOption('Lead');
  await expect(f.getByRole('checkbox', { name: 'Launch Saral Recorder' })).toBeChecked();
  await expect(f.getByRole('checkbox', { name: /Docked Recorder/ })).toBeChecked();
  const docked = s.app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 180_000,
  });
  await f.getByRole('button', { name: 'Create' }).click();
  rw = await docked;
  await expect(recorder().getByText(/Saral Recorder is running on/)).toBeVisible({
    timeout: 180_000,
  });

  sf = await chromium.connectOverCDP(`http://127.0.0.1:${s.debugPort}`);
  await expect
    .poll(() => sf.contexts()[0]?.pages().length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  const first = sf.contexts()[0]?.pages()[0];
  if (!first) throw new Error('no Saral Recorder page');
  p = first;
  // Logged in, in the Sales app, on New Lead.
  await expect
    .poll(() => p.evaluate(() => location.pathname), { timeout: 120_000 })
    .toMatch(/\/lightning\/o\/Lead\/new/);
  await expect(p.locator('one-appnav .appName, .slds-context-bar .appName').first()).toHaveText(
    /Sales/,
    { timeout: 60_000 },
  );
  await (await scope()).getByLabel('Last Name').waitFor({ timeout: 60_000 });
  // First steps recorded automatically.
  await expect(steps().getByRole('treeitem')).toHaveCount(3, { timeout: 30_000 });
  await expect(steps()).toContainText(/Connect/);
  await expect(steps()).toContainText(/Sales|standard__LightningSales/);
  await expect(steps()).toContainText(/Lead/);
});

test('M13A-DK1 Docked Recorder: browser left, Recorder right; split remembered; undock and dock', async () => {
  test.setTimeout(180_000);
  const rec = (await windows()).find((x) => x.url.includes('#recorder'));
  expect(rec, 'Docked Recorder window').toBeTruthy();
  const b = await p.evaluate(() => ({ x: screenX, width: outerWidth }));
  if (!rec) return;
  expect(b.x).toBeLessThan(rec.x);
  expect(Math.abs(b.x + b.width - rec.x)).toBeLessThan(40);
  expect(rec.width).toBeGreaterThanOrEqual(380);

  // The user drags the split: the browser follows and the split is kept for the next launch.
  await s.app.evaluate(({ BrowserWindow }) => {
    const r = BrowserWindow.getAllWindows().find((x) =>
      x.webContents.getURL().includes('#recorder'),
    );
    if (!r) return;
    const bb = r.getBounds();
    r.setBounds({ x: bb.x - 100, y: bb.y, width: bb.width + 100, height: bb.height });
  });
  await expect
    .poll(
      async () => {
        const r2 = (await windows()).find((x) => x.url.includes('#recorder'));
        const b2 = await p.evaluate(() => ({ x: screenX, width: outerWidth }));
        return r2 ? Math.abs(b2.x + b2.width - r2.x) < 40 && b2.width < b.width : false;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  const userData = await s.app.evaluate(({ app }) => app.getPath('userData'));
  await expect
    .poll(() => readFile(join(userData, 'ui-settings.json'), 'utf8').catch(() => ''), {
      timeout: 15_000,
    })
    .toMatch(/"recorderSplit": 0\.\d+/);

  // Undock: the Recorder shows in Studio; Dock Recorder brings the window back.
  // Undock closes this window while the click is still being delivered.
  await (
    await more()
  )
    .getByRole('menuitem', { name: 'Undock' })
    .click()
    .catch((e: unknown) => {
      if (!/has been closed/.test(String(e))) throw e;
    });
  await expect(w.getByRole('complementary', { name: 'Saral Recorder' })).toBeVisible({
    timeout: 30_000,
  });
  const again = s.app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 60_000,
  });
  await w.getByRole('button', { name: 'Dock Recorder' }).click();
  rw = await again;
  await expect(w.getByRole('status', { name: 'Docked Recorder' })).toBeVisible();
  await expect(steps().getByRole('treeitem')).toHaveCount(3, { timeout: 30_000 });
});

test('M13A-REC1 record Last Name in the step card, Company, Status and an assertion with Quick add, then Save', async () => {
  test.setTimeout(300_000);
  // The step card: field title and action up front, Location under Advanced in plain words.
  let form = await capture((await scope()).getByLabel('Last Name'), 'LastName');
  await expect(form.getByRole('heading', { name: 'Lead · Last Name' })).toBeVisible();
  await expect(form.getByRole('radio', { name: 'Set', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await form.locator('details.advanced > summary').click();
  const wrap = form.getByRole('checkbox', { name: 'Start a new page section' });
  if ((await wrap.isVisible()) && !(await wrap.isChecked())) await wrap.check();
  await form.getByLabel('Value', { exact: true }).fill(lastName);
  await form.getByLabel('Value', { exact: true }).press('Enter'); // Enter = Save & Run
  await expect((await scope()).getByLabel('Last Name')).toHaveValue(lastName, { timeout: 60_000 });
  // After saving, the card closes and the step shows in the tree.
  await expect(form).toHaveCount(0);
  await expect(recorder().getByRole('status')).toContainText(/^Done/, { timeout: 60_000 });
  await expect(
    steps()
      .getByText(/LastName/)
      .first(),
  ).toBeVisible();

  // Quick add in the browser: Set value… on Company, Save & Run in the popover.
  const company = (await scope()).getByLabel('Company');
  await company.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  expect(await recordViaQuickAdd(company, 'setValue', 'M13a Co')).toMatch(/Done/);
  await expect(company).toHaveValue('M13a Co', { timeout: 60_000 });
  await expect(
    steps()
      .getByText(/Company/)
      .first(),
  ).toBeVisible({ timeout: 30_000 });

  // A picklist: the popover offers the org's values.
  const status = (await scope()).getByRole('combobox', { name: 'Lead Status' });
  await status.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  // Save & Run, and without waiting for the result, Assert value… on the same field: the Engine
  // is still setting it (real clicks on the combobox and an option). The popover must stay open
  // through those clicks, wait for the Set, and offer the new value.
  await recordViaQuickAdd(status, 'setValue', 'Working - Contacted', undefined, { wait: false });

  // Assert value… on the picklist: the popover starts from the value just set, not the stale
  // text Lightning keeps in the combobox.
  const statusUi = (await status.elementHandle().then((h) => h?.ownerFrame()))?.locator(
    'saral-recorder',
  );
  if (!statusUi) throw new Error('no recorder UI in the frame');
  const statusPop = statusUi.getByRole('dialog', { name: 'Quick add' });
  await recordViaMenu(status, 'addAssertion');
  await expect(statusPop.getByLabel('Expected value')).toHaveValue('Working - Contacted', {
    timeout: 60_000,
  });
  await expect(statusPop.getByText('On page now: Working - Contacted')).toBeVisible();
  await statusPop.getByRole('button', { name: 'Save & Run' }).click();
  await expect(statusUi.getByRole('status', { name: 'Step result' })).toContainText(
    /Done · Lead\.Status/,
    { timeout: 60_000 },
  );
  await expect(status).toContainText('Working - Contacted');

  // Assert value… in one click: the expected value is what the field shows now.
  await p.waitForTimeout(500);
  await recordViaMenu(company, 'addAssertion');
  const ui = (await company.elementHandle().then((h) => h?.ownerFrame()))?.locator(
    'saral-recorder',
  );
  if (!ui) throw new Error('no recorder UI in the frame');
  const pop = ui.getByRole('dialog', { name: 'Quick add' });
  await expect(pop.getByLabel('Expected value')).toHaveValue('M13a Co', { timeout: 30_000 });
  await pop.getByRole('button', { name: 'Save & Run' }).click();
  await expect(ui.getByRole('status', { name: 'Step result' })).toContainText(/Done/, {
    timeout: 60_000,
  });

  // Recording markers on the fields that have steps.
  await expect.poll(() => ui.locator('.mark').count(), { timeout: 30_000 }).toBeGreaterThan(1);

  form = await capture((await scope()).getByRole('button', { name: 'Save', exact: true }), null);
  await expect(form.getByRole('radio', { name: 'Click', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
    {
      timeout: 30_000,
    },
  );
  await form.getByRole('button', { name: 'Save & Run' }).click();
  await expect(recorder().getByRole('status')).toContainText(/^Done/, { timeout: 90_000 });
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);

  await rw
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect.poll(() => readFile(testFile(), 'utf8'), { timeout: 15_000 }).toContain('SaveEdit');
  const yaml = await readFile(testFile(), 'utf8');
  for (const want of ['field: LastName', 'field: Company', 'field: Status', 'interaction: assert'])
    expect(yaml).toContain(want);
  expect(yaml).toContain('expected: Working - Contacted');
  expect(yaml).toMatch(/field: Status[\s\S]*interaction: assert/);
  expect(yaml).toContain('expected: M13a Co');
  expect(yaml).toContain('app: LightningSales');
  expect(yaml).not.toMatch(/xpath|css=|\/\/div/i);
});

test('M13A-RUN1 Run test from the Docked Recorder, delete the assertion, run again, Run from here', async () => {
  test.setTimeout(900_000);
  const runTest = rw.getByRole('button', { name: 'Run test' });
  // By default the run drives the Recorder's own browser (M12a-1): its page ends on the Lead the
  // run saved, and nothing the run does is recorded as a step.
  const fresh = (await more()).getByRole('menuitemcheckbox', { name: 'Fresh browser' });
  await expect(fresh).toHaveAttribute('aria-checked', 'false');
  await rw.keyboard.press('Escape');
  const leadBefore = await p.evaluate(() => location.href);
  const stepCount = await steps().getByRole('treeitem').count();
  await runAndExpect(runTest, /^Run passed/);
  await expect(steps().locator('.row.run-passed').first()).toBeVisible();
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 30_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);
  expect(await p.evaluate(() => location.href)).not.toBe(leadBefore);
  await expect(steps().getByRole('treeitem')).toHaveCount(stepCount);

  // Delete the assertions (Company and Status) and run again.
  const asserts = await steps()
    .getByText(/assert/i)
    .count();
  expect(asserts).toBe(2);
  for (let n = asserts; n > 0; n--) {
    await steps()
      .getByText(/assert/i)
      .first()
      .click();
    await rw
      .getByRole('toolbar', { name: 'Step actions' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await expect(steps().getByText(/assert/i)).toHaveCount(n - 1);
  }
  await expect(steps().getByText(/assert/i)).toHaveCount(0);
  await runAndExpect(runTest, /^Run passed/);
  const yaml = await readFile(testFile(), 'utf8');
  expect(yaml).not.toContain('interaction: assert');

  // Run from here (M12a-1b): runs Company and the steps after it in this browser, on the page
  // as it is. On the saved Lead (not the step's Lead · New page) it warns and runs nothing.
  await steps()
    .getByText(/Company/)
    .first()
    .click();
  const runFromHere = rw.getByRole('button', { name: 'Run from here' }).first();
  await runFromHere.click();
  const warning = rw.getByRole('alertdialog', { name: 'Wrong page for Run from here' });
  await expect(warning).toContainText('Lead · new');
  await expect(warning.getByRole('button', { name: 'Run whole test instead' })).toBeVisible();
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(warning).toHaveCount(0);

  // Put the page in the state the skipped step leaves it in: New Lead with Last Name filled.
  await openNewLead({ 'Last Name': lastName });
  await runAndExpect(runFromHere, /^Run passed/);
  await expect(steps().locator('.row.run-passed', { hasText: 'Company' })).toBeVisible();
  await expect(steps().locator('.row.run-passed', { hasText: 'LastName' })).toHaveCount(0);
  await expect(steps().getByRole('treeitem')).toHaveCount(stepCount - 2);
});

test('M13A-LAY1 Capture Page Layout from the Step Library, run from that step', async () => {
  test.setTimeout(600_000);
  // The Company step is selected (inside the Lead · New Page Context): add after it.
  await rw
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Add step after' })
    .click();
  const palette = rw.getByRole('dialog', { name: 'Step palette' });
  await palette.getByRole('searchbox', { name: 'Search steps' }).fill('Capture Page Layout');
  await palette.getByRole('option', { name: /^Capture Page Layout/ }).click();
  await expect(steps()).toContainText(/Capture Page Layout/);
  await steps()
    .getByText(/Capture Page Layout/)
    .first()
    .click();
  // The steps before it are skipped: the page has what they would have filled in.
  await openNewLead({ 'Last Name': lastName, Company: 'M13a Co' });
  await runAndExpect(rw.getByRole('button', { name: 'Run from here' }).first(), /^Run passed/);
  await expect
    .poll(() =>
      access(join(project(), 'layouts', 'Lead.layout.yaml')).then(
        () => true,
        () => false,
      ),
    )
    .toBe(true);
  const baseline = await readFile(join(project(), 'layouts', 'Lead.layout.yaml'), 'utf8');
  expect(baseline).toContain('object: Lead');
  expect(baseline).toContain('field: Company');
});

test('M13A-LAY3 open the Sales app (no landing Page Context recorded), right-click Check page layout on New Lead: added and passes', async () => {
  test.setTimeout(300_000);
  // The run above ended on the saved Lead (and may be in another app): open New Lead in the Sales
  // app, which shows the Dynamic Forms page Lead_Dynamic_Forms.
  const origin = new URL(p.url()).origin;
  await p.goto(`${origin}/lightning/app/standard__LightningSales`, {
    waitUntil: 'domcontentloaded',
  });
  await expect(p.locator('one-app-nav-bar')).toBeVisible({ timeout: 60_000 });
  // Opening an app records no Page Context for its landing (home) page.
  await expect.poll(() => p.url(), { timeout: 60_000 }).not.toContain('/lightning/app/');
  await p.waitForTimeout(3000);
  const homeStep = steps()
    .getByRole('treeitem')
    .filter({ hasText: /Page context: (sfHome|Home)/ });
  await expect(homeStep).toHaveCount(0);
  const newLead = steps()
    .getByRole('treeitem')
    .filter({ hasText: /^Navigate: new Lead/ });
  const before = await newLead.count();
  await p.goto(`${origin}/lightning/o/Lead/new`, { waitUntil: 'domcontentloaded' });
  // Going on from there is still recorded (Auto page steps).
  await expect(newLead).toHaveCount(before + 1, { timeout: 30_000 });
  const company = (await scope()).getByLabel('Company');
  await expect(company).toBeVisible({ timeout: 60_000 });
  await company.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  await recordViaMenu(company, 'checkLayout');
  await expect(steps()).toContainText(/Check Page Layout/, { timeout: 30_000 });
  // Builder status events show in the Docked Recorder's status line (above the panel).
  await expect(
    rw.getByRole('status').filter({ hasText: 'Check Page Layout passed' }).first(),
  ).toBeVisible({ timeout: 120_000 });
  await rw
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect
    .poll(() => readFile(testFile(), 'utf8'), { timeout: 15_000 })
    .toContain('type: ui.checkLayout');
  await expect(homeStep).toHaveCount(0);
  expect(await readFile(testFile(), 'utf8')).not.toContain('kind: sfHome');
});

test('M12A3-NAV1 Click on the Leads navigation item records Go to Lead home (no page object)', async () => {
  test.setTimeout(240_000);
  // Start on the Sales home page (no modal over the navigation bar); not recorded.
  await w.evaluate(() => (window as unknown as AutoNavBridge).saral.builderSetAutoNav(false));
  try {
    await p.goto(new URL('/lightning/page/home', p.url()).toString());
    await expect(p.locator('one-app-nav-bar')).toBeVisible({ timeout: 60_000 });
    await p.waitForTimeout(2000);
  } finally {
    await w.evaluate(() => (window as unknown as AutoNavBridge).saral.builderSetAutoNav(true));
  }
  const navs = steps()
    .getByRole('treeitem')
    .filter({ hasText: /Navigate: Lead home/ });
  const before = await navs.count();
  // The app navigation bar's Leads tab (its link carries the tab name as title).
  const leads = p.locator('one-app-nav-bar-item-root a[title="Leads"]').first();
  await expect(leads).toBeVisible({ timeout: 60_000 });
  // Not a field: the menu leads with Click and has no Set value….
  await leads.click({ button: 'right' });
  const ui = p.locator('saral-recorder');
  await expect(ui.getByRole('menuitem').first()).toHaveText('Click');
  await expect(ui.getByRole('menuitem', { name: 'Set value…' })).toHaveCount(0);
  await p.keyboard.press('Escape');
  await recordViaMenu(leads, 'clickElement');
  await expect(navs).toHaveCount(before + 1, { timeout: 60_000 });
  await expect.poll(() => p.url(), { timeout: 60_000 }).toMatch(/\/lightning\/o\/Lead\//);
  await expect(steps()).not.toContainText(/Page\.leads|leads s_/);
});

test('M12A3-TOAST1 Assert value… on the "was created" toast adds a passed Check Salesforce message', async () => {
  test.setTimeout(300_000);
  const name = `Toast ${tag}`;
  await openNewLead({ 'Last Name': name, Company: 'M12a3 Co' });
  await (await scope()).getByRole('button', { name: 'Save', exact: true }).click();
  const toast = p.locator('.forceToastMessage, .slds-notify_toast').first();
  await expect(toast).toBeVisible({ timeout: 60_000 });
  await recordViaMenu(
    toast.locator('.toastMessage, .slds-text-heading_small').first(),
    'addAssertion',
  );
  const msg = steps()
    .getByRole('treeitem')
    .filter({ hasText: /toast contains/i });
  await expect(msg.last()).toContainText(name, { timeout: 30_000 });
  await expect(
    rw
      .getByRole('status')
      .filter({ hasText: /checked now, passed/ })
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  // The toast has closed since: nothing failed in the meantime.
  await expect(rw.getByRole('alert')).toHaveCount(0);
});

test('M12A3-CLOSE1 closing the Recorder browser, then the Recorder: no error dialog, Continue recording', async () => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  s.app.process().stderr?.on('data', (d: Buffer) => errors.push(String(d)));
  // Close the Saral Recorder's browser (its last page): recording stops, the Recorder window
  // closes with it, and Studio says what happened.
  for (const page of sf.contexts().flatMap((c) => c.pages()))
    await page.close().catch(() => undefined);
  await expect(
    w
      .getByRole('status')
      .filter({ hasText: /its browser was closed/ })
      .first(),
  ).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(async () => (await windows()).some((x) => x.url.includes('#recorder')), {
      timeout: 30_000,
    })
    .toBe(false);
  expect(errors.join('\n')).not.toMatch(/Uncaught Exception|not running/);
  expect(s.errors.filter((e) => /not running/.test(e))).toEqual([]);

  // Continue recording opens the test again on its start page.
  await w.getByRole('banner').getByRole('button', { name: 'Continue recording' }).click();
  await expect
    .poll(async () => (await windows()).some((x) => x.url.includes('#recorder')), {
      timeout: 120_000,
    })
    .toBe(true);
});
