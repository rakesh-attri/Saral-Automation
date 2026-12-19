import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';

export interface Studio {
  app: ElectronApplication;
  win: Page;
  /** Console errors and failed IPC calls seen in the Studio window. */
  errors: string[];
  /** Debug port of the Saral Recorder's browser. */
  debugPort: number;
  /** Answers the next folder picker with `dir`. */
  pickNext: (dir: string) => Promise<void>;
  close: () => Promise<void>;
}

export interface LaunchOptions {
  /** Show the Setup guide as on a first run (default: it was finished, Welcome shows). */
  firstRun?: boolean;
}

/** Launches the built Studio (apps/studio/out) with a fresh user data folder. */
export async function launchStudio(debugPort = 9333, opts: LaunchOptions = {}): Promise<Studio> {
  if (!existsSync(resolve('apps/studio/out/main/index.js')))
    throw new Error('Studio is not built: run "pnpm -C apps/studio build" first');
  const userData = await mkdtemp(join(tmpdir(), 'saral-studio-'));
  if (!opts.firstRun)
    await writeFile(
      join(userData, 'ui-settings.json'),
      JSON.stringify({ onboarding: { status: 'done', at: new Date().toISOString() } }),
    );
  const app = await _electron.launch({
    args: [resolve('apps/studio'), `--user-data-dir=${userData}`],
    env: { ...process.env, ELECTRON_RENDERER_URL: '', SARAL_DEBUG_PORT: String(debugPort) },
  });
  const win = await app.firstWindow();
  const errors: string[] = [];
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForLoadState('domcontentloaded');
  return {
    app,
    win,
    errors,
    debugPort,
    pickNext: (dir) =>
      app.evaluate(({ dialog }, d) => {
        const orig = dialog.showOpenDialog;
        dialog.showOpenDialog = (async () => {
          dialog.showOpenDialog = orig;
          return { canceled: false, filePaths: [d] };
        }) as typeof dialog.showOpenDialog;
      }, dir),
    close: async () => {
      await app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.destroy();
      });
      await app.close().catch(() => undefined);
    },
  };
}

/** Studio header *Project menu* (M12a-3): Proxy profiles, Validate Project, Reload, Close project. */
export async function projectMenu(win: Page, item: string): Promise<void> {
  await win.getByRole('banner').getByRole('button', { name: 'Project menu' }).click();
  await win
    .getByRole('menu', { name: 'Project menu' })
    .getByRole('menuitem', { name: item })
    .click();
}

/** Studio header *Record…* panel (M12a-3): connection, Docked, Launch, web page recording. */
export async function recordPanel(win: Page) {
  const panel = win.getByRole('dialog', { name: 'Record options' });
  if (!(await panel.isVisible().catch(() => false)))
    await win.getByRole('banner').getByRole('button', { name: 'Record…' }).click();
  return panel;
}
