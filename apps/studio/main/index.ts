import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, screen, shell } from 'electron';
import { KeytarSecretStore } from '@saral/metadata';
import { launchAsUser, launchLoggedIn, type LoggedInBrowser } from '@saral/engine';
import { createHandlers } from './handlers';
import { fileRecentStore } from './recent';
import { createDocumentStore } from './documents';
import { appMenuTemplate } from './menu';
import {
  BUILDER_EVENT,
  DOC_EVENT,
  HELP_EVENT,
  METADATA_PROGRESS,
  RUN_EVENT,
  type IpcChannel,
} from '../shared/ipc';

/**
 * Run videos for the renderer (M12a-6): `saral-media://v/<token>` serves only files the run host
 * handed out (videos under a project's results/), never an arbitrary path.
 */
const MEDIA_SCHEME = 'saral-media';
const media = new Map<string, string>();
protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true } },
]);
function mediaUrl(absPath: string): string {
  for (const [token, p] of media) if (p === absPath) return `${MEDIA_SCHEME}://v/${token}`;
  const token = randomBytes(12).toString('hex');
  media.set(token, absPath);
  return `${MEDIA_SCHEME}://v/${token}`;
}

/** One browser per connection profile: a persistent profile dir can only be open once. */
const browsers = new Map<string, LoggedInBrowser>();

/** The Studio window (the Docked Recorder is placed on its display). */
let studioWindow: BrowserWindow | null = null;

const WEB_PREFERENCES = {
  preload: join(import.meta.dirname, '../preload/index.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
} as const;

/** Loads the renderer, at `hash` (`recorder`: the Docked Recorder view). */
function loadRenderer(win: BrowserWindow, hash = ''): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), hash ? { hash } : {});
}

/** The Docked Recorder window: compact, beside the Recorder's browser. */
function createRecorderWindow(bounds: { x: number; y: number; width: number; height: number }) {
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 380,
    title: 'Saral Recorder',
    icon: join(import.meta.dirname, '../../resources/icon.png'),
    backgroundColor: '#f4f1ea',
    show: false,
    webPreferences: WEB_PREFERENCES,
  });
  win.once('ready-to-show', () => win.show());
  // Keep "Saral Recorder" as the window title (the renderer page has Studio's title).
  win.on('page-title-updated', (e) => e.preventDefault());
  loadRenderer(win, 'recorder');
  return win;
}

/** Open test documents (unsaved edits live here until Save). */
const docs = createDocumentStore({
  emit: (e) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send(DOC_EVENT, e);
  },
});

function registerIpc(): void {
  const secrets = new KeytarSecretStore();
  const handlers = createHandlers({
    getAppInfo: () => ({
      name: 'SaralAutomation Studio',
      version: app.getVersion(),
      platform: process.platform,
      versions: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
      },
    }),
    pickDirectory: async (title) => {
      const win = BrowserWindow.getFocusedWindow();
      const opts = {
        title,
        properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
      };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    docs,
    askUnsaved: (relPath) => {
      const win = BrowserWindow.getFocusedWindow() ?? studioWindow;
      const opts = {
        type: 'warning' as const,
        buttons: ['Save', 'Discard', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        message: `Save changes to ${relPath}?`,
        detail: 'The Saral Recorder is closing.',
      };
      const choice = win ? dialog.showMessageBoxSync(win, opts) : dialog.showMessageBoxSync(opts);
      return choice === 0 ? 'save' : choice === 1 ? 'discard' : 'cancel';
    },
    focusStudio: () => {
      if (!studioWindow || studioWindow.isDestroyed()) return;
      if (studioWindow.isMinimized()) studioWindow.restore();
      studioWindow.focus();
    },
    dock: {
      settingsFile: join(app.getPath('userData'), 'ui-settings.json'),
      workArea: () => {
        const w = studioWindow && !studioWindow.isDestroyed() ? studioWindow : null;
        const display = w ? screen.getDisplayMatching(w.getBounds()) : screen.getPrimaryDisplay();
        return display.workArea;
      },
      createWindow: createRecorderWindow,
    },
    recent: fileRecentStore(join(app.getPath('userData'), 'recent-projects.json')),
    uiSettingsFile: join(app.getPath('userData'), 'ui-settings.json'),
    openExternal: (url) => shell.openExternal(url),
    metadata: {
      secrets,
      emit: (e) => {
        for (const w of BrowserWindow.getAllWindows()) w.webContents.send(METADATA_PROGRESS, e);
      },
    },
    builder: {
      profileRoot: join(app.getPath('userData'), 'builder'),
      emit: (e) => {
        for (const w of BrowserWindow.getAllWindows()) w.webContents.send(BUILDER_EVENT, e);
      },
    },
    runs: {
      emit: (e) => {
        for (const w of BrowserWindow.getAllWindows()) w.webContents.send(RUN_EVENT, e);
      },
      openPath: async (p) => {
        const err = await shell.openPath(p);
        if (err) throw new Error(err);
      },
      mediaUrl,
    },
    connections: {
      secrets,
      openExternal: (url) => shell.openExternal(url),
      launchBrowser: async (session, profile, { runAs, permissions }) => {
        await browsers
          .get(profile)
          ?.context.close()
          .catch(() => undefined);
        const userDataDir = join(app.getPath('userData'), 'browser', profile);
        const extras = permissions ? { extras: { permissions } } : {};
        const b = runAs
          ? await launchAsUser(runAs.admin, runAs.target, { userDataDir, ...extras })
          : await launchLoggedIn(session, { userDataDir, ...extras });
        browsers.set(profile, b);
        b.context.on('close', () => browsers.delete(profile));
        return new URL(b.page.url()).pathname;
      },
    },
  });
  for (const [channel, handler] of Object.entries(handlers) as [
    IpcChannel,
    (...args: unknown[]) => unknown,
  ][]) {
    ipcMain.handle(channel, (_event, ...args: unknown[]) => handler(...args));
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'SaralAutomation Studio',
    icon: join(import.meta.dirname, '../../resources/icon.png'),
    backgroundColor: '#f4f1ea',
    show: false,
    webPreferences: WEB_PREFERENCES,
  });
  studioWindow = win;
  win.once('ready-to-show', () => win.show());
  // Unsaved tests: Save all / Discard / Cancel before the window closes.
  let confirmed = false;
  win.on('close', (event) => {
    const dirty = docs.dirty();
    if (confirmed || dirty.length === 0) return;
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Save all', 'Discard', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: `Save changes to ${dirty.length} test${dirty.length === 1 ? '' : 's'}?`,
      detail: dirty.map((d) => d.relPath).join('\n'),
    });
    if (choice === 2) return;
    void (async () => {
      if (choice === 0) for (const d of dirty) await docs.save(d.root, d.relPath);
      // Discard drops the autosaved drafts too, so they aren't offered again.
      else for (const d of dirty) await docs.discard(d.root, d.relPath);
      confirmed = true;
      win.close();
    })().catch((err: unknown) => {
      dialog.showErrorBox('Save failed', String((err as Error).message ?? err));
    });
  });

  win.on('closed', () => {
    if (studioWindow === win) studioWindow = null;
    // Studio closed: the Docked Recorder window goes too.
    for (const w of BrowserWindow.getAllWindows()) if (w !== win) w.close();
  });
  loadRenderer(win);
}

void app.whenReady().then(() => {
  protocol.handle(MEDIA_SCHEME, (req) => {
    const path = media.get(new URL(req.url).pathname.replace(/^\//, ''));
    if (!path) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(path).href, { headers: req.headers });
  });
  registerIpc();
  // Help items go to the Studio window, which opens the same dialogs as its own Help menu.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      appMenuTemplate(process.platform, (action) => {
        if (studioWindow && !studioWindow.isDestroyed())
          studioWindow.webContents.send(HELP_EVENT, action);
      }),
    ),
  );
  // Unsaved edits go to .saral/drafts/ every 30 s so a crash can't lose them.
  const stopAutosave = docs.startAutosave();
  app.on('will-quit', stopAutosave);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
