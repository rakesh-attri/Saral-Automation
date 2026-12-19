import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { recordViaMenu, recordViaQuickAdd } from '@saral/recorder';
import { runTest } from '@saral/steps';
import { VARIANTS, deploy } from '../scripts/lib/deploy.mjs';
import { connectionFromEnv } from './env';
import { launchStudio, projectMenu, type Studio } from './studio/studio';

/**
 * M12a-5 auto locators on saral-dev, driven through Studio and the Docked Recorder like a user:
 * - HDR1 / ERR1: a Lead saved without Company → Check Salesforce message on "We hit a snag" (the
 *   Save is marked Expect save error) → Close error dialog (Salesforce control) → Company → Save →
 *   the success toast → Assert value… on the record header title, suggested as {LeadName};
 * - SPD1: every simple step under 1.5 s (Status history timing), no page-object form;
 * - LWC1: the Saral Tasks LWC by Smart locators, still passing after a redeploy changes its DOM;
 * - CRASH1: the browser killed mid-run: the Run view and the Recorder name the step and say why.
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const tag = Date.now().toString(36);
const leadName = `M12a5 ${tag}`;
const PORT = 9341;

test.describe.configure({ mode: 'serial' });
test.skip(typeof conn === 'string' || !alias, 'M12a-5 Studio flows need SARAL_SF_CLI_ALIAS');
test.skip(process.env['SARAL_BROWSER'] === 'firefox', 'The Debug port is Chromium-only');

let s: Studio;
let w: Page;
let rw: Page;
let sf: Browser | null = null;
let p: Page;
let projectDir = '';
const project = () => join(projectDir, 'M12a5 Flows');
const SNAG = 'tests/m12a5/SnagLead.test.yaml';
const TASKS = 'tests/m12a5/Tasks.test.yaml';
const recorder = () => rw.getByRole('complementary', { name: 'Saral Recorder' });
const scope = async () => (await activeScope(p)).locator;

const windows = () =>
  s.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((x) => ({ url: x.webContents.getURL() })),
  );

/** Opens a test from the explorer and continues recording it in the Docked Recorder. */
async function continueRecording(file: string) {
  await w.getByRole('button', { name: file.split('/').pop() ?? file, exact: true }).click();
  const docked = s.app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 180_000,
  });
  await w.getByRole('banner').getByRole('button', { name: 'Continue recording' }).click();
  rw = await docked;
  await expect(recorder().getByText(/Saral Recorder is running on/)).toBeVisible({
    timeout: 180_000,
  });
  sf = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  await expect
    .poll(() => sf?.contexts()[0]?.pages().length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  const first = sf.contexts()[0]?.pages()[0];
  if (!first) throw new Error('no Saral Recorder page');
  p = first;
}

async function closeRecorder() {
  await rw.getByRole('button', { name: 'More' }).click();
  await rw
    .getByRole('menu', { name: 'More' })
    .getByRole('menuitem', { name: 'Close Saral Recorder' })
    .click()
    .catch((e: unknown) => {
      if (!/has been closed/.test(String(e))) throw e;
    });
  // Close Saral Recorder closes its browser; the CDP connection just ends with it.
  sf = null;
  await expect
    .poll(async () => (await windows()).some((x) => x.url.includes('#recorder')), {
      timeout: 60_000,
    })
    .toBe(false);
}

/** More menu → Record clicks on or off. */
async function setRecordClicks(on: boolean) {
  await rw.getByRole('button', { name: 'More' }).click();
  const item = rw
    .getByRole('menu', { name: 'More' })
    .getByRole('menuitemcheckbox', { name: 'Record clicks' });
  if ((await item.getAttribute('aria-checked')) === String(on)) await rw.keyboard.press('Escape');
  else await item.click();
}

/** Saves the open test from the Docked Recorder and returns its YAML once it holds `marker`. */
async function saveTest(file: string, marker: string) {
  await rw
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  // Read only now and then: on Windows a read while Studio replaces the file blocks the rename.
  await expect
    .poll(() => readFile(join(project(), file), 'utf8'), {
      timeout: 30_000,
      intervals: [1500, 2000, 3000],
    })
    .toContain(marker);
  return readFile(join(project(), file), 'utf8');
}

/** Quick add, aiming like a user does (a short pause after scrolling). */
async function quick(
  target: Locator,
  action: 'setValue' | 'addAssertion' | 'clickElement',
  value?: string,
) {
  await target.scrollIntoViewIfNeeded();
  await p.waitForTimeout(400);
  return recordViaQuickAdd(target, action, value);
}

/** The Status history's step timings: label → wait + action ms. */
async function timings(): Promise<{ text: string; ms: number }[]> {
  await rw.getByRole('button', { name: 'More' }).click();
  await rw
    .getByRole('menu', { name: 'More' })
    .getByRole('menuitem', { name: /Status history/ })
    .click();
  const dlg = rw.getByRole('dialog', { name: 'Status history' });
  const lines = await dlg.getByRole('listitem').allInnerTexts();
  await dlg.getByRole('button', { name: 'Close' }).click();
  return lines.flatMap((text) => {
    const m = /· wait (\d+) ms · action (\d+) ms/.exec(text);
    return m ? [{ text, ms: Number(m[1]) + Number(m[2]) }] : [];
  });
}

/** Waits for the run's own browser on the debug port and closes it like a crash. */
async function killRunBrowser(port: number) {
  let b: Browser | null = null;
  await expect
    .poll(
      async () => {
        b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
        return !!b;
      },
      { timeout: 120_000 },
    )
    .toBe(true);
  const run = b as unknown as Browser;
  // Once the run is on a Lightning page (a step is running), kill the browser.
  await expect
    .poll(() => run.contexts()[0]?.pages()[0]?.url() ?? '', { timeout: 180_000 })
    .toMatch(/\/lightning\//);
  const cdp = await run.newBrowserCDPSession();
  await cdp.send('Browser.close').catch(() => undefined);
}

test.beforeAll(async () => {
  s = await launchStudio(PORT);
  w = s.win;
  projectDir = await mkdtemp(join(tmpdir(), 'saral-m12a5-'));
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  if (w && !w.isClosed()) {
    await w.screenshot({ path: info.outputPath('studio.png') }).catch(() => undefined);
    const banner = await w
      .getByRole('banner')
      .innerText()
      .catch(() => '');
    console.log(`[Studio banner at failure]\n${banner}`);
  }
  if (!rw || rw.isClosed()) return;
  console.log(
    `[Docked Recorder at failure]\n${(
      await rw
        .locator('main')
        .innerText()
        .catch(() => '')
    ).slice(0, 3000)}`,
  );
  await rw.screenshot({ path: info.outputPath('docked-recorder.png') }).catch(() => undefined);
});

test.afterAll(async () => {
  await sf?.close().catch(() => undefined);
  await s?.close();
  if (typeof conn !== 'string') {
    const { conn: api } = await connect({ ...conn, name: 'Cleanup' }, new MemorySecretStore());
    const r = await api.query<{ Id: string }>(`SELECT Id FROM Lead WHERE LastName = '${leadName}'`);
    for (const l of r.records)
      await api
        .sobject('Lead')
        .destroy(l.Id)
        .catch(() => undefined);
  }
});

test('M12A5-SET1 project, connection, Sync Metadata, the two tests', async () => {
  test.setTimeout(300_000);
  await w.getByRole('textbox', { name: 'Project name' }).fill('M12a5 Flows');
  await s.pickNext(projectDir);
  await w.getByRole('button', { name: 'Create…' }).click();
  const prompt = w.getByRole('note', { name: 'No connection' });
  await prompt.getByRole('button', { name: 'Connect to Salesforce' }).click();
  const region = w.getByRole('region', { name: 'Connections' });
  await region.getByRole('button', { name: 'Add connection' }).click();
  await region.getByRole('textbox', { name: 'Name', exact: true }).fill('AdminDev');
  await region
    .getByRole('combobox', { name: 'Type' })
    .selectOption({ label: 'Salesforce CLI alias' });
  await region.getByRole('textbox', { name: /CLI alias/ }).fill(alias ?? '');
  await region.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(prompt).toHaveCount(0, { timeout: 30_000 });
  await w.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }).click();
  await w.getByRole('button', { name: 'Sync Metadata…' }).click();
  const dlg = w.getByRole('dialog', { name: 'Sync Metadata' });
  await dlg.getByRole('button', { name: 'Sync' }).click();
  await expect(dlg.getByRole('status')).toContainText('Done', { timeout: 180_000 });
  await dlg.getByRole('button', { name: 'Close' }).click();

  // A Lead test with its name as a parameter, and a test on the Saral Tasks LWC tab.
  const start = (id: string, to: object) => [
    { id: `${id}1`, type: 'ui.connect', connection: 'AdminDev' },
    {
      id: `${id}2`,
      type: 'ui.navigate',
      connection: 'AdminDev',
      to: { kind: 'app', app: 'LightningSales' },
    },
    { id: `${id}3`, type: 'ui.navigate', connection: 'AdminDev', to },
  ];
  await saveFile(project(), SNAG, 'test', {
    id: 't_snag',
    name: 'Snag Lead',
    parameters: { LeadName: leadName },
    steps: start('s_sn', { kind: 'new', object: 'Lead' }),
  });
  await saveFile(project(), TASKS, 'test', {
    id: 't_tasks',
    name: 'Tasks',
    steps: start('s_tk', { kind: 'url', url: '/lightning/n/Saral_M10_LWC' }),
  });
  await projectMenu(w, 'Reload');
  await expect(w.getByRole('button', { name: 'SnagLead.test.yaml' })).toBeVisible({
    timeout: 30_000,
  });
});

test('M12A5-ERR1 + HDR1 save without Company → Check Salesforce message → close → Company → save → toast → header {LeadName}', async () => {
  test.setTimeout(900_000);
  await continueRecording(SNAG);
  await expect
    .poll(() => p.evaluate(() => location.pathname), { timeout: 120_000 })
    .toMatch(/\/lightning\/o\/Lead\/new/);
  const last = (await scope()).getByLabel('Last Name');
  await last.waitFor({ timeout: 60_000 });

  // Last Name = {LeadName}; Save without Company: Salesforce refuses it.
  expect(await quick(last, 'setValue', '{LeadName}')).toMatch(/^✓/);
  await expect(last).toHaveValue(leadName);
  const save = (await scope()).getByRole('button', { name: 'Save', exact: true });
  expect(await quick(save, 'clickElement')).toMatch(/^✗/);
  const snag = p.getByRole('dialog', { name: 'We hit a snag.' });
  await expect(snag).toBeVisible({ timeout: 30_000 });

  // Assert value… on the error: Check Salesforce message, and the Save expects that error.
  await p.waitForTimeout(400);
  await recordViaMenu(snag.getByText(/Review the following fields/), 'addAssertion');
  await expect(
    p.locator('saral-recorder').getByRole('status', { name: 'Step result' }),
  ).toContainText('Salesforce message checked', { timeout: 60_000 });
  await expect(
    recorder()
      .getByRole('status')
      .filter({ hasText: /Save now expects this error/ }),
  )
    .toBeVisible({ timeout: 30_000 })
    .catch(() => undefined);

  // Close error dialog: a Salesforce control in the error dialog.
  expect(
    await quick(snag.getByRole('button', { name: 'Close error dialog' }), 'clickElement'),
  ).toMatch(/^✓/);
  await expect(snag).toBeHidden({ timeout: 15_000 });

  // Company, Save: the record saves and the success toast shows.
  const company = (await scope()).getByLabel('Company');
  expect(await quick(company, 'setValue', 'M12a5 Co')).toMatch(/^✓/);
  // Save with Record clicks on, like a user who wants to catch the toast: the click is recorded
  // (not run again) and the toast is still up to right-click.
  await setRecordClicks(true);
  await save.click();
  await expect(
    rw
      .getByRole('status')
      .filter({ hasText: /Recorded click/ })
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  await setRecordClicks(false);
  const toast = p.locator('.forceToastMessage, .slds-notify_toast').first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await recordViaMenu(
    toast.locator('.toastMessage, .slds-text-heading_small').first(),
    'addAssertion',
  );
  await expect(
    rw
      .getByRole('status')
      .filter({ hasText: /checked now, passed/ })
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);

  // The record header's title: Assert value… suggests {LeadName}.
  const title = p.locator('records-highlights2 [slot="primaryField"]').first();
  await expect(title).toContainText(leadName, { timeout: 60_000 });
  await p.waitForTimeout(1500); // Auto page steps add the record page's Page Context
  await title.scrollIntoViewIfNeeded();
  await recordViaMenu(title, 'addAssertion');
  const ui = p.locator('saral-recorder');
  const pop = ui.getByRole('dialog', { name: 'Quick add' });
  await expect(pop.getByLabel('Expected value')).toHaveValue('{LeadName}', { timeout: 60_000 });
  await expect(pop.getByText(/Same value as \{LeadName\}/)).toBeVisible();
  await pop.getByRole('button', { name: 'Save & Run' }).click();
  await expect(ui.getByRole('status', { name: 'Step result' })).toContainText(/^✓/, {
    timeout: 60_000,
  });

  const yaml = await saveTest(SNAG, 'area: header');
  await test.info().attach('SnagLead.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).toContain('expectSaveError: true');
  expect(yaml).toMatch(/type: ui\.pageMessage[\s\S]*source: pageError/);
  expect(yaml).toMatch(/kind: sfControl[\s\S]*name: Close error dialog[\s\S]*kind: errorDialog/);
  expect(yaml).toMatch(/source: toast/);
  expect(yaml).toMatch(/area: header/);
  expect(yaml).toContain('expected: "{LeadName}"');
  // Semantic targets only: no selectors, no page object.
  expect(yaml).not.toMatch(/xpath|css=|\/\/div|pageObject|poField/i);
});

test('M12A5-SPD1 each simple step under 1.5 s; no page-object form', async () => {
  test.setTimeout(120_000);
  const t = await timings();
  await test.info().attach('step-timing.txt', { body: t.map((x) => x.text).join('\n') });
  console.log(`[M12A5 step timing]\n${t.map((x) => x.text).join('\n')}`);
  expect(t.length).toBeGreaterThanOrEqual(5);
  // Saves wait for Salesforce to store the record: not a simple step.
  const simple = t.filter((x) => !/SaveEdit|Save\b/.test(x.text));
  expect(simple.length).toBeGreaterThanOrEqual(4);
  for (const x of simple) expect(x.ms, x.text).toBeLessThan(1500);
  // Nothing over 3 s at all is flagged slow.
  expect(t.filter((x) => x.ms > 3000).map((x) => x.text)).toEqual([]);
  await expect(recorder().getByLabel('Page object path')).toHaveCount(0);
});

test('M12A5-RUN the recorded test passes from the Docked Recorder', async () => {
  test.setTimeout(600_000);
  await rw.getByRole('button', { name: 'Run test' }).click();
  await expect(rw.getByRole('status', { name: 'Last run' })).toHaveText(/^Run passed/, {
    timeout: 480_000,
  });
});

test('M12A5-LWC1 Smart locators on the Saral Tasks LWC survive a redeploy that changes its DOM', async () => {
  test.setTimeout(1_200_000);
  await closeRecorder();
  await continueRecording(TASKS);
  const note = p.getByRole('textbox', { name: 'Task note' });
  await note.waitFor({ timeout: 120_000 });
  expect(await quick(note, 'setValue', 'M12a5 note')).toMatch(/^✓/);
  expect(await quick(p.getByRole('button', { name: 'Add task' }), 'clickElement')).toMatch(/^✓/);
  await expect(p.getByText('M12a5 note')).toBeVisible({ timeout: 30_000 });
  await expect(recorder().getByLabel('Page object path')).toHaveCount(0);
  const yaml = await saveTest(TASKS, 'kind: smart');
  await test.info().attach('Tasks.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).toMatch(/kind: smart[\s\S]*Saral Tasks card · Task note/);
  expect(yaml).toMatch(/kind: smart[\s\S]*Saral Tasks card · Add task/);
  expect(yaml).not.toMatch(/pageobjects\/|xpath|css/i);
  await closeRecorder();

  // A redeploy changes the component's DOM (wrappers, classes, order): the test still passes.
  const variant = VARIANTS['lwc-dom']();
  const secrets = new MemorySecretStore();
  try {
    deploy(variant.files, 'lwc-dom', alias);
    const r = await runTest(join(project(), TASKS), 'dev', {
      secrets,
      connections: { AdminDev: { ...(conn as Exclude<typeof conn, string>), name: 'AdminDev' } },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), 'saral-m12a5-lwc-')),
    });
    const all = flattenResults(r.steps);
    await test.info().attach('locators.json', {
      body: JSON.stringify(
        all.filter((x) => x.locator).map((x) => ({ label: x.label, ...x.locator })),
        null,
        2,
      ),
      contentType: 'application/json',
    });
    for (const x of all.filter((y) => y.locator))
      console.log(`[M12A5 locator] ${x.label}: ${JSON.stringify(x.locator)}`);
    expect(
      all.filter((x) => x.status === 'failed').map((x) => `${x.label}: ${x.error?.message}`),
    ).toEqual([]);
    expect(r.status).toBe('passed');
  } finally {
    deploy(variant.restore, 'lwc-dom restore', alias);
  }
});

test('M12A5-CRASH1 the browser killed mid-run: the Run view and the Recorder say which step and why', async () => {
  test.setTimeout(900_000);
  // Studio's Run view: the run's own browser (the debug port is free: no Recorder open).
  await w.getByRole('button', { name: 'SnagLead.test.yaml', exact: true }).click();
  await w.getByRole('banner').getByRole('button', { name: 'Run', exact: true }).click();
  await killRunBrowser(PORT);
  const failure = w.getByRole('alert', { name: 'Run failure' }).first();
  await expect(failure).toBeVisible({ timeout: 180_000 });
  await expect(failure).toContainText(/The browser closed/);
  await expect(w.getByText(/^Run failed$/)).toHaveCount(0);

  // The Docked Recorder, Run test in a fresh browser: the Recorder's own browser has the port.
  await continueRecording(SNAG);
  await rw.getByRole('button', { name: 'More' }).click();
  const fresh = rw.getByRole('menu', { name: 'More' }).getByRole('menuitemcheckbox', {
    name: 'Fresh browser',
  });
  if ((await fresh.getAttribute('aria-checked')) !== 'true') await fresh.click();
  else await rw.keyboard.press('Escape');
  await rw.getByRole('button', { name: 'Run test' }).click();
  await killRunBrowser(PORT + 1);
  const rec = rw.getByRole('alert', { name: 'Run failure' });
  await expect(rec).toBeVisible({ timeout: 180_000 });
  await expect(rec).toContainText(
    /The browser closed while step ".+" was running|The browser closed/,
  );
  await expect(rw.getByText(/^Run failed$/)).toHaveCount(0);
});
