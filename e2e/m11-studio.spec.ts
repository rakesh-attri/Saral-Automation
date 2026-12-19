import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { saveFile } from '@saral/model/node';
import { recordViaMenu } from '@saral/recorder';
import { launchStudio, recordPanel, type Studio } from './studio/studio';

/**
 * M11 in Studio (Electron):
 * 1. Plan editor: open the sample's regression plan, change workers, save, Run plan against the
 *    Dev org (sf CLI alias), both tests pass, the Consolidated report links show.
 * 2. Saral Recorder on a web page with no connection (a local page): record one click into a
 *    new test through a page-object element.
 */
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const headless = process.env['SARAL_E2E_HEADED'] !== '1';

test.describe.configure({ mode: 'serial' });
test.skip(
  process.env['SARAL_BROWSER'] === 'firefox',
  'The Debug port is Chromium-only; Studio e2e runs on chromium',
);

let s: Studio;
let root = '';
let site: Server;
let siteUrl = '';
let rec: Browser | undefined;

test.beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'saral-m11-studio-'));
  await cp('fixtures/sample-project', root, {
    recursive: true,
    filter: (src) => !/[\\/]results([\\/]|$)/.test(src),
  });
  if (alias)
    await saveFile(root, 'connections/AdminDev.yaml', 'connection', {
      name: 'AdminDev',
      auth: 'sfCli',
      alias,
    });
  site = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      '<!doctype html><title>Web page</title><h1>Orders</h1>' +
        '<button id="place" onclick="document.title=\'Placed\'">Place order</button>',
    );
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/orders`;
  s = await launchStudio();
  await s.pickNext(root);
  await s.win.getByRole('button', { name: 'Open folder…' }).click();
  await expect(s.win.getByRole('tree', { name: 'Project explorer' })).toBeVisible();
});

test.afterAll(async () => {
  const errs = s?.errors ?? [];
  await rec?.close().catch(() => undefined);
  await s?.close();
  await new Promise((r) => site?.close(r));
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
  expect(errs, 'Studio console errors').toEqual([]);
});

test('M11 Plan editor: change workers, save, Run plan, Consolidated report', async () => {
  test.skip(!alias, 'Run plan needs SARAL_SF_CLI_ALIAS (the Dev org)');
  test.setTimeout(900_000);
  const w = s.win;
  await w.getByRole('button', { name: 'regression.plan.yaml' }).click();
  const editor = w.getByRole('region', { name: 'Plan editor' });
  const workers = editor.getByRole('spinbutton', { name: 'Workers' });
  await expect(workers).toHaveValue('2');
  await workers.fill('1');
  await workers.fill('2');
  await editor
    .getByRole('combobox', { name: 'Headless' })
    .selectOption(headless ? 'true' : 'false');
  await expect(editor.getByText('Test Plan regression ●')).toBeVisible();
  await editor.getByRole('button', { name: 'Save plan' }).click();
  await expect(editor.getByRole('status')).toHaveText('Saved plans/regression.plan.yaml');
  const yaml = await readFile(join(root, 'plans', 'regression.plan.yaml'), 'utf8');
  expect(yaml).toContain('workers: 2');
  expect(yaml).toContain(`headless: ${headless}`);

  await editor.getByRole('button', { name: 'Run plan' }).click();
  const run = w.getByRole('tabpanel', { name: 'Run Plan regression' });
  await expect(run).toBeVisible({ timeout: 30_000 });
  const state = run.getByRole('status', { name: 'Run status' });
  await expect(state).toHaveText(/passed|failed|error/, { timeout: 840_000 });
  if ((await state.textContent()) !== 'passed')
    console.log('run plan:', await run.textContent().catch(() => ''));
  await expect(state).toHaveText('passed');
  await expect(run.getByLabel('Run summary')).toContainText('2 of 2 passed');
  await expect(run.getByLabel(/Test Leads · tests\/lead\/CreateLead\.test\.yaml/)).toBeVisible();
  await expect(run.getByLabel(/Test Leads · tests\/lead\/LeadRowsApi\.test\.yaml/)).toBeVisible();
  const report = run.getByLabel('Consolidated report');
  await expect(report).toBeVisible();
  await expect(report.getByRole('button', { name: 'HTML' })).toBeVisible();
  await expect(report.getByRole('button', { name: 'JUnit' })).toBeVisible();
  const html = await report.getByRole('button', { name: 'HTML' }).getAttribute('title');
  expect(html).toMatch(/results[\\/]plans[\\/]regression-.*report\.html$/);
  expect(await readFile(html ?? '', 'utf8')).toContain('regression');
});

test('M11 Saral Recorder on a web page without a connection records a click', async () => {
  test.setTimeout(240_000);
  const w = s.win;
  await w.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
  const f = w.getByRole('form', { name: 'New test' });
  await f.getByRole('textbox', { name: 'Name' }).fill('Place Order');
  await f.getByRole('textbox', { name: 'Folder under tests/' }).fill('web');
  await f.getByRole('combobox', { name: 'Connection' }).selectOption('');
  const launch = f.getByRole('checkbox', { name: 'Launch Saral Recorder' });
  if (await launch.isEnabled().catch(() => false)) await launch.uncheck();
  await f.getByRole('button', { name: 'Create' }).click();
  await expect(w.getByRole('heading', { name: 'Place Order' })).toBeVisible();

  const rp = await recordPanel(w);
  await rp.getByRole('textbox', { name: 'Web address to record' }).fill(siteUrl);
  await rp.getByRole('button', { name: 'Record web page' }).click();
  const recorder = w.getByRole('complementary', { name: 'Saral Recorder' });
  await expect(recorder.getByText(/Saral Recorder is running on/)).toBeVisible({
    timeout: 120_000,
  });
  rec = await chromium.connectOverCDP(`http://127.0.0.1:${s.debugPort}`);
  await expect
    .poll(
      () =>
        rec
          ?.contexts()
          .flatMap((c) => c.pages())
          .some((x) => x.url().startsWith(siteUrl)) ?? false,
      { timeout: 60_000 },
    )
    .toBe(true);
  const p = rec
    .contexts()
    .flatMap((c) => c.pages())
    .find((x) => x.url().startsWith(siteUrl)) as Page;

  await recordViaMenu(p.locator('#place'));
  const form = recorder.getByRole('form', { name: 'New step' });
  const po = form.getByRole('group', { name: 'New page-object element' });
  await expect(po).toBeVisible({ timeout: 30_000 });
  await po.getByLabel('Element name').fill('placeOrder');
  await po.getByRole('button', { name: 'Save to page object' }).click();
  await expect(form.getByText(/pageobjects\/.*\.po\.yaml/).first()).toBeVisible({
    timeout: 15_000,
  });
  await form.getByRole('button', { name: 'Save & Run' }).click();
  await expect(recorder.getByRole('status').last()).toContainText(/^Done/, { timeout: 60_000 });
  await expect(p).toHaveTitle('Placed');
  await w
    .getByRole('toolbar', { name: 'Step actions' })
    .getByRole('button', { name: 'Save' })
    .click();
  const file = join(root, 'tests', 'web', 'PlaceOrder.test.yaml');
  // Save writes the file asynchronously: wait until the recorded step is on disk.
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 15_000 }).toContain('connection: Web');
  const yaml = await readFile(file, 'utf8');
  expect(yaml).toContain('kind: poField');
  expect(yaml).toContain('element: placeOrder');
  // No connection file was written for the web session.
  await expect(readFile(join(root, 'connections', 'Web.yaml'), 'utf8')).rejects.toThrow();
});
