import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EnvSecretStore,
  KeytarSecretStore,
  MemorySecretStore,
  type SecretStore,
} from '@saral/metadata';
import { ConnectionSchema, type Connection } from '@saral/model';

/** Keychain that reads as empty where there is none (Linux CI, Docker): env vars still work. */
class OptionalKeychain implements SecretStore {
  private readonly inner = new KeytarSecretStore();
  async get(ref: string, key: string) {
    try {
      return await this.inner.get(ref, key);
    } catch {
      return null;
    }
  }
  set(ref: string, key: string, value: string) {
    return this.inner.set(ref, key, value);
  }
  delete(ref: string, key: string) {
    return this.inner.delete(ref, key);
  }
}

/** Reads the CLI `--secret ref:key=value` layer first, then the next store. */
class LayeredStore implements SecretStore {
  constructor(
    private readonly top: SecretStore,
    private readonly next: SecretStore,
  ) {}
  async get(ref: string, key: string) {
    return (await this.top.get(ref, key)) ?? this.next.get(ref, key);
  }
  set(ref: string, key: string, value: string) {
    return this.next.set(ref, key, value);
  }
  delete(ref: string, key: string) {
    return this.next.delete(ref, key);
  }
}

/** `ref:key=value` → [ref, key, value]. */
export function parseSecretFlag(s: string): [string, string, string] {
  const m = /^([^:=]+):([^=]+)=(.*)$/s.exec(s);
  if (!m) throw new Error(`--secret "${s.replace(/=.*/s, '=***')}": expected ref:key=value`);
  return [m[1] as string, m[2] as string, m[3] as string];
}

/**
 * Secrets for a CLI run: `--secret` flags, then `SARAL_SECRET_<REF>_<KEY>` env vars, then the OS
 * keychain (when there is one).
 */
export async function cliSecretStore(
  flags: string[],
  env: NodeJS.ProcessEnv = process.env,
  keychain: SecretStore = new OptionalKeychain(),
): Promise<SecretStore> {
  const base = new EnvSecretStore(keychain, env);
  if (!flags.length) return base;
  const top = new MemorySecretStore();
  for (const f of flags) {
    const [ref, key, value] = parseSecretFlag(f);
    await top.set(ref, key, value);
  }
  return new LayeredStore(top, base);
}

/**
 * Connection from `SARAL_SF_*` env vars (CI): OAuth JWT (`SARAL_SF_CLIENT_ID`, `SARAL_SF_USERNAME`
 * and `SARAL_SF_JWT_KEY_FILE` or the PEM itself in `SARAL_SF_JWT_KEY`) or Client Credentials
 * (`SARAL_SF_AUTH=clientCredentials`, `SARAL_SF_CLIENT_ID`, `SARAL_SF_LOGIN_URL`, the secret in
 * `SARAL_SF_CLIENT_SECRET`). Returns the connection and the secrets it needs.
 */
export async function connectionFromEnv(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ connection: Connection; secrets: [string, string, string][] }> {
  const e = (k: string) => env[`SARAL_SF_${k}`]?.trim() || undefined;
  const clientId = e('CLIENT_ID');
  const loginUrl = e('LOGIN_URL') ?? 'https://login.salesforce.com';
  const ref = `ci-${name}`;
  if (!clientId) throw new Error(`--connection-env ${name}: set SARAL_SF_CLIENT_ID`);
  if ((e('AUTH') ?? 'jwt').toLowerCase().startsWith('client')) {
    const secret = e('CLIENT_SECRET');
    if (!secret) throw new Error(`--connection-env ${name}: set SARAL_SF_CLIENT_SECRET`);
    return {
      connection: ConnectionSchema.parse({
        name,
        auth: 'oauthClientCredentials',
        clientId,
        loginUrl,
        secretRef: ref,
      }),
      secrets: [[ref, 'clientSecret', secret]],
    };
  }
  const username = e('USERNAME');
  let certPath = e('JWT_KEY_FILE');
  const pem = env['SARAL_SF_JWT_KEY'];
  if (!certPath && pem) {
    const dir = await mkdtemp(join(tmpdir(), 'saral-jwt-'));
    certPath = join(dir, 'server.key');
    await writeFile(certPath, pem.replace(/\\n/g, '\n'), { mode: 0o600 });
  }
  if (!username || !certPath)
    throw new Error(
      `--connection-env ${name}: set SARAL_SF_USERNAME and SARAL_SF_JWT_KEY (or SARAL_SF_JWT_KEY_FILE)`,
    );
  return {
    connection: ConnectionSchema.parse({
      name,
      auth: 'oauthJwt',
      clientId,
      username,
      certPath,
      loginUrl,
    }),
    secrets: [],
  };
}
