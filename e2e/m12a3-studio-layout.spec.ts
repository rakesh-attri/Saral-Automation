import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import type { IpcHandlers } from '../apps/studio/shared/ipc';
import {
  installBridge,
  layoutProblems,
  rendererBuilt,
  serveRenderer,
  studioHandlers,
} from './renderer-harness';

/**
 * M12a-3 Studio layout and visual baselines, without an org or Electron: the built renderer in
 * Chromium with the real main-process handlers on a copy of the sample project (see
 * renderer-harness.ts).
 *
 * - Layout checks on every main screen at 1280×800, 1366×768 and 1920×1080 with Windows display
 *   scaling 100 / 125 / 150 % (CSS viewport = screen ÷ scale minus the taskbar, device scale
 *   factor = scale), light and dark: no sideways scrolling, no nested scroll areas, no clipped or
 *   overlapping controls, no text cut off without a tooltip.
 * - Visual baselines (`toHaveScreenshot`) for every screen at the three sizes in light and dark
 *   at 100 %, plus 150 % on 1280×800. Baselines are per platform; CI compares the Linux ones
 *   (made with `pnpm visual:update` in the Playwright Docker image).
 */
const SCREENS = [
  { w: 1280, h: 800 },
  { w: 1366, h: 768 },
  { w: 1920, h: 1080 },
];
const SCALES = [1, 1.25, 1.5];
const THEMES = ['light', 'dark'] as const;
const TASKBAR = 48;
/** Pixel baselines: 100 % everywhere, and 150 % on the smallest screen. */
const baseline = (s: { w: number }, scale: number) =>
  scale === 1 || (s.w === 1280 && scale === 1.5);
/**
 * Baselines are compared where they were made: Linux (CI and `pnpm visual:update` in Docker).
 * Elsewhere only the layout checks run, unless SARAL_VISUAL=1 (with that platform's baselines).
 */
const COMPARE = process.platform === 'linux' || process.env['SARAL_VISUAL'] === '1';

interface View {
  name: string;
  /** Opens the view from a freshly opened project. */
  open: (p: Page) => Promise<void>;
  /** Controls that must be fully in view. */
  required?: [string, string][];
}

const openFile = async (p: Page, name: RegExp) => {
  await p
    .getByRole('tree', { name: /Project/ })
    .getByText(name)
    .first()
    .click();
};
const VIEWS: View[] = [
  { name: 'welcome', open: async () => undefined },
  {
    name: 'workspace',
    open: async (p) => {
      await openProject(p);
    },
  },
  {
    name: 'test-editor',
    open: async (p) => {
      await openProject(p);
      await openFile(p, /CreateLead/);
      await p
        .getByRole('tree', { name: 'Steps' })
        .getByText(/Last Name|LastName/)
        .first()
        .click();
      await p.getByRole('complementary', { name: /Properties/ }).waitFor();
    },
    required: [['.props-panel header', 'Properties header']],
  },
  {
    name: 'edit-as-yaml',
    open: async (p) => {
      await openProject(p);
      await openFile(p, /CreateLead/);
      await p
        .getByRole('tree', { name: 'Steps' })
        .getByText(/Last Name|LastName/)
        .first()
        .click();
      await p.getByRole('button', { name: 'Edit as YAML' }).first().click();
    },
  },
  {
    name: 'find-usages',
    open: async (p) => {
      await openProject(p);
      await openFile(p, /CreateLead/);
      await p.getByRole('tree', { name: 'Steps' }).waitFor();
      await p
        .getByRole('tree', { name: /Project/ })
        .getByRole('button', { name: 'leads.csv' })
        .click({ button: 'right' });
      await p.getByRole('menuitem', { name: 'Find Usages' }).click();
      await p.locator('section.usages').waitFor({ timeout: 10_000 });
    },
  },
  {
    name: 'metadata-explorer',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }).click();
      await p.getByText('Lead (Lead)').click();
      await p
        .getByRole('button', { name: /Fields \(\d+\)/ })
        .first()
        .click();
      await p
        .getByRole('button', { name: /^Lead Status/ })
        .first()
        .click();
      await p.getByText('Lead.Status').first().waitFor({ timeout: 10_000 });
    },
  },
  {
    name: 'connections',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('banner').getByRole('button', { name: 'Connections' }).click();
      await p.getByText('AdminDev').first().waitFor();
    },
  },
  {
    name: 'runs',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('button', { name: 'Runs' }).click();
    },
  },
  {
    name: 'plan-editor',
    open: async (p) => {
      await openProject(p);
      await openFile(p, /regression/);
      await p.locator('section[aria-label="Plan editor"]').first().waitFor();
    },
  },
  {
    name: 'test-settings-evidence',
    open: async (p) => {
      await openProject(p);
      await openFile(p, /CreateLead/);
      await p.getByRole('button', { name: 'Test settings' }).click();
      const fields = p.locator('.test-settings .evidence-fields');
      await fields.waitFor({ timeout: 10_000 });
      // Below the generic settings: the panel scrolls to the Evidence section.
      await fields.scrollIntoViewIfNeeded();
    },
    required: [['.test-settings .evidence-fields', 'Evidence fields']],
  },
  {
    name: 'evidence-dialog',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('banner').getByRole('button', { name: 'Project menu' }).click();
      await p.getByRole('menuitem', { name: 'Evidence…' }).click();
      await p.locator('[role="dialog"][aria-label="Project evidence"] select').first().waitFor();
    },
  },
  {
    name: 'run-options',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('banner').getByRole('button', { name: 'Run options' }).click();
      await p.locator('.run-options').waitFor({ timeout: 10_000 });
    },
  },
  {
    name: 'new-test-dialog',
    open: async (p) => {
      await openProject(p);
      await p.getByRole('banner').getByRole('button', { name: 'New Test' }).click();
      await p.locator('form.new-test-dialog').waitFor({ timeout: 10_000 });
    },
  },
];

let handlers: IpcHandlers;
let root = '';
let server: Awaited<ReturnType<typeof serveRenderer>>;
let browser: Browser;
const SHOTS = resolve('test-results/m12a3');

async function openProject(p: Page) {
  await p.getByRole('list', { name: 'Recent projects' }).getByRole('button').first().click();
  await p.getByRole('tree', { name: /Project/ }).waitFor();
}

test.skip(!rendererBuilt(), 'Build Studio first: pnpm -C apps/studio build');
test.describe.configure({ mode: 'parallel' });

test.beforeAll(async () => {
  ({ handlers, root } = await studioHandlers());
  server = await serveRenderer();
  browser = await chromium.launch();
  await mkdir(SHOTS, { recursive: true });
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
  await installBridge(ctx, handlers);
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
    test(`M12A3-${view.name} ${theme}`, async () => {
      test.setTimeout(300_000);
      for (const screen of SCREENS)
        for (const scale of SCALES) {
          const { p, ctx, errors } = await openView(view, screen, scale, theme);
          const where = `${screen.w}×${screen.h} at ${scale * 100}%`;
          const problems = await p.evaluate(layoutProblems, view.required ?? []);
          if (problems.length)
            await writeFile(
              join(SHOTS, `${view.name}-${theme}-${screen.w}-${scale * 100}.txt`),
              problems.join('\n'),
            );
          await p.screenshot({
            path: join(SHOTS, `${view.name}-${theme}-${screen.w}-${scale * 100}.png`),
          });
          expect.soft(problems, `${view.name} ${theme} ${where}`).toEqual([]);
          expect.soft(errors, `page errors ${where}`).toEqual([]);
          if (baseline(screen, scale) && COMPARE)
            await expect
              .soft(p)
              .toHaveScreenshot(
                `${view.name}-${theme}-${screen.w}x${screen.h}-${scale * 100}.png`,
                {
                  animations: 'disabled',
                  caret: 'hide',
                  // The project copy's temp folder differs per run.
                  mask: [p.getByRole('list', { name: 'Recent projects' })],
                  maxDiffPixelRatio: 0.002,
                },
              );
          await ctx.close();
        }
    });

test('M12A3 harness: the project copy opens', async () => {
  expect(root).toBeTruthy();
});
