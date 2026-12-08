import type { AppInfo, IpcHandlers } from '../shared/ipc';

export interface HandlerDeps {
  getAppInfo: () => AppInfo;
}

export function createHandlers(deps: HandlerDeps): IpcHandlers {
  return {
    'app:getInfo': () => deps.getAppInfo(),
    'app:ping': (message) => `pong: ${message}`,
  };
}
