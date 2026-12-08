import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ConnectionSchema, secretRefOf, type Connection } from '@saral/model';
import { loadFile, loadProject, saveFile } from '@saral/model/node';
import {
  authorizeWeb,
  connect,
  deleteSecrets,
  fetchOrgInfo,
  storeSecrets,
  storedSecretKeys,
  type Connected,
  type OrgSession,
  type SecretStore,
} from '@saral/metadata';
import type {
  ConnectionDto,
  OpenBrowserResult,
  OrgInfoDto,
  SaveConnectionInput,
} from '../shared/ipc';

export interface ConnectionDeps {
  secrets: SecretStore;
  connect?: (c: Connection, secrets: SecretStore, projectRoot: string) => Promise<Connected>;
  openExternal?: (url: string) => Promise<void>;
  /** Launches the logged-in browser; returns the page URL after login. */
  launchBrowser?: (session: OrgSession, profileName: string) => Promise<string>;
}

const NAME = /^[A-Za-z0-9][\w.-]*$/;
const relPathFor = (name: string) => `connections/${name}.yaml`;

export function createConnectionService(deps: ConnectionDeps) {
  const doConnect = deps.connect ?? ((c, s, projectRoot) => connect(c, s, { projectRoot }));

  const toDto = async (path: string, c: Connection): Promise<ConnectionDto> => ({
    path,
    connection: c,
    storedSecrets: await storedSecretKeys(c, deps.secrets),
  });

  const find = async (root: string, name: string) => {
    const p = await loadProject(root);
    const entry = Object.entries(p.connections).find(([, c]) => c.name === name);
    if (!entry) throw new Error(`Connection "${name}" not found`);
    return { path: entry[0], connection: entry[1] };
  };

  return {
    async list(root: string): Promise<ConnectionDto[]> {
      const p = await loadProject(root);
      return Promise.all(Object.entries(p.connections).map(([path, c]) => toDto(path, c)));
    },

    async save(root: string, input: SaveConnectionInput): Promise<ConnectionDto> {
      const c = ConnectionSchema.parse(input.connection);
      if (!NAME.test(c.name)) throw new Error('Name may use letters, digits, . - _');
      let path = relPathFor(c.name);
      const secrets = { ...input.secrets };
      if (input.previousName) {
        const prev = await find(root, input.previousName);
        path = input.previousName === c.name ? prev.path : path;
        const oldRef = secretRefOf(prev.connection);
        if (oldRef !== secretRefOf(c) || prev.connection.auth !== c.auth) {
          // Carry unchanged secrets over to the new keychain entry, then drop the old ones.
          if (prev.connection.auth === c.auth) {
            for (const key of await storedSecretKeys(prev.connection, deps.secrets)) {
              const v = await deps.secrets.get(oldRef, key);
              if (v && secrets[key] === undefined) secrets[key] = v;
            }
          }
          await deleteSecrets(prev.connection, deps.secrets);
        }
        if (prev.path !== path) await rm(join(root, prev.path), { force: true });
      }
      await saveFile(root, path, 'connection', c);
      await storeSecrets(c, deps.secrets, secrets);
      return toDto(path, await loadFile(root, path, 'connection'));
    },

    async remove(root: string, name: string): Promise<void> {
      const { path, connection } = await find(root, name);
      await rm(join(root, path), { force: true });
      await deleteSecrets(connection, deps.secrets);
    },

    async test(root: string, name: string): Promise<OrgInfoDto> {
      const { connection } = await find(root, name);
      const { conn } = await doConnect(connection, deps.secrets, root);
      return fetchOrgInfo(conn, connection.apiVersion);
    },

    async authorize(root: string, name: string): Promise<void> {
      const { connection } = await find(root, name);
      if (connection.auth !== 'oauthWeb')
        throw new Error('Only OAuth Web connections need authorizing');
      if (!deps.openExternal) throw new Error('No browser available to authorize');
      await authorizeWeb(connection, deps.secrets, { openExternal: deps.openExternal });
    },

    async openBrowser(root: string, name: string): Promise<OpenBrowserResult> {
      if (!deps.launchBrowser) throw new Error('Browser launching is not available');
      const { connection } = await find(root, name);
      const { session } = await doConnect(connection, deps.secrets, root);
      return { url: await deps.launchBrowser(session, connection.name) };
    },
  };
}
