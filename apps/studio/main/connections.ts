import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConnectionOverrideSchema,
  ConnectionSchema,
  applyOverride,
  secretRefOf,
  type BrowserPermissions,
  type Connection,
  type ConnectionOverride,
  type Environment,
} from '@saral/model';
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
import { resolveRunAsUser, type RunAsTarget } from '@saral/engine';
import type {
  ConnectionDto,
  EnvironmentDto,
  OpenBrowserResult,
  OrgInfoDto,
  SaveConnectionInput,
} from '../shared/ipc';

export interface ConnectionDeps {
  secrets: SecretStore;
  connect?: (c: Connection, secrets: SecretStore, projectRoot: string) => Promise<Connected>;
  openExternal?: (url: string) => Promise<void>;
  /**
   * Launches the logged-in browser; returns the page URL after login. For a Run as user
   * connection, `runAs` holds the admin connection and the user to sign in as. `permissions`:
   * the project's Browser permissions (unset: the Engine defaults, notifications blocked).
   */
  launchBrowser?: (
    session: OrgSession,
    profileName: string,
    opts: {
      runAs?: { admin: Connected; target: RunAsTarget };
      permissions?: BrowserPermissions;
    },
  ) => Promise<string>;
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

  /** Admin session and target user of a Run as user connection. */
  const runAsTarget = async (root: string, c: Extract<Connection, { auth: 'runAs' }>) => {
    const via = (await find(root, c.runAs.via)).connection;
    if (via.auth === 'runAs') throw new Error(`"${via.name}" is itself a Run as user connection`);
    const admin = await doConnect(via, deps.secrets, root);
    return { admin, target: await resolveRunAsUser(admin.conn, c.runAs) };
  };

  /** Writes an environment with `name`'s override replaced (`null` = removed). */
  const writeOverride = async (
    root: string,
    path: string,
    env: Environment,
    name: string,
    override: ConnectionOverride | null,
  ) => {
    const { overrides: old = {}, ...rest } = env;
    const overrides = Object.fromEntries(Object.entries(old).filter(([k]) => k !== name));
    if (override) overrides[name] = override;
    await saveFile(root, path, 'environment', {
      ...rest,
      ...(Object.keys(overrides).length ? { overrides } : {}),
    });
  };

  /** Keeps environment overrides keyed on the connection name after a rename or delete. */
  const moveOverrides = async (root: string, from: string, to: string | null) => {
    const p = await loadProject(root);
    for (const [path, env] of Object.entries(p.environments)) {
      const o = env.overrides?.[from];
      if (!o) continue;
      await writeOverride(root, path, env, from, null);
      if (to) await writeOverride(root, path, await loadFile(root, path, 'environment'), to, o);
    }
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
        if (input.previousName !== c.name) await moveOverrides(root, input.previousName, c.name);
      }
      await saveFile(root, path, 'connection', c);
      await storeSecrets(c, deps.secrets, secrets);
      return toDto(path, await loadFile(root, path, 'connection'));
    },

    async remove(root: string, name: string): Promise<void> {
      const { path, connection } = await find(root, name);
      await rm(join(root, path), { force: true });
      await deleteSecrets(connection, deps.secrets);
      await moveOverrides(root, name, null);
    },

    async test(root: string, name: string): Promise<OrgInfoDto> {
      const { connection } = await find(root, name);
      if (connection.auth === 'runAs') {
        // Checks the admin connection and that the user exists and is active.
        const { admin, target } = await runAsTarget(root, connection);
        return {
          ...(await fetchOrgInfo(admin.conn, connection.apiVersion)),
          username: target.username,
        };
      }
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

    async listEnvironments(root: string): Promise<EnvironmentDto[]> {
      const p = await loadProject(root);
      return Object.entries(p.environments)
        .map(([path, environment]) => ({ path, environment }))
        .sort((a, b) => a.environment.name.localeCompare(b.environment.name));
    },

    /** Validates the override against the connection (keys must fit its auth) before writing. */
    async saveOverride(
      root: string,
      envPath: string,
      name: string,
      input: unknown,
    ): Promise<EnvironmentDto> {
      const p = await loadProject(root);
      const env = p.environments[envPath];
      if (!env) throw new Error(`Environment file "${envPath}" not found`);
      const { connection } = await find(root, name);
      const raw = input && typeof input === 'object' ? input : {};
      // Empty fields in the form mean "no override".
      const cleaned = Object.fromEntries(
        Object.entries(raw).filter(([, v]) => v !== '' && v !== null && v !== undefined),
      );
      let override: ConnectionOverride | null = null;
      if (Object.keys(cleaned).length > 0) {
        override = ConnectionOverrideSchema.parse(cleaned);
        applyOverride(connection, override);
      }
      await writeOverride(root, envPath, env, name, override);
      return { path: envPath, environment: await loadFile(root, envPath, 'environment') };
    },

    async openBrowser(root: string, name: string): Promise<OpenBrowserResult> {
      if (!deps.launchBrowser) throw new Error('Browser launching is not available');
      const { connection } = await find(root, name);
      // Browser permissions from saral.project.yaml (unreadable file: the Engine defaults apply).
      const permissions = await loadFile(root, 'saral.project.yaml', 'project')
        .then((p) => p.browser.permissions)
        .catch(() => undefined);
      const perms = permissions ? { permissions } : {};
      if (connection.auth === 'runAs') {
        const runAs = await runAsTarget(root, connection);
        return {
          url: await deps.launchBrowser(runAs.admin.session, connection.name, { runAs, ...perms }),
        };
      }
      const { session } = await doConnect(connection, deps.secrets, root);
      return { url: await deps.launchBrowser(session, connection.name, perms) };
    },
  };
}
