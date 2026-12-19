import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';
import { loadFile, saveFile } from '@saral/model/node';
import { launchStudio, projectMenu, type Studio } from './studio/studio';

/**
 * M12a-6 Evidence in Studio (Electron) against the Dev org (sf CLI alias):
 * - TEST: video + screenshots on failure set in Test settings → a failing test → the Run view
 *   plays the video and shows the failure screenshot; the HTML report embeds both;
 * - PLAN: project video off (Project menu → Evidence…), plan video always (Plan editor) → the
 *   plan's passing test keeps its video (the plan wins over the project);
 * - FINISH: the Docked Recorder's Finish saves and closes; Close with unsaved changes asks
 *   Save / Discard / Cancel and Cancel keeps it open.
 */
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const headless = process.env['SARAL_E2E_HEADED'] !== '1';
const BROKEN = 'tests/m12a6/Broken.test.yaml';
const PASSING = 'tests/m12a6/Passing.test.yaml';
const PLAN = 'plans/evidence.plan.yaml';
const PORT = 9351;

test.describe.configure({ mode: 'serial' });
test.skip(!alias, 'M12a-6 Evidence runs need SARAL_SF_CLI_ALIAS (the Dev org)');
test.skip(
  process.env['SARAL_BROWSER'] === 'firefox',
  'The Debug port is Chromium-only; Studio e2e runs on chromium',
);

let s: Studio;
let w: Page;
let root = '';

const connect = { id: 's_c', type: 'ui.connect', connection: 'AdminDev' };

test.beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'saral-m12a6-'));
  await cp('fixtures/sample-project', root, {
    recursive: true,
    filter: (src) => !/[\\/]results([\\/]|$)/.test(src),
  });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', {
    name: 'AdminDev',
    auth: 'sfCli',
    alias: alias ?? '',
  });
  const project = await loadFile(root, 'saral.project.yaml', 'project');
  project.browser = { ...project.browser, headless };
  await saveFile(root, 'saral.project.yaml', 'project', project);
  await saveFile(root, BROKEN, 'test', {
    id: 't_m12a6b',
    name: 'Broken',
    steps: [connect, { id: 's_f', type: 'fail', message: 'M12a-6 planned failure' }],
  });
  await saveFile(root, PASSING, 'test', { id: 't_m12a6p', name: 'Passing', steps: [connect] });
  await saveFile(root, PLAN, 'plan', { name: 'evidence', include: [PASSING] });
  s = await launchStudio(PORT);
  w = s.win;
  await s.pickNext(root);
  await w.getByRole('button', { name: 'Open folder…' }).click();
  await expect(w.getByRole('tree', { name: 'Project explorer' })).toBeVisible();
});

test.afterAll(async () => {
  const errs = s?.errors ?? [];
  await s?.close();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
  expect(errs, 'Studio console errors').toEqual([]);
});

/** Captures the next `shell.openPath` (Open HTML report) instead of opening the OS app. */
async function captureOpen(): Promise<() => Promise<string>> {
  await s.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened?: string };
    delete g.__opened;
    shell.openPath = async (p: string) => {
      g.__opened = p;
      return '';
    };
  });
  const opened = () =>
    s.app.evaluate(() => (globalThis as unknown as { __opened?: string }).__opened ?? '');
  return async () => {
    await expect.poll(opened).toMatch(/report\.html$/);
    return opened();
  };
}

const passingFile = () =>
  w
    .getByRole('tree', { name: 'Project explorer' })
    .getByRole('button', { name: /^Passing\.test\.yaml/ });
const runTab = (title: string) => w.getByRole('tabpanel', { name: `Run ${title}` });

test('M12A6-TEST video and screenshots on failure from Test settings, in the Run view and report', async () => {
  test.setTimeout(600_000);
  // The explorer shows the test without .test.yaml.
  const file = w.getByRole('button', { name: 'Broken.test.yaml', exact: true });
  await expect(file).toContainText('Broken');
  await expect(file.locator('.file-ext')).toHaveText('.test.yaml');
  await file.click();
  await w.getByRole('button', { name: 'Test settings' }).click();
  const settings = w.getByRole('region', { name: 'Test settings' });
  const video = settings.getByRole('combobox', { name: 'Video' });
  await expect(video.locator('option').first()).toHaveText('Inherit (Off · default)');
  await video.selectOption('onFailure');
  await settings.getByRole('combobox', { name: 'Screenshots' }).selectOption('onFailure');
  await settings.getByRole('button', { name: 'Close' }).click();
  await w
    .getByRole('article', { name: 'Test editor' })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect
    .poll(async () => (await readFile(join(root, BROKEN), 'utf8')).replace(/\r/g, ''))
    .toMatch(/evidence:\n\s+screenshots: onFailure\n\s+video: onFailure/);

  await w.getByRole('banner').getByRole('button', { name: 'Run', exact: true }).click();
  const run = runTab(BROKEN);
  const status = run.getByRole('status', { name: 'Run status' });
  await expect(status).toHaveText(/passed|failed|error/, { timeout: 540_000 });
  await expect(status).toHaveText('failed');
  const block = run.getByRole('group', { name: `Test ${BROKEN}` });
  await expect(block.getByRole('alert', { name: 'Run failure' })).toContainText(
    'M12a-6 planned failure',
  );
  // The failure screenshot shows at once; the video plays from saral-media:.
  await expect(block.getByRole('img', { name: /Screenshot / })).toBeVisible({ timeout: 30_000 });
  const player = block.locator('video.run-video');
  await expect(player).toHaveCount(1);
  await expect(player).toHaveAttribute('src', /^saral-media:\/\/v\//);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await expect(block.getByTestId('run-evidence')).toContainText('Video: On failure · from test');
  await expect(block.getByTestId('run-evidence')).toContainText(
    'Screenshots: On failure · from test',
  );

  const reportPath = await captureOpen();
  await run.getByRole('button', { name: 'Open HTML report' }).click();
  const path = await reportPath();
  const viewer = await chromium.launch();
  try {
    const page = await viewer.newPage();
    await page.goto(`file:///${path.replace(/\\/g, '/')}`);
    const shot = page.getByRole('img', { name: 'Failure screenshot of Broken' });
    await expect(shot).toBeVisible();
    await expect
      .poll(() => shot.evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBeGreaterThan(0);
    const vid = page.getByLabel('Video of Broken');
    await expect(vid).toHaveCount(1);
    const src = await vid.getAttribute('src');
    expect(src).toMatch(/\.webm$/);
    expect((await stat(join(path, '..', src ?? ''))).size).toBeGreaterThan(0);
  } finally {
    await viewer.close();
  }
});

test('M12A6-PLAN a plan Evidence override wins over the project default', async () => {
  test.setTimeout(600_000);
  await projectMenu(w, 'Evidence…');
  const dlg = w.getByRole('dialog', { name: 'Project evidence' });
  await dlg.getByRole('combobox', { name: 'Video' }).selectOption('off');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg.getByRole('status')).toHaveText('Evidence saved');
  await dlg.getByRole('button', { name: 'Close' }).click();
  expect((await loadFile(root, 'saral.project.yaml', 'project')).evidence).toEqual({
    video: 'off',
  });

  await w.getByRole('button', { name: 'evidence.plan.yaml' }).click();
  const editor = w.getByRole('region', { name: 'Plan editor' });
  const fs = editor.getByRole('group', { name: 'Evidence' });
  const video = fs.getByRole('combobox', { name: 'Video' });
  await expect(video.locator('option').first()).toHaveText('Inherit (Off · from project)');
  await video.selectOption('always');
  await editor.getByRole('button', { name: 'Save plan' }).click();
  await expect(editor.getByRole('status')).toHaveText(`Saved ${PLAN}`);
  expect(await readFile(join(root, PLAN), 'utf8')).toMatch(/evidence:\s+video: always/);

  await editor.getByRole('button', { name: 'Run plan' }).click();
  const run = runTab('Plan evidence');
  const status = run.getByRole('status', { name: 'Run status' });
  await expect(status).toHaveText(/passed|failed|error/, { timeout: 540_000 });
  await expect(status).toHaveText('passed');
  const block = run.getByRole('group', { name: /Test .*Passing\.test\.yaml/ });
  await block.locator('summary').click();
  await expect(block.getByTestId('run-evidence')).toContainText('Video: Always · from plan');
  await expect(block.locator('video.run-video')).toHaveCount(1);
});

test('M12A6-FINISH the Recorder Finish saves and closes; Close with unsaved changes asks', async () => {
  test.setTimeout(400_000);
  await passingFile().click();
  const docked = s.app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 180_000,
  });
  await w.getByRole('banner').getByRole('button', { name: 'Continue recording' }).click();
  const rw = await docked;
  await expect(rw.getByRole('button', { name: 'Finish' })).toBeVisible({ timeout: 180_000 });

  // An unsaved change in Studio: the test's description.
  await w.getByRole('button', { name: 'Test settings' }).click();
  const settings = w.getByRole('region', { name: 'Test settings' });
  await settings.getByRole('textbox', { name: /Description/ }).fill('M12a-6 finish');
  await settings.getByRole('button', { name: 'Close' }).click();
  await expect(passingFile()).toContainText('●');

  // Close Saral Recorder → Save / Discard / Cancel: Cancel keeps the Recorder open.
  await s.app.evaluate(({ dialog }) => {
    const g = globalThis as unknown as { __asked?: string[] };
    g.__asked = [];
    dialog.showMessageBoxSync = ((...args: unknown[]) => {
      const opts = args.find((a) => a && typeof a === 'object' && 'buttons' in a) as {
        message: string;
      };
      g.__asked?.push(opts.message);
      return 2;
    }) as typeof dialog.showMessageBoxSync;
  });
  await rw.getByRole('button', { name: 'More' }).click();
  await rw.getByRole('menuitem', { name: 'Close Saral Recorder' }).click();
  await expect
    .poll(() => s.app.evaluate(() => (globalThis as unknown as { __asked?: string[] }).__asked))
    .toEqual([`Save changes to ${PASSING}?`]);
  await expect(rw.getByRole('button', { name: 'Finish' })).toBeVisible();

  // Finish: saved, Recorder window and browser closed, back in Studio.
  const closed = rw.waitForEvent('close');
  await rw.getByRole('button', { name: 'Finish' }).click();
  await closed;
  await expect
    .poll(async () => readFile(join(root, PASSING), 'utf8'))
    .toContain('description: M12a-6 finish');
  await expect(passingFile()).not.toContainText('●');
  await expect(
    w.getByRole('banner').getByRole('button', { name: 'Continue recording' }),
  ).toBeVisible();
});
