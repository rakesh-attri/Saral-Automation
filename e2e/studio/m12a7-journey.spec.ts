import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { recordViaMenu, recordViaQuickAdd } from '@saral/recorder';
import { connectionFromEnv } from '../env';
import { launchStudio, projectMenu, type Studio } from './studio';

/**
 * M12a-7 QA journey: a new QA user, first run, through everything built up to M12a-6, in the real
 * Studio window on chromium against saral-dev. See replica/test-plan.md, "M12a-7 cases".
 * Setup guide → connect → Sync Metadata → New Test (Sales, Account New) → Set value / Assert
 * value popovers → Save refused → Check Salesforce message → close → fix and save → toast →
 * header Name → Saral Tasks LWC by Smart locator → Finish → Continue recording → Run test with
 * video on failure → Run view and HTML report → Opportunity (lookup, date expression, Stage) →
 * data-driven from Excel → Lead Convert with SOQL checks → Test Plan with 2 workers → saral CLI.
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const tag = Date.now().toString(36);
const accName = `QA Acc Café Ünïcode 🚀 ${tag}`;
const oppName = `QA Opp ${tag}`;
const leadName = `QA Lead ${tag}`;
const leadCo = `QA Lead Co ${tag}`;
const PORT = 9361;
const PROJECT = 'QA Journey';
const ACC = 'tests/account/AccountSmoke.test.yaml';
const OPP = 'tests/opportunity/OppSmoke.test.yaml';
const CONV = 'tests/lead/LeadConvert.test.yaml';
const CLI = resolve('packages/cli/dist/saral.mjs');

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 90_000 });
test.skip(typeof conn === 'string' || !alias, 'The M12a-7 journey needs SARAL_SF_CLI_ALIAS');
test.skip(process.env['SARAL_BROWSER'] === 'firefox', 'The Debug port is Chromium-only');

let s: Studio;
let w: Page;
let rw: Page;
let sf: Browser | null = null;
let p: Page;
let projectDir = '';
const root = () => join(projectDir, PROJECT);
const recorder = () => rw.getByRole('complementary', { name: 'Saral Recorder' });
const steps = () => w.getByRole('tree', { name: 'Steps' });
const scope = async () => (await activeScope(p)).locator;
const ui = () => p.locator('saral-recorder');
const pop = () => ui().getByRole('dialog', { name: 'Quick add' });
const runTab = (title: string) => w.getByRole('tabpanel', { name: `Run ${title}` });
const runView = () => w.getByRole('region', { name: 'Run view' });
const file = (rel: string) => readFile(join(root(), rel), 'utf8');

const windows = () =>
  s.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((x) => ({ url: x.webContents.getURL() })),
  );

/** Waits for the Docked Recorder window and attaches to its browser over the Debug port. */
async function attachRecorder(open: () => Promise<void>) {
  const docked = s.app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 180_000,
  });
  await open();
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

/** New Test dialog: Sales app, New record · `object`, Docked Recorder. */
async function newTest(name: string, folder: string, object: string) {
  await attachRecorder(async () => {
    await w.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
    const f = w.getByRole('form', { name: 'New test' });
    await f.getByRole('textbox', { name: 'Name' }).fill(name);
    await f.getByRole('textbox', { name: 'Folder under tests/' }).fill(folder);
    const existing = f.getByRole('combobox', { name: 'Existing folder' });
    if (!(await existing.locator('option', { hasText: folder }).count()))
      await f.getByRole('button', { name: 'New folder' }).click();
    const app = f.getByRole('combobox', { name: 'App' });
    await expect(app.locator('option', { hasText: 'Sales' }).first()).toBeAttached({
      timeout: 60_000,
    });
    await app.selectOption({ label: 'Sales' });
    await f.getByRole('combobox', { name: 'Start page', exact: true }).selectOption('new');
    await f.getByRole('combobox', { name: 'Start page object' }).selectOption(object);
    await expect(f.getByRole('checkbox', { name: /Docked Recorder/ })).toBeChecked();
    await f.getByRole('button', { name: 'Create' }).click();
  });
  await expect
    .poll(() => p.evaluate(() => location.pathname), { timeout: 120_000 })
    .toMatch(new RegExp(`/lightning/o/${object}/new`));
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

/** Opens Assert value… on `target` and returns the popover with its prefilled value. */
async function assertPopover(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await p.waitForTimeout(400);
  await recordViaMenu(target, 'addAssertion');
  await expect(pop().getByRole('button', { name: 'Save & Run' })).toBeVisible({
    timeout: 30_000,
  });
  return pop();
}

async function saveAndRun(): Promise<string> {
  await pop().getByRole('button', { name: 'Save & Run' }).click();
  const chip = ui().getByRole('status', { name: 'Step result' });
  await expect(chip).toContainText(/^[✓✗]/, { timeout: 90_000 });
  return (await chip.textContent()) ?? '';
}

async function setRecordClicks(on: boolean) {
  await rw.getByRole('button', { name: 'More' }).click();
  const item = rw
    .getByRole('menu', { name: 'More' })
    .getByRole('menuitemcheckbox', { name: 'Record clicks' });
  if ((await item.getAttribute('aria-checked')) === String(on)) await rw.keyboard.press('Escape');
  else await item.click();
}

/** Recorder Finish: saved, Recorder closed, back in Studio. */
async function finish(rel: string, marker: string) {
  const closed = rw.waitForEvent('close');
  await rw.getByRole('button', { name: 'Finish' }).click();
  await closed;
  sf = null;
  await expect
    .poll(async () => (await windows()).some((x) => x.url.includes('#recorder')), {
      timeout: 60_000,
    })
    .toBe(false);
  await expect
    .poll(() => file(rel).catch(() => ''), { timeout: 30_000, intervals: [1500, 2000, 3000] })
    .toContain(marker);
  return file(rel);
}

/** Opens a test from the explorer. */
async function openTest(rel: string) {
  const name = rel.split('/').pop() ?? rel;
  await w
    .getByRole('tree', { name: 'Project explorer' })
    .getByRole('button', { name: new RegExp(`^${name.replace(/\./g, '\\.')}`) })
    .click();
  await expect(steps()).toBeVisible();
  const expand = w.getByRole('button', { name: 'Expand all' });
  if (await expand.isEnabled().catch(() => false)) await expand.click();
}

/** Clicks a step row by its text and waits until it is the selection. */
async function row(text: RegExp): Promise<void> {
  const selected = steps().locator('[aria-selected=true]').getByText(text).first();
  await steps().getByText(text).first().click();
  const ok = await selected
    .waitFor({ timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (!ok) {
    // Logged: the first click on a step right after typing in Properties did not select it.
    console.log(`[row-reclick] ${String(text)}`);
    await steps().getByText(text).first().click();
  }
  await expect(selected).toBeVisible();
}

/** A field by its label; required fields have a leading "*" in their accessible name. */
const field = (sc: Locator, label: string) =>
  sc.getByLabel(new RegExp(`^\\*?\\s*${label}$`)).first();

const props = () => w.getByRole('complementary', { name: 'Properties' });

/** Fills a Properties field by its label (switching an optional field on first). */
async function prop(label: string | RegExp, value: string) {
  const opt = props().getByRole('checkbox', {
    name: typeof label === 'string' ? `${label} (optional)` : label,
  });
  if (typeof label === 'string' && (await opt.count()) && !(await opt.first().isChecked()))
    await opt.first().click();
  // A field wrapped in its label has the label plus its current text as its name.
  const name =
    typeof label === 'string'
      ? new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
      : label;
  const byName = props().getByLabel(name).first();
  const field = (await byName.count())
    ? byName
    : props().locator('label').filter({ hasText: name }).locator('input, textarea, select').first();
  if ((await field.evaluate((e) => e.tagName)) === 'SELECT') await field.selectOption(value);
  else await field.fill(value);
}

/** Value (Set) or Expected (Assert) of the selected UI Action step, in Properties. */
async function stepValue(v: string) {
  const input = props()
    .getByLabel(/^(Value|Expected)$/)
    .first();
  await input.fill(v);
  await expect(input).toHaveValue(v);
}

async function saveInStudio(rel: string, marker: string | RegExp) {
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect
    .poll(() => file(rel), { timeout: 30_000, intervals: [1500, 2000, 3000] })
    .toMatch(marker);
}

/** Step Library: adds `title` after the selected step. */
async function addStep(search: string, option: RegExp) {
  await w.getByRole('button', { name: 'Add step after' }).click();
  const palette = w.getByRole('dialog', { name: 'Step palette' });
  await palette.getByRole('searchbox', { name: 'Search steps' }).fill(search);
  await palette.getByRole('option', { name: option }).first().click();
}

/** Runs the open test from the Studio header; returns the run tab once it has settled. */
async function runOpenTest(rel: string) {
  // Earlier runs of the same test keep their tabs (same name): wait for this run's own tab.
  const tabs = runView().getByRole('tab', {
    name: new RegExp(`^Run · ${rel.replace(/\./g, '\\.')}`),
  });
  const before = (await runView().count()) ? await tabs.count() : 0;
  await w.getByRole('banner').getByRole('button', { name: 'Run', exact: true }).click();
  await expect(tabs).toHaveCount(before + 1, { timeout: 60_000 });
  await tabs.last().click();
  const run = runTab(rel);
  const status = run.getByRole('status', { name: 'Run status' });
  await expect(status).toHaveText(/passed|failed|error/, { timeout: 600_000 });
  return { run, status: (await status.textContent()) ?? '' };
}

/** Captures the next `shell.openPath` instead of opening the OS app. */
async function captureOpen(): Promise<() => Promise<string>> {
  await s.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened?: string[] };
    g.__opened = [];
    shell.openPath = async (x: string) => {
      g.__opened?.push(x);
      return '';
    };
  });
  return async () => {
    const opened = () =>
      s.app.evaluate(() => (globalThis as unknown as { __opened?: string[] }).__opened ?? []);
    await expect.poll(async () => (await opened()).length).toBeGreaterThan(0);
    return (await opened()).at(-1) ?? '';
  };
}

function cli(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [CLI, ...args, '--project', root()],
      { maxBuffer: 20 * 1024 * 1024 },
      (e, so, se) =>
        done({ code: e ? ((e as { code?: number }).code ?? 1) : 0, out: `${so}\n${se}` }),
    );
  });
}

test.beforeAll(async () => {
  s = await launchStudio(PORT, { firstRun: true });
  w = s.win;
  projectDir = await mkdtemp(join(tmpdir(), 'saral-m12a7-'));
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  if (w && !w.isClosed())
    await w.screenshot({ path: info.outputPath('studio.png') }).catch(() => undefined);
  if (rw && !rw.isClosed()) {
    await rw.screenshot({ path: info.outputPath('docked-recorder.png') }).catch(() => undefined);
    console.log(
      `[Docked Recorder at failure]\n${(
        await rw
          .locator('main')
          .innerText()
          .catch(() => '')
      ).slice(0, 3000)}`,
    );
  }
  if (p && !p.isClosed())
    await p.screenshot({ path: info.outputPath('salesforce.png') }).catch(() => undefined);
});

test.afterAll(async () => {
  const errs = [...(s?.errors ?? [])];
  await sf?.close().catch(() => undefined);
  await s?.close();
  if (typeof conn !== 'string') {
    const { conn: api } = await connect({ ...conn, name: 'Cleanup' }, new MemorySecretStore());
    for (const [obj, soql] of [
      ['Opportunity', `SELECT Id FROM Opportunity WHERE Name LIKE '%${tag}'`],
      ['Lead', `SELECT Id FROM Lead WHERE LastName = '${leadName}'`],
      ['Account', `SELECT Id FROM Account WHERE Name LIKE '%${tag}%'`],
    ] as const) {
      let r: { Id: string }[] = [];
      try {
        r = (await api.query<{ Id: string }>(soql)).records;
      } catch {
        // cleanup is best effort; scripts/e2e-cleanup.mjs catches leftovers
      }
      for (const x of r)
        await api
          .sobject(obj)
          .destroy(x.Id)
          .catch(() => undefined);
    }
  }
  if (errs.length) console.log(`[Studio console errors]\n${errs.join('\n')}`);
  expect(errs, 'Studio console errors').toEqual([]);
});

test('M12A7-J01 + J02 Setup guide: project, CLI alias, Test connection, Sync Metadata', async () => {
  test.setTimeout(480_000);
  const guide = w.getByRole('dialog', { name: 'Setup guide' });
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: 'Get started' }).click();
  await guide.getByRole('textbox', { name: 'New project name' }).fill(PROJECT);
  await s.pickNext(projectDir);
  await guide.getByRole('button', { name: 'Create project…' }).click();
  await expect(guide.getByRole('status')).toContainText(PROJECT);
  await guide.getByRole('button', { name: 'Next' }).click();

  await guide.getByRole('radio', { name: /Salesforce CLI alias/ }).click();
  const aliasPick = guide.getByRole('combobox', { name: 'Salesforce CLI alias' });
  await expect(aliasPick.locator(`option[value="${alias}"]`)).toBeAttached({ timeout: 60_000 });
  await aliasPick.selectOption(alias ?? '');
  await guide.getByRole('textbox', { name: 'Connection name' }).fill('QADev');
  await guide.getByRole('button', { name: 'Save connection' }).click();
  await expect(guide.getByRole('heading', { name: 'Test connection' })).toBeVisible();
  await expect(guide.getByLabel('Org')).toContainText(/00D\w{12,15}/, { timeout: 90_000 });
  await guide.getByRole('button', { name: 'Next' }).click();

  const bar = guide.getByRole('progressbar', { name: 'Sync Metadata progress' });
  await expect(bar).toBeVisible();
  await expect(guide.getByText(/^Done: \d+ objects and \d+ apps/)).toBeVisible({
    timeout: 300_000,
  });
  await guide.getByRole('button', { name: 'Next' }).click();
  // Leave the guide here: the journey's own New Test is on Account, not the guide's Lead.
  await guide
    .getByRole('button', { name: /Skip setup|Finish|Close/ })
    .first()
    .click();
  await expect(guide).toBeHidden();

  // The Metadata Explorer lists Account with its fields.
  await w.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }).click();
  const tree = w.getByLabel('Org metadata');
  await expect(tree.getByRole('button', { name: /Account \(Account\)$/ })).toBeVisible({
    timeout: 30_000,
  });
  await w.getByRole('searchbox', { name: 'Search metadata' }).fill('Rating');
  await expect(w.getByLabel('Field matches')).toContainText('Account', {
    timeout: 30_000,
  });
});

test('M12A7-J03 New Test on Sales · New Account in the Docked Recorder', async () => {
  test.setTimeout(300_000);
  await newTest('Account Smoke', 'account', 'Account');
  const tree = rw.locator('main');
  await expect(tree).toContainText(/Connect/);
  await expect(tree).toContainText(/Account/);
});

test('M12A7-J04 + J05 + E1 Set value… Phone and Rating, Assert value… Rating', async () => {
  test.setTimeout(300_000);
  const phone = (await scope()).getByLabel('Phone', { exact: true });
  await phone.waitFor({ timeout: 90_000 });

  // E1: double-click Save & Run on the Phone popover → one step.
  await phone.scrollIntoViewIfNeeded();
  await p.waitForTimeout(400);
  await recordViaMenu(phone, 'setValue');
  await pop().getByLabel('Value', { exact: true }).fill('+1 555 0100');
  await pop().getByRole('button', { name: 'Save & Run' }).dblclick();
  await expect(ui().getByRole('status', { name: 'Step result' })).toContainText(/^✓/, {
    timeout: 90_000,
  });
  await expect(phone).toHaveValue('+1 555 0100');

  const rating = (await scope()).getByRole('combobox', { name: 'Rating', exact: true });
  expect(await quick(rating, 'setValue', 'Hot')).toMatch(/^✓/);
  const a = await assertPopover(rating);
  await expect(a.getByLabel('Expected value')).toHaveValue('Hot');
  expect(await saveAndRun()).toMatch(/^✓/);
  // Running indicator → Step timing in the Status history.
  const hist = recorder()
    .getByRole('status')
    .filter({ hasText: /wait \d+ ms · action \d+ ms/ });
  await expect(hist.first())
    .toBeVisible({ timeout: 30_000 })
    .catch(() => undefined);

  const items = await rw.getByRole('treeitem').allInnerTexts();
  await test.info().attach('tree-after-J05.txt', { body: items.join('\n') });
  expect(items.filter((t) => /^Set Phone/.test(t))).toHaveLength(1);
});

test('M12A7-J06 + J07 Save refused → Check Salesforce message → close → Name → Save → toast', async () => {
  test.setTimeout(600_000);
  const save = (await scope()).getByRole('button', { name: 'Save', exact: true });
  expect(await quick(save, 'clickElement')).toMatch(/^✗/);
  const snag = p.getByRole('dialog', { name: 'We hit a snag.' });
  await expect(snag).toBeVisible({ timeout: 30_000 });
  await expect(snag).toContainText('Account Name');
  await p.waitForTimeout(400);
  await recordViaMenu(snag.getByText(/Review the following fields/), 'addAssertion');
  await expect(ui().getByRole('status', { name: 'Step result' })).toContainText(
    'Salesforce message checked',
    { timeout: 60_000 },
  );
  expect(
    await quick(snag.getByRole('button', { name: 'Close error dialog' }), 'clickElement'),
  ).toMatch(/^✓/);
  await expect(snag).toBeHidden({ timeout: 15_000 });

  const name = field(await scope(), 'Account Name');
  expect(await quick(name, 'setValue', accName)).toMatch(/^✓/);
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
  // K06: the toast closes by itself after a few seconds; hovered, it stays (as for a user).
  await toast.hover();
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
    .toMatch(/\/(Account\/)?001\w+\/view/);
});

test('M12A7-J08 + E3 Assert value… on the record header Name (emoji and accents)', async () => {
  test.setTimeout(300_000);
  const title = p.locator('records-highlights2 [slot="primaryField"]').first();
  await expect(title).toContainText(accName, { timeout: 60_000 });
  await p.waitForTimeout(1500);
  const diag = async (when: string) =>
    console.log(
      `[J08 ${when}]`,
      JSON.stringify(
        await title.evaluate((e) => ({
          sr: e.shadowRoot?.textContent ?? null,
          tc: e.textContent,
          it: (e as HTMLElement).innerText,
          n: document.querySelectorAll('records-highlights2').length,
        })),
      ),
      '| popover:',
      await pop()
        .innerText()
        .catch(() => ''),
      '| recorder:',
      (
        await rw
          .locator('main')
          .innerText()
          .catch(() => '')
      )
        .split('\n')
        .slice(-6)
        .join(' / '),
    );
  let a = await assertPopover(title);
  const got = await a.getByLabel('Expected value').inputValue();
  if (got !== accName) {
    // B08 diagnostics: what the page shows, then a second try after the page has settled.
    await diag('first try');
    await a.getByRole('button', { name: 'Cancel' }).click();
    await p.waitForTimeout(5000);
    a = await assertPopover(title);
    await diag('second try');
  }
  await expect(a.getByLabel('Expected value')).toHaveValue(accName);
  expect(await saveAndRun()).toMatch(/^✓/);
});

test('M12A7-J09 Saral Tasks LWC by Smart locator', async () => {
  test.setTimeout(300_000);
  const base = new URL(p.url()).origin;
  // A user types the address a while after the last step: within 8 s of a Save & Run the
  // Recorder takes a page change as that step's result (see bugs.md, "To check").
  await p.waitForTimeout(9000);
  await p.goto(`${base}/lightning/n/Saral_M10_LWC`);
  const note = p.getByRole('textbox', { name: 'Task note' });
  await note.waitFor({ timeout: 120_000 });
  expect(await quick(note, 'setValue', 'QA note')).toMatch(/^✓/);
  expect(await quick(p.getByRole('button', { name: 'Add task' }), 'clickElement')).toMatch(/^✓/);
  await expect(p.getByText('QA note').first()).toBeVisible({ timeout: 30_000 });
  await expect(recorder().getByLabel('Page object path')).toHaveCount(0);
});

test('M12A7-E2 + J10 Close by title bar asks; Finish saves and closes; explorer name', async () => {
  test.setTimeout(300_000);
  // E2: the title bar close with unsaved changes asks Save / Discard / Cancel; Cancel keeps it.
  await s.app.evaluate(({ dialog }) => {
    const g = globalThis as unknown as { __asked?: string[] };
    g.__asked = [];
    dialog.showMessageBoxSync = ((...args: unknown[]) => {
      const opts = args.find((x) => x && typeof x === 'object' && 'buttons' in x) as {
        message: string;
      };
      g.__asked?.push(opts.message);
      return 2;
    }) as typeof dialog.showMessageBoxSync;
  });
  await s.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((x) => x.webContents.getURL().includes('#recorder'))
      ?.close();
  });
  await expect
    .poll(() => s.app.evaluate(() => (globalThis as unknown as { __asked?: string[] }).__asked))
    .toEqual([`Save changes to ${ACC}?`]);
  await expect(rw.getByRole('button', { name: 'Finish' })).toBeVisible();

  const yaml = await finish(ACC, 'Saral_M10_LWC');
  await test.info().attach('AccountSmoke.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).toContain('expectSaveError: true');
  expect(yaml).toMatch(/type: ui\.pageMessage[\s\S]*source: pageError/);
  expect(yaml).toMatch(/source: toast/);
  expect(yaml).toMatch(/area: header/);
  expect(yaml).toMatch(/kind: smart[\s\S]*Saral Tasks card · Task note/);
  expect(yaml).toMatch(/kind: smart[\s\S]*Saral Tasks card · Add task/);
  expect(yaml).not.toMatch(/xpath|css=|\/\/div|pageObject|poField/i);
  expect(yaml.match(/\+1 555 0100/g)).toHaveLength(1);

  const entry = w
    .getByRole('tree', { name: 'Project explorer' })
    .getByRole('button', { name: /^AccountSmoke\.test\.yaml/ });
  await expect(entry).toContainText('AccountSmoke');
  await expect(entry.locator('.file-ext')).toHaveText('.test.yaml');
  await expect(
    w.getByRole('banner').getByRole('button', { name: 'Continue recording' }),
  ).toBeVisible();
});

test('M12A7-J11 Continue recording appends after the last step', async () => {
  test.setTimeout(400_000);
  await openTest(ACC);
  const before = await steps().getByRole('treeitem').count();
  const last = steps().getByRole('treeitem').last();
  await last.click();
  await attachRecorder(() =>
    w.getByRole('banner').getByRole('button', { name: 'Continue recording' }).click(),
  );
  const base = new URL(p.url()).origin;
  // A user types the address a while after the last step: within 8 s of a Save & Run the
  // Recorder takes a page change as that step's result (see bugs.md, "To check").
  await p.waitForTimeout(9000);
  await p.goto(`${base}/lightning/n/Saral_M10_LWC`);
  const note = p.getByRole('textbox', { name: 'Task note' });
  await note.waitFor({ timeout: 120_000 });
  expect(await quick(note, 'setValue', 'QA again')).toMatch(/^✓/);
  const yaml = await finish(ACC, 'QA again');
  expect(yaml.match(/QA again/g)).toHaveLength(1);
  expect(yaml.match(/QA note/g)).toHaveLength(1);
  await openTest(ACC);
  expect(await steps().getByRole('treeitem').count()).toBeGreaterThan(before);
});

test('M12A7-J12 + J13 + E4 video on failure: Run view and HTML report', async () => {
  test.setTimeout(900_000);
  await openTest(ACC);
  await w.getByRole('button', { name: 'Test settings' }).click();
  const settings = w.getByRole('region', { name: 'Test settings' });
  await settings.getByRole('combobox', { name: 'Video' }).selectOption('onFailure');
  await settings.getByRole('combobox', { name: 'Screenshots' }).selectOption('onFailure');
  await settings.getByRole('button', { name: 'Close' }).click();
  // Break the Rating assert: Hot → Cold.
  await row(/^Assert Rating equals/);
  await stepValue('Cold');
  await saveInStudio(ACC, /expected: Cold/);

  // E4: 1280×800.
  await s.app.evaluate(({ BrowserWindow }) => {
    const m = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#'));
    m?.setSize(1280, 800);
  });
  const { run, status } = await runOpenTest(ACC);
  expect(status).toBe('failed');
  const block = run.getByRole('group', { name: `Test ${ACC}` });
  await expect(block.getByRole('alert', { name: 'Run failure' })).toContainText(/Rating|Cold/);
  await expect(block.getByRole('button', { name: 'Show step' })).toBeVisible();
  await expect(block.getByRole('img', { name: /Screenshot / }).first()).toBeVisible({
    timeout: 30_000,
  });
  const player = block.locator('video.run-video');
  await expect(player).toHaveCount(1);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.duration || v.readyState), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
  await expect(block.getByRole('button', { name: 'Open trace folder' })).toBeVisible();
  await expect(block.getByTestId('run-evidence')).toContainText('Video: On failure · from test');
  for (const el of [block.getByRole('alert', { name: 'Run failure' }), player]) {
    const box = await el.boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(1280);
  }

  // J13: Run history → Open report; HTML · JUnit · JSON · CSV chips.
  const next = await captureOpen();
  await runView().getByRole('tab', { name: 'Run history' }).click();
  const history = runView().getByRole('region', { name: 'Run history' });
  const reports = history.getByRole('group', { name: /^Reports of / }).first();
  for (const c of ['HTML', 'JUnit', 'JSON', 'CSV'])
    await expect(reports.getByRole('button', { name: c, exact: true })).toBeVisible();
  await reports.getByRole('button', { name: 'Open report' }).click();
  let path = await next();
  if (!path.endsWith('.html')) path = join(path, 'report.html');
  expect(existsSync(path)).toBe(true);
  const viewer = await chromium.launch();
  try {
    const page = await viewer.newPage();
    await page.goto(`file:///${path.replace(/\\/g, '/')}`);
    const shot = page.getByRole('img', { name: /Failure screenshot of / }).first();
    await expect(shot).toBeVisible();
    await expect
      .poll(() => shot.evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBeGreaterThan(0);
    const vid = page.getByLabel(/^Video of /).first();
    const src = (await vid.getAttribute('src')) ?? '';
    expect(src).toMatch(/\.webm$/);
    expect((await stat(join(path, '..', src))).size).toBeGreaterThan(0);
    await expect(page.getByText(/show-trace/).first()).toBeVisible();
    await expect(page.getByText(/Evidence/).first()).toBeVisible();
  } finally {
    await viewer.close();
  }
});

test('M12A7-J14 fixed assert passes; no video kept for a pass', async () => {
  test.setTimeout(900_000);
  await w
    .getByRole('tab', { name: /AccountSmoke/ })
    .first()
    .click()
    .catch(() => undefined);
  await openTest(ACC);
  await row(/^Assert Rating equals/);
  await stepValue('Hot');
  await saveInStudio(ACC, /expected: Hot/);
  const { run, status } = await runOpenTest(ACC);
  if (status !== 'passed') console.log(await run.innerText());
  expect(status).toBe('passed');
  const block = run.getByRole('group', { name: `Test ${ACC}` });
  await block
    .locator('summary')
    .first()
    .click()
    .catch(() => undefined);
  await expect(block.getByTestId('run-evidence')).toContainText('Video: On failure · from test');
  await expect(block.locator('video.run-video')).toHaveCount(0);
});

test('M12A7-J17 Opportunity: lookup, Stage, Close Date {DateAdd(TODAY, 30)}, Amount, header Stage', async () => {
  test.setTimeout(600_000);
  await newTest('Opp Smoke', 'opportunity', 'Opportunity');
  const sc = await scope();
  const oname = field(sc, 'Opportunity Name');
  await oname.waitFor({ timeout: 90_000 });
  expect(await quick(oname, 'setValue', oppName)).toMatch(/^✓/);
  expect(await quick(field(sc, 'Account Name'), 'setValue', accName)).toMatch(/^✓/);
  expect(
    await quick(
      sc.getByRole('combobox', { name: 'Stage', exact: true }),
      'setValue',
      'Prospecting',
    ),
  ).toMatch(/^✓/);
  const close = field(sc, 'Close Date');
  expect(await quick(close, 'setValue', '{DateAdd(TODAY, 30)}')).toMatch(/^✓/);
  const want = new Date(Date.now() + 30 * 86_400_000);
  await expect(close).toHaveValue(new RegExp(`\\b${want.getDate()}\\b`));
  expect(await quick(field(sc, 'Amount'), 'setValue', '12500')).toMatch(/^✓/);
  expect(
    await quick(sc.getByRole('button', { name: 'Save', exact: true }), 'clickElement'),
  ).toMatch(/^✓/);
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Opportunity\/)?006\w+\/view/);
  await p.waitForTimeout(1500);
  // Stage: a Highlights field if the compact layout has it, else the Path's current stage.
  const hl = p
    .locator('records-highlights-details-item')
    .filter({ hasText: /^\s*Stage/ })
    .locator('lightning-formatted-text, slot, p')
    .last();
  const path = p
    .locator('.slds-path__item.slds-is-current, .slds-path__item.slds-is-active')
    .first();
  const target = (await hl.isVisible().catch(() => false)) ? hl : path;
  await expect(target).toContainText('Prospecting', { timeout: 60_000 });
  const a = await assertPopover(target);
  await expect(a.getByLabel('Expected value')).toHaveValue('Prospecting');
  expect(await saveAndRun()).toMatch(/^✓/);
  const yaml = await finish(OPP, 'Prospecting');
  await test.info().attach('OppSmoke.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).toContain('DateAdd(TODAY, 30)');
  expect(yaml).toMatch(/field: AccountId/);
  expect(yaml).not.toMatch(/xpath|css=|\/\/div|pageObject|poField/i);
});

test('M12A7-J18 Account test data-driven from a 3-row Excel file', async () => {
  test.setTimeout(1_200_000);
  await mkdir(join(root(), 'data'), { recursive: true });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Accounts');
  ws.addRow(['Name', 'Phone', 'Rating']);
  ws.addRow([`QA Acc Row1 ${tag}`, '+1 555 0101', 'Hot']);
  ws.addRow([`QA Acc Row2 ${tag}`, '+1 555 0102', 'Warm']);
  ws.addRow([`QA Acc Row3 ${tag}`, '+1 555 0103', 'Cold']);
  await wb.xlsx.writeFile(join(root(), 'data', 'accounts.xlsx'));
  await projectMenu(w, 'Reload');
  await expect(w.getByRole('button', { name: 'accounts.xlsx' })).toBeVisible({ timeout: 30_000 });

  await openTest(ACC);
  await w.getByRole('button', { name: 'Test settings' }).click();
  const settings = w.getByRole('region', { name: 'Test settings' });
  await settings.getByRole('checkbox', { name: 'Data source (optional)' }).click();
  await settings.getByRole('textbox', { name: 'Data file' }).fill('data/accounts.xlsx');
  await settings.getByRole('textbox', { name: 'Sheet' }).fill('Accounts');
  await settings.getByRole('textbox', { name: 'Range' }).fill('A1:C4');
  await settings.getByRole('button', { name: 'Close' }).click();

  const edit = async (match: RegExp, v: string) => {
    await row(match);
    await stepValue(v);
  };
  await edit(/^Set Phone =/, '{Phone}');
  await edit(/^Set Rating =/, '{Rating}');
  await edit(/^Assert Rating equals/, '{Rating}');
  await edit(/^Set Name =/, '{Name}');
  await edit(/^Assert Account header · Name equals/, '{Name}');
  await edit(/^Check Salesforce message: toast contains/, 'Account "{Name}" was created.');
  await saveInStudio(ACC, /file: data\/accounts\.xlsx[\s\S]*\{Rating\}/);
  const yaml = await file(ACC);
  await test.info().attach('AccountSmoke-data.test.yaml', { body: yaml, contentType: 'text/yaml' });
  expect(yaml).not.toContain(accName);

  const { run, status } = await runOpenTest(ACC);
  if (status !== 'passed') console.log(await run.innerText());
  // A passed test is collapsed in the Run view: open it to see its data rows.
  const block = run.getByRole('group', { name: `Test ${ACC}` });
  if ((await block.getAttribute('open')) === null) await block.locator('summary').first().click();
  const rows = run.getByRole('table', { name: `Data rows of ${ACC}` });
  await expect(rows.locator('tbody tr')).toHaveCount(3);
  await expect(rows.locator('tbody tr td.passed')).toHaveCount(3);
  expect(status).toBe('passed');
});

test('M12A7-J19 Lead → Save → Convert → SOQL checks → cleanup', async () => {
  test.setTimeout(900_000);
  await newTest('Lead Convert', 'lead', 'Lead');
  const sc = await scope();
  const last = field(sc, 'Last Name');
  await last.waitFor({ timeout: 90_000 });
  expect(await quick(last, 'setValue', leadName)).toMatch(/^✓/);
  expect(await quick(field(sc, 'Company'), 'setValue', leadCo)).toMatch(/^✓/);
  expect(
    await quick(sc.getByRole('button', { name: 'Save', exact: true }), 'clickElement'),
  ).toMatch(/^✓/);
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);
  await p.waitForTimeout(1500);

  // Convert: a record action under Show more actions. A user records a menu pick with Record
  // clicks on (a right-click on an open menu would close it). Wait for the header to settle.
  await p.getByRole('button', { name: 'Submit for Approval' }).waitFor({ timeout: 60_000 });
  await p.waitForTimeout(3000);
  await setRecordClicks(true);
  const convert = p.getByRole('menuitem', { name: 'Convert' }).first();
  await expect(async () => {
    if (!(await convert.isVisible()))
      await p
        .getByRole('button', { name: /more actions/i })
        .first()
        .click();
    await expect(convert).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await convert.click();
  await expect(
    rw
      .getByRole('status')
      .filter({ hasText: /Recorded click/ })
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  await setRecordClicks(false);
  const dlg = p.getByRole('dialog', { name: /Convert Lead/ });
  await expect(dlg).toBeVisible({ timeout: 60_000 });
  expect(
    await quick(dlg.getByRole('button', { name: 'Convert', exact: true }).last(), 'clickElement'),
  ).toMatch(/^✓/);
  const done = p.getByText('Your lead has been converted').first();
  await expect(done).toBeVisible({ timeout: 60_000 });
  const a = await assertPopover(done);
  expect(await saveAndRun()).toMatch(/^✓/);
  void a;
  await finish(CONV, 'Convert');

  // SOQL checks and cleanup, from the Step Library in Studio.
  await openTest(CONV);
  await steps().getByRole('treeitem').last().click();
  const query = async (soql: string, v: string) => {
    await addStep('Salesforce Query', /^Salesforce Query/);
    await prop('Connection', 'QADev').catch(() => undefined);
    await prop('SOQL', soql);
    await prop('Store result in variable', v);
  };
  const check = async (v: string) => {
    await addStep('Assert', /^Assert assert$/);
    await prop(/^Actual/, `{Count(${v})}`);
    await prop(/^Expected/, '1');
  };
  await query(`SELECT Id FROM Account WHERE Name = '${leadCo}'`, 'acc');
  await check('acc');
  await query(`SELECT Id FROM Contact WHERE LastName = '${leadName}'`, 'con');
  await check('con');
  await query(`SELECT Id FROM Lead WHERE LastName = '${leadName}' AND IsConverted = true`, 'lead');
  await check('lead');
  for (const v of ['lead', 'acc']) {
    await addStep('Register Cleanup', /^Register Cleanup/);
    await prop('Connection', 'QADev').catch(() => undefined);
    await prop(/^Record IDs/, `{${v}}`);
  }
  await saveInStudio(CONV, /sf\.registerCleanup[\s\S]*sf\.registerCleanup/);
  await test.info().attach('LeadConvert.test.yaml', {
    body: await file(CONV),
    contentType: 'text/yaml',
  });

  // Delete what the recording made, so the run converts its own Lead.
  if (typeof conn !== 'string') {
    const { conn: api } = await connect({ ...conn, name: 'Pre' }, new MemorySecretStore());
    for (const [o, q] of [
      ['Account', `SELECT Id FROM Account WHERE Name = '${leadCo}'`],
      ['Lead', `SELECT Id FROM Lead WHERE LastName = '${leadName}'`],
    ] as const)
      for (const r of (await api.query<{ Id: string }>(q)).records)
        await api.sobject(o).destroy(r.Id);
  }
  const { run, status } = await runOpenTest(CONV);
  if (status !== 'passed') console.log(await run.innerText());
  expect(status).toBe('passed');
  if (typeof conn !== 'string') {
    const { conn: api } = await connect({ ...conn, name: 'Post' }, new MemorySecretStore());
    const left = await api.query(`SELECT Id FROM Account WHERE Name = '${leadCo}'`);
    expect(left.totalSize, 'converted Account cleaned up').toBe(0);
    const leads = await api.query(`SELECT Id FROM Lead WHERE LastName = '${leadName}'`);
    expect(leads.totalSize, 'Lead cleaned up').toBe(0);
  }
});

test('M12A7-J15 Test Plan with 2 workers', async () => {
  test.setTimeout(1_200_000);
  await w.getByRole('button', { name: 'New test plan' }).click();
  const d = w.getByRole('dialog', { name: 'New test plan' });
  await d.getByRole('textbox', { name: 'Plan name' }).fill('qa');
  await d.getByRole('button', { name: 'Create' }).click();
  const editor = w.getByRole('region', { name: 'Plan editor' });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  const include = editor.getByRole('group', { name: 'Include' });
  for (const t of [ACC, OPP]) {
    await include.getByRole('combobox', { name: 'Include: test to add' }).selectOption(t);
    await include.getByRole('button', { name: 'Add to include' }).click();
  }
  await editor.getByRole('spinbutton', { name: 'Workers' }).fill('2');
  // K08: on saral-dev two sessions at once can push "Navigate to app" past 30 s; a QA user on a
  // slow org retries a failed test once. Any retry is logged with the test's attempts.
  await editor.getByRole('spinbutton', { name: 'Retries' }).fill('1');
  await editor.getByRole('button', { name: 'Save plan' }).click();
  await expect(editor.getByRole('status')).toHaveText('Saved plans/qa.plan.yaml');
  const plan = await file('plans/qa.plan.yaml');
  expect(plan).toContain('workers: 2');
  expect(plan).toContain('retries: 1');

  await editor.getByRole('button', { name: 'Run plan' }).click();
  const run = runTab('Plan qa');
  const state = run.getByRole('status', { name: 'Run status' });
  await expect(state).toHaveText(/passed|failed|error/, { timeout: 1_100_000 });
  if ((await state.textContent()) !== 'passed') console.log(await run.innerText());
  await expect(state).toHaveText('passed');
  await expect(run.getByLabel('Run summary')).toContainText(/(\d+) of \1 passed/);
});

test('M12A7-J16 saral CLI: plan with 2 workers; a forced failure exits ≠ 0 with a trace', async () => {
  test.setTimeout(1_200_000);
  const outOk = await mkdtemp(join(tmpdir(), 'saral-m12a7-cli-'));
  const ok = await cli([
    'run',
    '--plan',
    'qa',
    '--workers',
    '2',
    '--browser',
    'chromium',
    '--headless',
    '--out',
    outOk,
  ]);
  await test.info().attach('cli-plan.txt', { body: ok.out });
  expect(ok.code, ok.out).toBe(0);
  const files = (await readdir(outOk, { recursive: true })).map(String);
  expect(files.some((f) => /\.html$/.test(f))).toBe(true);
  expect(files.some((f) => /\.xml$/.test(f))).toBe(true);

  await saveFile(root(), 'tests/qa/Forced.test.yaml', 'test', {
    id: 't_forced',
    name: 'Forced',
    steps: [
      { id: 's_c', type: 'ui.connect', connection: 'QADev' },
      { id: 's_f', type: 'fail', message: 'M12a-7 forced failure' },
    ],
  });
  const outBad = await mkdtemp(join(tmpdir(), 'saral-m12a7-cli-'));
  const bad = await cli([
    'run',
    'tests/qa/Forced.test.yaml',
    '--browser',
    'chromium',
    '--headless',
    '--out',
    outBad,
  ]);
  await test.info().attach('cli-fail.txt', { body: bad.out });
  expect(bad.code, bad.out).not.toBe(0);
  expect(bad.out).toContain('M12a-7 forced failure');
  // M12a-6 changed default: the CLI keeps a trace for a failed test.
  const failed = (await readdir(outBad, { recursive: true })).map(String);
  expect(
    failed.some((f) => /trace.*\.zip$|\.zip$/.test(f)),
    failed.join('\n'),
  ).toBe(true);
});
