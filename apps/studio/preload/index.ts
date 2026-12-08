import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { createBridge } from '../shared/ipc';

contextBridge.exposeInMainWorld(
  'saral',
  createBridge(
    (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    (channel, cb) => {
      const listener = (_e: IpcRendererEvent, payload: unknown) => cb(payload);
      ipcRenderer.on(channel, listener);
      return () => void ipcRenderer.removeListener(channel, listener);
    },
  ),
);
