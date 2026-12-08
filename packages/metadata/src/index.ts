export const PACKAGE_NAME = '@saral/metadata';
export * from './secrets';
export * from './crypto';
export * from './session';
export * from './oauthWeb';
export * from './orgInfo';
export * from './sfCli';

import { SECRET_KEYS_BY_AUTH, secretRefOf, type Connection } from '@saral/model';
import { connect, type ConnectOptions } from './session';
import { fetchOrgInfo, type OrgInfo } from './orgInfo';
import type { SecretStore } from './secrets';

export async function testConnection(
  c: Connection,
  secrets: SecretStore,
  opts?: ConnectOptions,
): Promise<OrgInfo> {
  const { conn } = await connect(c, secrets, opts);
  return fetchOrgInfo(conn, c.apiVersion);
}

/** Writes provided secrets (empty string = delete) for a connection; ignores keys not valid for its auth. */
export async function storeSecrets(
  c: Connection,
  secrets: SecretStore,
  values: Partial<Record<string, string>>,
): Promise<void> {
  const ref = secretRefOf(c);
  for (const key of SECRET_KEYS_BY_AUTH[c.auth] as readonly string[]) {
    const v = values[key];
    if (v === undefined) continue;
    if (v === '') await secrets.delete(ref, key);
    else await secrets.set(ref, key, v);
  }
}

/** Which secret keys are currently stored (values never leave this package). */
export async function storedSecretKeys(c: Connection, secrets: SecretStore): Promise<string[]> {
  const ref = secretRefOf(c);
  const out: string[] = [];
  for (const key of SECRET_KEYS_BY_AUTH[c.auth] as readonly string[])
    if (await secrets.get(ref, key)) out.push(key);
  return out;
}

export async function deleteSecrets(c: Connection, secrets: SecretStore): Promise<void> {
  const ref = secretRefOf(c);
  for (const key of SECRET_KEYS_BY_AUTH[c.auth] as readonly string[])
    await secrets.delete(ref, key);
}

export * from './api';
export * from './fetchers';
export * from './cache';
export * from './service';

import { sfApiFromConnection } from './api';
import { MetadataCache, cachePath, type CacheOptions } from './cache';
import { MetadataService } from './service';

export interface OpenMetadataOptions extends ConnectOptions, CacheOptions {
  projectRoot: string;
}

/**
 * Connects once to learn the org id, opens `.saral/cache/<orgId>.db` and returns a service that
 * reuses that session (and reconnects on `reload`).
 */
export async function openMetadataService(
  c: Connection,
  secrets: SecretStore,
  opts: OpenMetadataOptions,
): Promise<{ service: MetadataService; org: OrgInfo }> {
  const first = await connect(c, secrets, opts);
  const org = await fetchOrgInfo(first.conn, c.apiVersion);
  const cache = new MetadataCache(cachePath(opts.projectRoot, org.orgId), opts);
  cache.setMeta('apiVersion', c.apiVersion);
  let initial: typeof first | null = first;
  const service = new MetadataService(cache, async () => {
    const { conn } = initial ?? (await connect(c, secrets, opts));
    initial = null;
    return sfApiFromConnection(conn, c.apiVersion);
  });
  return { service, org };
}
