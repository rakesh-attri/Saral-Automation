/**
 * Single source of truth for the Studio IPC surface.
 * Main registers handlers for every channel; preload exposes one typed method per channel.
 */
export interface IpcContract {
  'app:getInfo': { args: []; result: AppInfo };
  'app:ping': { args: [message: string]; result: string };
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  versions: { electron: string; chrome: string; node: string };
}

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
