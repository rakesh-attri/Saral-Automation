import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { saveFile } from '@saral/model/node';
import { launchStudio, type Studio } from './studio/studio';

/**
 * M11.5 test pass (replica/test-plan.md), in the Studio window on the sample project:
 * F01-N1 create over an existing project, F06-H2 plan with Include tags, F03-H3 Stop a plan run,
 * G-H1 stage and commit in the Git panel.
 */
const alias = process.env['SARAL_SF_CLI_ALIAS'];

test.describe.configure({ mode: 'serial' });
test.skip(process.env['SARAL_BROWSER'] === 'firefox', 'Studio e2e runs on chromium');

let s: Studio;
let parent = '';
let root = '';

test.beforeAll(async () => {
  parent = await mkdtemp(join(tmpdir(), 'saral-m11.5-studio-'));
  root = join(parent, 'Sample');
  await cp('fixtures/sample-project', root, {
    recursive: true,
    filter: (src) => !/[\\/](\.saral|results)([\\/]|$)/.test(src),
  });
  if (alias)
    await saveFile(root, 'connections/AdminDev.yaml', 'connection', {
      name: 'AdminDev',
      auth: 'sfCli',
      alias,
    });
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.test', 'add', '-A');
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.test', 'commit', '-qm', 'init');
  git('config', 'user.name', 'e2e');
  git('config', 'user.email', 'e2e@example.test');
  s = await launchStudio();
});

test.afterAll(async () => {
  const errs = s?.errors ?? [];
  await s?.close();
  await rm(parent, { recursive: true, force: true }).catch(() => undefined);
  expect(errs, 'Studio console errors').toEqual([]);
});

test('F01-N1 creating a project over an existing one shows an error and keeps the files', async () => {
  const w = s.win;
  const before = await readFile(join(root, 'saral.project.yaml'), 'utf8');
  await w.getByRole('textbox', { name: 'Project name' }).fill('Sample');
  await s.pickNext(parent);
  await w.getByRole('button', { name: 'Create…' }).click();
  await expect(w.getByText(/already contains saral\.project\.yaml/)).toBeVisible();
  expect(await readFile(join(root, 'saral.project.yaml'), 'utf8')).toBe(before);
  await s.pickNext(root);
  await w.getByRole('button', { name: 'Open folder…' }).click();
  await expect(w.getByRole('tree', { name: 'Project explorer' })).toBeVisible();
});

test('F06-H2 plan with Include tags "api" runs only the tagged test', async () => {
  test.skip(!alias, 'Run plan needs SARAL_SF_CLI_ALIAS');
  test.setTimeout(600_000);
  const w = s.win;
  await w.getByRole('button', { name: 'regression.plan.yaml' }).click();
  const editor = w.getByRole('region', { name: 'Plan editor' });
  const inc = editor.getByRole('textbox', { name: 'Include tags' });
  await inc.fill('api');
  await inc.blur();
  await editor.getByRole('combobox', { name: 'Headless' }).selectOption('true');
  await editor.getByRole('button', { name: 'Save plan' }).click();
  await expect(editor.getByRole('status')).toHaveText('Saved plans/regression.plan.yaml');
  expect(await readFile(join(root, 'plans', 'regression.plan.yaml'), 'utf8')).toMatch(
    /include:\s*\n?\s*-?\s*\[?api/,
  );
  await editor.getByRole('button', { name: 'Run plan' }).click();
  const run = w.getByRole('tabpanel', { name: 'Run Plan regression' });
  const state = run.getByRole('status', { name: 'Run status' });
  await expect(state).toHaveText(/passed|failed|error/, { timeout: 540_000 });
  await expect(state).toHaveText('passed');
  await expect(run.getByLabel('Run summary')).toContainText('1 of 1 passed');
  await expect(run.getByLabel(/^Test Leads · .*LeadRowsApi\.test\.yaml/)).toBeVisible();
  await expect(run.getByLabel(/^Test Leads · .*CreateLead\.test\.yaml/)).toHaveCount(0);
});

test('F03-H3 Stop a running plan: the run ends as stopped', async () => {
  test.skip(!alias, 'Run plan needs SARAL_SF_CLI_ALIAS');
  test.setTimeout(300_000);
  const w = s.win;
  await w.getByRole('button', { name: 'regression.plan.yaml' }).click();
  const editor = w.getByRole('region', { name: 'Plan editor' });
  const inc = editor.getByRole('textbox', { name: 'Include tags' });
  await inc.fill('');
  await inc.blur();
  await editor.getByRole('button', { name: 'Save plan' }).click();
  await editor.getByRole('button', { name: 'Run plan' }).click();
  const run = w.getByRole('tabpanel', { name: 'Run Plan regression' }).last();
  const state = run.getByRole('status', { name: 'Run status' });
  await expect(state).toHaveText(/running/, { timeout: 60_000 });
  await run.getByRole('button', { name: 'Stop' }).click();
  await expect(state).toHaveText(/stopped/, { timeout: 120_000 });
});

test('G-H1 Git panel: stage a change and commit it', async () => {
  const w = s.win;
  await w.getByRole('button', { name: 'Git', exact: true }).click();
  const panel = w.getByRole('region', { name: 'Git panel' });
  await expect(panel.getByText('Branch main', { exact: true })).toBeVisible();
  const change = panel.getByRole('button', { name: /^Stage .*regression\.plan\.yaml$/ });
  await expect(change).toBeVisible({ timeout: 15_000 });
  await change.click();
  await panel.getByRole('textbox', { name: 'Commit message' }).fill('Plan: tags');
  await panel.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect
    .poll(() => execFileSync('git', ['log', '-1', '--format=%s'], { cwd: root }).toString().trim())
    .toBe('Plan: tags');
});
