import { contextBridge, ipcRenderer } from 'electron';
import { createBridge } from '../shared/ipc';

contextBridge.exposeInMainWorld(
  'saral',
  createBridge((channel, ...args) => ipcRenderer.invoke(channel, ...args)),
);
