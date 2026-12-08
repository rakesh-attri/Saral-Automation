import type { FileKind, ModelIssue, TestCase } from '@saral/model';

/**
 * Single source of truth for the Studio IPC surface.
 * Main registers handlers for every channel; preload exposes one typed method per channel.
 */
export interface IpcContract {
  'app:getInfo': { args: []; result: AppInfo };
  'app:ping': { args: [message: string]; result: string };
  'project:recent': { args: []; result: string[] };
  'project:pickAndOpen': { args: []; result: ProjectSnapshot | null };
  'project:open': { args: [root: string]; result: ProjectSnapshot };
  'project:pickAndCreate': { args: [name: string]; result: ProjectSnapshot | null };
  'project:readTest': { args: [root: string, relPath: string]; result: ReadTestResult };
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  versions: { electron: string; chrome: string; node: string };
}

export interface ModelErrorDto {
  file: string;
  issues: ModelIssue[];
}

export interface ProjectFileDto {
  path: string;
  kind: FileKind;
  hasError: boolean;
}

export interface ProjectSnapshot {
  root: string;
  name: string;
  files: ProjectFileDto[];
  errors: ModelErrorDto[];
}

export type ReadTestResult = { ok: true; test: TestCase } | { ok: false; error: ModelErrorDto };

export type IpcChannel = keyof IpcContract;
export type IpcArgs<C extends IpcChannel> = IpcContract[C]['args'];
export type IpcResult<C extends IpcChannel> = IpcContract[C]['result'];

export type IpcHandlers = {
  [C in IpcChannel]: (...args: IpcArgs<C>) => IpcResult<C> | Promise<IpcResult<C>>;
};

/** Maps bridge method names to channels. */
export const bridgeChannels = {
  getAppInfo: 'app:getInfo',
  ping: 'app:ping',
  recentProjects: 'project:recent',
  pickAndOpenProject: 'project:pickAndOpen',
  openProject: 'project:open',
  pickAndCreateProject: 'project:pickAndCreate',
  readTest: 'project:readTest',
} as const satisfies Record<string, IpcChannel>;

type BridgeChannels = typeof bridgeChannels;

/** The API the renderer sees as `window.saral`. */
export type SaralBridge = {
  [K in keyof BridgeChannels]: (
    ...args: IpcArgs<BridgeChannels[K]>
  ) => Promise<IpcResult<BridgeChannels[K]>>;
};

/** Builds the bridge object from an `invoke` function (ipcRenderer.invoke in preload). */
export function createBridge(
  invoke: (channel: IpcChannel, ...args: unknown[]) => Promise<unknown>,
): SaralBridge {
  const bridge: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const [method, channel] of Object.entries(bridgeChannels)) {
    bridge[method] = (...args: unknown[]) => invoke(channel, ...args);
  }
  return bridge as SaralBridge;
}
