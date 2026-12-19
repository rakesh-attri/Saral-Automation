import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { createProject } from '@saral/model/node';
import type { IpcHandlers } from '../apps/studio/shared/ipc';
import {
  installBridge,
  layoutProblems,
  rendererBuilt,
  serveRenderer,
  studioHandlers,
} from './renderer-harness';

/**
 * M12a-4 layout checks, without an org or Electron (see renderer-harness.ts): the Setup guide
 * steps, the filled-in New Test dialog, empty states and the Help dialogs at 1280×800, 1366×768
 * and 1920×1080 with display scaling 100 / 125 / 150 %, light and dark.
 *
 * SARAL_DOC_SHOTS=1 also writes the Quick start screenshots (1280×800, 100 %, light) to
 * docs/screenshots/m12a-4/.
 */
const SCREENS = [
  { w: 1280, h: 800 },
  { w: 1366, h: 768 },
  { w: 1920, h: 1080 },
];
const SCALES = [1, 1.25, 1.5];
const THEMES = ['light', 'dark'] as const;
const TASKBAR = 48;
const DOC_SHOTS = process.env['SARAL_DOC_SHOTS'] === '1';
const DOCS = resolve('docs/screenshots/m12a-4');
const SHOTS = resolve('test-results/m12a4');

const ORG = {
  orgName: 'Saral Dev',
  orgId: '00D000000000001',
  username: 'admin@saral.dev',
  apiVersion: '64.0',
  instanceUrl: 'https://saral-dev.my.salesforce.com',
};
const DONE = { done: 5, total: 5, current: null, errors: [] };
const APPS = [
  { kind: 'app', id: '02u1', name: 'LightningSales', label: 'Sales' },
  { kind: 'app', id: '02u2', name: 'LightningService', label: 'Service' },
];

interface View {
  name: string;
  /** Doc screenshot file name (Quick start), if this view is one. */
  doc?: string;
  /** Show the Setup guide at start. */
  firstRun?: boolean;
  /** Open the empty project instead of the sample one. */
  empty?: boolean;
  overrides?: Record<string, (...a: unknown[]) => unknown>;
  open: (p: Page) => Promise<void>;
}

const guide = (p: Page) => p.getByRole('dialog', { name: 'Setup guide' });
const next = (p: Page) => guide(p).getByRole('button', { name: 'Next' }).click();
async function toConnect(p: Page) {
  await guide(p).getByRole('button', { name: 'Get started' }).click();
  await guide(p).getByRole('combobox', { name: 'Recent project' }).selectOption({ index: 1 });
  await guide(p).getByRole('status').waitFor();
  await next(p);
}
async function openProject(p: Page) {
  await p.getByRole('list', { name: 'Recent projects' }).getByRole('button').first().click();
  await p.getByRole('tree', { name: /Project/ }).waitFor();
}
async function help(p: Page, item: string) {
  await p.getByRole('button', { name: 'Help menu' }).first().click();
  await p.getByRole('menuitem', { name: item }).click();
}

const cliOverrides = {
  cliStatus: () => ({ version: '2.71.6' }),
  cliAliases: () => [{ alias: 'saral-dev', username: 'admin@saral.dev' }],
  testConnection: () => ORG,
  reloadMetadata: () => ({}),
  warmUpMetadata: () => DONE,
  metadataComponents: () => APPS,
};

const VIEWS: View[] = [
  {
    name: 'guide-welcome',
    doc: 'setup-guide-welcome.png',
    firstRun: true,
    open: async (p) => {
      await guide(p).waitFor();
    },
  },
  {
    name: 'guide-project',
    doc: 'setup-guide-project.png',
    firstRun: true,
    open: async (p) => {
      await guide(p).getByRole('button', { name: 'Get started' }).click();
    },
  },
  {
    name: 'guide-connect',
    doc: 'setup-guide-connect.png',
    firstRun: true,
    overrides: cliOverrides,
    open: async (p) => {
      await toConnect(p);
      await guide(p)
        .getByRole('radio', { name: /Browser login/ })
        .click();
      await guide(p).getByRole('textbox', { name: 'New alias' }).fill('my-dev-org');
    },
  },
  {
    name: 'guide-own-app',
    firstRun: true,
    overrides: cliOverrides,
    open: async (p) => {
      await toConnect(p);
      await guide(p).getByRole('button', { name: 'Use my own connected app' }).click();
    },
  },
  {
    name: 'guide-cli-missing',
    firstRun: true,
    overrides: { ...cliOverrides, cliStatus: () => ({ version: null }) },
    open: async (p) => {
      await toConnect(p);
      await guide(p)
        .getByRole('radio', { name: /Salesforce CLI alias/ })
        .click();
      await guide(p).getByRole('note', { name: 'Salesforce CLI missing' }).waitFor();
    },
  },
  {
    name: 'guide-test',
    doc: 'setup-guide-test-connection.png',
    firstRun: true,
    overrides: cliOverrides,
    open: async (p) => {
      await toConnect(p);
      await guide(p)
        .getByRole('button', { name: /^Use (?!my own)/ })
        .click();
      await guide(p).getByLabel('Org').waitFor();
    },
  },
  {
    name: 'guide-sync',
    doc: 'setup-guide-sync.png',
    firstRun: true,
    overrides: cliOverrides,
    open: async (p) => {
      await toConnect(p);
      await guide(p)
        .getByRole('button', { name: /^Use (?!my own)/ })
        .click();
      await guide(p).getByLabel('Org').waitFor();
      await next(p);
      await guide(p)
        .getByText(/^Done:/)
        .waitFor();
    },
  },
  {
    name: 'guide-record',
    doc: 'setup-guide-record.png',
    firstRun: true,
    overrides: cliOverrides,
    open: async (p) => {
      await toConnect(p);
      await guide(p)
        .getByRole('button', { name: /^Use (?!my own)/ })
        .click();
      await guide(p).getByLabel('Org').waitFor();
      await next(p);
      await guide(p)
        .getByText(/^Done:/)
        .waitFor();
      await next(p);
    },
  },
  {
    name: 'new-test-first',
    doc: 'new-test-first.png',
    firstRun: true,
    overrides: cliOverrides,
    open: async (p) => {
      await toConnect(p);
      await guide(p)
        .getByRole('button', { name: /^Use (?!my own)/ })
        .click();
      await guide(p).getByLabel('Org').waitFor();
      await next(p);
      await guide(p)
        .getByText(/^Done:/)
        .waitFor();
      await next(p);
      await guide(p).getByRole('button', { name: 'Record your first test' }).click();
      await expect(p.getByRole('combobox', { name: 'App' })).toHaveValue('LightningSales');
    },
  },
  {
    name: 'empty-no-connection',
    doc: 'empty-no-connection.png',
    empty: true,
    open: async (p) => {
      await openProject(p);
      await p.getByRole('note', { name: 'No connection' }).waitFor();
    },
  },
  {
    name: 'empty-no-metadata',
    doc: 'empty-no-metadata.png',
    overrides: {
      metadataStatus: () => ({
        orgId: ORG.orgId,
        orgName: ORG.orgName,
        cachedObjects: 0,
        lastSync: null,
        warmUp: null,
      }),
    },
    open: async (p) => {
      await openProject(p);
      await p.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }).click();
      await p.getByRole('note', { name: 'No metadata yet' }).waitFor();
    },
  },
  {
    name: 'empty-no-runs',
    overrides: { listRuns: () => [] },
    open: async (p) => {
      await openProject(p);
      await p.getByRole('button', { name: 'Runs' }).click();
      await p.getByRole('note', { name: 'No runs yet' }).waitFor();
    },
  },
  {
    name: 'help-menu',
    doc: 'help-menu.png',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('button', { name: 'Help menu' }).click();
      await p.getByRole('menu', { name: 'Help menu' }).waitFor();
    },
  },
  {
    name: 'help-quick-start',
    open: async (p) => {
      await openProject(p);
      await help(p, 'Quick start');
    },
  },
  {
    name: 'help-shortcuts',
    doc: 'help-shortcuts.png',
    open: async (p) => {
      await openProject(p);
      await help(p, 'Keyboard shortcuts');
    },
  },
  {
    name: 'help-whats-new',
    open: async (p) => {
      await openProject(p);
      await help(p, "What's new");
    },
  },
  {
    name: 'help-report',
    doc: 'help-report-problem.png',
    open: async (p) => {
      await openProject(p);
      await help(p, 'Report a problem…');
      await p.getByText(/Version 0\.0\.0/).waitFor();
    },
  },
];

let handlers: IpcHandlers;
let root = '';
let emptyRoot = '';
let server: Awaited<ReturnType<typeof serveRenderer>>;
let browser: Browser;

test.skip(!rendererBuilt(), 'Build Studio first: pnpm -C apps/studio build');
test.describe.configure({ mode: 'parallel' });

test.beforeAll(async () => {
  ({ handlers, root } = await studioHandlers());
  emptyRoot = join(await mkdtemp(join(tmpdir(), 'saral-empty-')), 'Empty');
  await createProject(emptyRoot, 'Empty project');
  server = await serveRenderer();
  browser = await chromium.launch();
  await mkdir(SHOTS, { recursive: true });
  if (DOC_SHOTS) await mkdir(DOCS, { recursive: true });
});
test.afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openView(
  view: View,
  screen: { w: number; h: number },
  scale: number,
  theme: string,
) {
  const ctx = await browser.newContext({
    viewport: {
      width: Math.floor(screen.w / scale),
      height: Math.floor((screen.h - TASKBAR) / scale),
    },
    deviceScaleFactor: scale,
    colorScheme: theme === 'dark' ? 'dark' : 'light',
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript((t) => localStorage.setItem('saral.theme', t), theme);
  const projectRoot = view.empty ? emptyRoot : root;
  await installBridge(ctx, handlers, {
    getOnboarding: () => ({ show: view.firstRun === true, status: null }),
    setOnboarding: () => null,
    recentProjects: () => [projectRoot],
    ...view.overrides,
  });
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${server.base}/index.html`);
  await p.getByRole('heading').first().waitFor();
  await view.open(p);
  await p.evaluate(() => document.fonts.ready);
  return { p, ctx, errors };
}

for (const view of VIEWS)
  for (const theme of THEMES)
    test(`M12A4-${view.name} ${theme}`, async () => {
      test.setTimeout(300_000);
      for (const screen of SCREENS)
        for (const scale of SCALES) {
          const { p, ctx, errors } = await openView(view, screen, scale, theme);
          const where = `${screen.w}×${screen.h} at ${scale * 100}%`;
          const problems = await p.evaluate(layoutProblems, []);
          const base = `${view.name}-${theme}-${screen.w}-${scale * 100}`;
          if (problems.length) await writeFile(join(SHOTS, `${base}.txt`), problems.join('\n'));
          await p.screenshot({ path: join(SHOTS, `${base}.png`) });
          if (DOC_SHOTS && view.doc && theme === 'light' && screen.w === 1280 && scale === 1)
            await p.screenshot({
              path: join(DOCS, view.doc),
              animations: 'disabled',
              caret: 'hide',
            });
          expect.soft(problems, `${view.name} ${theme} ${where}`).toEqual([]);
          expect.soft(errors, `page errors ${where}`).toEqual([]);
          await ctx.close();
        }
    });
