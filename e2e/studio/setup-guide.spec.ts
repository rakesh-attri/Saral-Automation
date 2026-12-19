import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { connectionFromEnv } from '../env';
import { launchStudio, type Studio } from './studio';

/**
 * M12a-4 Setup guide against saral-dev: a first run goes Welcome → project → Salesforce CLI
 * alias → Test connection → Sync Metadata → Record your first test, and the New Test dialog
 * opens filled in (Sales app, Lead New) and launches the Saral Recorder on New Lead. Then the
 * guide reopens from the Help menu and the native Help menu opens Keyboard shortcuts.
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];

test.describe.configure({ mode: 'serial' });
test.skip(typeof conn === 'string' || !alias, 'The Setup guide flow needs SARAL_SF_CLI_ALIAS');
test.skip(process.env['SARAL_BROWSER'] === 'firefox', 'The Debug port is Chromium-only');

let s: Studio;
let w: Page;
let sf: Browser | undefined;
let projectDir = '';

test.beforeAll(async () => {
  s = await launchStudio(9337, { firstRun: true });
  w = s.win;
  projectDir = await mkdtemp(join(tmpdir(), 'saral-setup-guide-'));
});

test.afterAll(async () => {
  const errs = [...(s?.errors ?? [])];
  await sf?.close().catch(() => undefined);
  await s?.close();
  expect(errs, 'Studio console errors').toEqual([]);
});

test('M12A4-F00 Setup guide: first run to Record your first test', async () => {
  test.setTimeout(420_000);
  const guide = w.getByRole('dialog', { name: 'Setup guide' });
  await expect(guide).toBeVisible();
  await expect(guide.getByLabel('Setup progress')).toHaveText('Step 1 of 6');
  await guide.getByRole('button', { name: 'Get started' }).click();

  // Project.
  await guide.getByRole('textbox', { name: 'New project name' }).fill('Guide Project');
  await s.pickNext(projectDir);
  await guide.getByRole('button', { name: 'Create project…' }).click();
  await expect(guide.getByRole('status')).toContainText('Guide Project');
  await guide.getByRole('button', { name: 'Next' }).click();

  // Connect to Salesforce: the CLI alias.
  await expect(guide.getByRole('heading', { name: 'Connect to Salesforce' })).toBeVisible();
  await guide.getByRole('radio', { name: /Salesforce CLI alias/ }).click();
  const aliasPick = guide.getByRole('combobox', { name: 'Salesforce CLI alias' });
  await expect(aliasPick.locator(`option[value="${alias}"]`)).toBeAttached({ timeout: 60_000 });
  await aliasPick.selectOption(alias ?? '');
  await guide.getByRole('textbox', { name: 'Connection name' }).fill('GuideDev');
  await guide.getByRole('button', { name: 'Save connection' }).click();

  // Test connection.
  await expect(guide.getByRole('heading', { name: 'Test connection' })).toBeVisible();
  await expect(guide.getByLabel('Org')).toContainText('API version', { timeout: 90_000 });
  const saved = await readFile(
    join(projectDir, 'Guide Project', 'connections', 'GuideDev.yaml'),
    'utf8',
  );
  expect(saved).toContain('auth: sfCli');
  await guide.getByRole('button', { name: 'Next' }).click();

  // Sync Metadata with a progress bar that reaches the end.
  const bar = guide.getByRole('progressbar', { name: 'Sync Metadata progress' });
  await expect(bar).toBeVisible();
  await expect(guide.getByText(/^Done: 5 objects and \d+ apps/)).toBeVisible({
    timeout: 240_000,
  });
  expect(await bar.getAttribute('value')).toBe(await bar.getAttribute('max'));
  await guide.getByRole('button', { name: 'Next' }).click();

  // Record your first test: New Test filled in.
  await guide.getByRole('button', { name: 'Record your first test' }).click();
  await expect(guide).toBeHidden();
  const f = w.getByRole('form', { name: 'New test' });
  await expect(f.getByRole('textbox', { name: 'Name' })).toHaveValue('My first test');
  await expect(f.getByRole('textbox', { name: 'Folder under tests/' })).toHaveValue('lead');
  await expect(f.getByRole('combobox', { name: 'Connection' })).toHaveValue('GuideDev');
  await expect(f.getByRole('combobox', { name: 'App' })).toHaveValue(
    /^(standard__)?LightningSales$/,
    {
      timeout: 60_000,
    },
  );
  await expect(f.getByRole('combobox', { name: 'Start page', exact: true })).toHaveValue('new');
  await expect(f.getByRole('combobox', { name: 'Start page object' })).toHaveValue('Lead');

  const docked = s.app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 180_000,
  });
  await f.getByRole('button', { name: 'Create' }).click();
  const rw = await docked;
  await expect(
    rw
      .getByRole('complementary', { name: 'Saral Recorder' })
      .getByText(/Saral Recorder is running on/),
  ).toBeVisible({ timeout: 180_000 });
  sf = await chromium.connectOverCDP(`http://127.0.0.1:${s.debugPort}`);
  await expect
    .poll(() => sf?.contexts()[0]?.pages().length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  const p = sf.contexts()[0]?.pages()[0];
  if (!p) throw new Error('no Saral Recorder page');
  await expect
    .poll(() => p.evaluate(() => location.pathname), { timeout: 120_000 })
    .toMatch(/\/lightning\/o\/Lead\/new/);
  // The guide is not shown again.
  const settings = await s.app.evaluate(async ({ app }) => app.getPath('userData'));
  const ui = JSON.parse(await readFile(join(settings, 'ui-settings.json'), 'utf8')) as {
    onboarding?: { status: string };
  };
  expect(ui.onboarding?.status).toBe('done');
});

test('M12A4-F01 Help menu reopens the Setup guide; native Help opens Keyboard shortcuts', async () => {
  await w.bringToFront();
  await w.getByRole('banner').getByRole('button', { name: 'Help menu' }).click();
  await w
    .getByRole('menu', { name: 'Help menu' })
    .getByRole('menuitem', { name: 'Setup guide…' })
    .click();
  const guide = w.getByRole('dialog', { name: 'Setup guide' });
  // A project is open: the guide starts at Connect, with the saved connection.
  await expect(guide.getByRole('heading', { name: 'Connect to Salesforce' })).toBeVisible();
  await expect(guide.getByRole('button', { name: 'Use GuideDev' })).toBeVisible();
  await guide.getByRole('button', { name: 'Skip setup' }).click();
  await expect(guide).toBeHidden();

  await s.app.evaluate(({ Menu }) => {
    const help = Menu.getApplicationMenu()?.items.find((i) => i.role === 'help');
    help?.submenu?.items.find((i) => i.label === 'Keyboard shortcuts')?.click();
  });
  const dlg = w.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('Ctrl+S', { exact: true })).toBeVisible();
  await dlg.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dlg).toBeHidden();
});
