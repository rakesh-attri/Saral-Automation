import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { createHandlers } from './handlers';
import { fileRecentStore } from './recent';
import type { IpcChannel } from '../shared/ipc';

function registerIpc(): void {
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
    recent: fileRecentStore(join(app.getPath('userData'), 'recent-projects.json')),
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
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
}

void app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
