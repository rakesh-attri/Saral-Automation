import { join } from 'node:path';
import { createProject, isProjectDir } from '@saral/model/node';
import type { AppInfo, IpcHandlers } from '../shared/ipc';
import { readTest, snapshotProject } from './project';
import { createConnectionService, type ConnectionDeps } from './connections';
import { MemorySecretStore } from '@saral/metadata';

export interface RecentStore {
  list(): Promise<string[]>;
  add(root: string): Promise<void>;
}

export interface HandlerDeps {
  getAppInfo: () => AppInfo;
  /** Shows a native folder picker; resolves to null when cancelled. */
  pickDirectory?: (title: string) => Promise<string | null>;
  recent?: RecentStore;
  connections?: ConnectionDeps;
}

const noRecent: RecentStore = { list: async () => [], add: async () => undefined };

export function createHandlers(deps: HandlerDeps): IpcHandlers {
  const pick = deps.pickDirectory ?? (async () => null);
  const recent = deps.recent ?? noRecent;
  const conns = createConnectionService(deps.connections ?? { secrets: new MemorySecretStore() });

  const open = async (root: string) => {
    if (!(await isProjectDir(root))) throw new Error(`No saral.project.yaml in ${root}`);
    await recent.add(root);
    return snapshotProject(root);
  };

  return {
    'app:getInfo': () => deps.getAppInfo(),
    'app:ping': (message) => `pong: ${message}`,
    'project:recent': () => recent.list(),
    'project:open': (root) => open(root),
    'project:pickAndOpen': async () => {
      const dir = await pick('Open SaralAutomation project');
      return dir ? open(dir) : null;
    },
    'project:pickAndCreate': async (name) => {
      const trimmed = name.trim();
      if (!/^[\w][\w .-]*$/.test(trimmed))
        throw new Error('Project name may use letters, digits, space, . - _');
      const parent = await pick('Choose a folder for the new project');
      if (!parent) return null;
      const dir = join(parent, trimmed);
      await createProject(dir, trimmed);
      return open(dir);
    },
    'project:readTest': (root, relPath) => readTest(root, relPath),
    'connection:list': (root) => conns.list(root),
    'connection:save': (root, input) => conns.save(root, input),
    'connection:delete': async (root, name) => {
      await conns.remove(root, name);
      return null;
    },
    'connection:test': (root, name) => conns.test(root, name),
    'connection:authorizeWeb': async (root, name) => {
      await conns.authorize(root, name);
      return null;
    },
    'connection:openBrowser': (root, name) => conns.openBrowser(root, name),
  };
}
