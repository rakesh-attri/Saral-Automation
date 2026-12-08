import type {
  ActionMeta,
  ComponentKind,
  ComponentMeta,
  Connection,
  FileKind,
  LayoutMeta,
  LayoutMode,
  ModelIssue,
  ObjectMeta,
  ObjectSummary,
  PicklistMeta,
  ReloadMode,
  TestCase,
} from '@saral/model';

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
  'connection:list': { args: [root: string]; result: ConnectionDto[] };
  'connection:save': { args: [root: string, input: SaveConnectionInput]; result: ConnectionDto };
  'connection:delete': { args: [root: string, name: string]; result: null };
  'connection:test': { args: [root: string, name: string]; result: OrgInfoDto };
  'connection:authorizeWeb': { args: [root: string, name: string]; result: null };
  'connection:openBrowser': { args: [root: string, name: string]; result: OpenBrowserResult };
  /** Metadata channels take (root, connection name, �); the org cache opens on first use. */
  'metadata:status': { args: [root: string, conn: string]; result: MetadataStatusDto };
  'metadata:objects': { args: [root: string, conn: string]; result: ObjectSummary[] };
  'metadata:object': { args: [root: string, conn: string, object: string]; result: ObjectMeta };
  'metadata:picklists': {
    args: [root: string, conn: string, object: string, recordTypeId: string | null];
    result: PicklistMeta[];
  };
  'metadata:layout': {
    args: [
      root: string,
      conn: string,
      object: string,
      mode: LayoutMode,
      recordTypeId: string | null,
    ];
    result: LayoutMeta;
  };
  'metadata:actions': { args: [root: string, conn: string, object: string]; result: ActionMeta[] };
  'metadata:components': {
    args: [root: string, conn: string, kind: ComponentKind];
    result: ComponentMeta[];
  };
  'metadata:search': { args: [root: string, conn: string, q: string]; result: SearchHitDto[] };
  'metadata:reload': {
    args: [root: string, conn: string, mode: ReloadMode];
    result: ReloadResultDto;
  };
}

export interface MetadataStatusDto {
  orgId: string;
  orgName: string;
  cachedObjects: number;
  lastSync: string | null;
  warmUp: WarmUpProgressDto | null;
}

export interface WarmUpProgressDto {
  done: number;
  total: number;
  current: string | null;
  errors: { object: string; message: string }[];
}

/** Pushed from main on `metadata:progress` while the background warm-up runs. */
export interface MetadataProgressEvent {
  root: string;
  conn: string;
  progress: WarmUpProgressDto;
}

export type SearchHitDto =
  | { kind: 'object'; object: string; label: string }
  | { kind: 'field'; object: string; field: string; label: string; dataType: string };

export interface ReloadResultDto {
  mode: ReloadMode;
  invalidated: string[];
  components: ComponentKind[];
}

export const METADATA_PROGRESS = 'metadata:progress';

export interface ConnectionDto {
  path: string;
  connection: Connection;
  /** Names of secrets present in the keychain. Values never cross the bridge to the renderer. */
  storedSecrets: string[];
}

export interface SaveConnectionInput {
  /** Validated with ConnectionSchema in main. */
  connection: unknown;
  /** Write-only secrets: undefined = keep, '' = delete. Stored in the OS keychain. */
  secrets: Record<string, string>;
  /** Set when editing; allows renames. */
  previousName?: string;
}

export interface OrgInfoDto {
  orgName: string;
  orgId: string;
  username: string;
  apiVersion: string;
  instanceUrl: string;
}

export interface OpenBrowserResult {
  url: string;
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
  listConnections: 'connection:list',
  saveConnection: 'connection:save',
  deleteConnection: 'connection:delete',
  testConnection: 'connection:test',
  authorizeConnection: 'connection:authorizeWeb',
  openOrgBrowser: 'connection:openBrowser',
  metadataStatus: 'metadata:status',
  metadataObjects: 'metadata:objects',
  metadataObject: 'metadata:object',
  metadataPicklists: 'metadata:picklists',
  metadataLayout: 'metadata:layout',
  metadataActions: 'metadata:actions',
  metadataComponents: 'metadata:components',
  metadataSearch: 'metadata:search',
  reloadMetadata: 'metadata:reload',
} as const satisfies Record<string, IpcChannel>;

type BridgeChannels = typeof bridgeChannels;

/** The API the renderer sees as `window.saral`. */
export type SaralBridge = {
  [K in keyof BridgeChannels]: (
    ...args: IpcArgs<BridgeChannels[K]>
  ) => Promise<IpcResult<BridgeChannels[K]>>;
} & {
  /** Subscribes to warm-up progress; returns an unsubscribe function. */
  onMetadataProgress: (cb: (e: MetadataProgressEvent) => void) => () => void;
};

export type Subscribe = (channel: string, cb: (payload: unknown) => void) => () => void;

/** Builds the bridge object from an `invoke` function (ipcRenderer.invoke in preload). */
export function createBridge(
  invoke: (channel: IpcChannel, ...args: unknown[]) => Promise<unknown>,
  subscribe: Subscribe = () => () => undefined,
): SaralBridge {
  const bridge: Record<string, unknown> = {};
  for (const [method, channel] of Object.entries(bridgeChannels)) {
    bridge[method] = (...args: unknown[]) => invoke(channel, ...args);
  }
  bridge['onMetadataProgress'] = (cb: (e: MetadataProgressEvent) => void) =>
    subscribe(METADATA_PROGRESS, (p) => cb(p as MetadataProgressEvent));
  return bridge as SaralBridge;
}
