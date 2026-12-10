/**
 * Secret storage. Passwords, tokens and keys live only in the OS keychain (keytar).
 * Accounts are `<secretRef>:<key>` under one service name.
 */
export const KEYCHAIN_SERVICE = 'SaralAutomation';

export interface SecretStore {
  get(ref: string, key: string): Promise<string | null>;
  set(ref: string, key: string, value: string): Promise<void>;
  delete(ref: string, key: string): Promise<void>;
}

const account = (ref: string, key: string) => `${ref}:${key}`;

interface KeytarLike {
  getPassword(service: string, account: string): Promise<string | null>;
  setPassword(service: string, account: string, password: string): Promise<void>;
  deletePassword(service: string, account: string): Promise<boolean>;
}

export class KeytarSecretStore implements SecretStore {
  private keytar?: Promise<KeytarLike>;
  constructor(private readonly service = KEYCHAIN_SERVICE) {}

  private load(): Promise<KeytarLike> {
    // Native module: loaded lazily so non-Electron consumers (tests, CLI without keychain) still import us.
    this.keytar ??= import('keytar').then(
      (m) => ((m as { default?: KeytarLike }).default ?? m) as KeytarLike,
    );
    return this.keytar;
  }
  async get(ref: string, key: string) {
    return (await this.load()).getPassword(this.service, account(ref, key));
  }
  async set(ref: string, key: string, value: string) {
    await (await this.load()).setPassword(this.service, account(ref, key), value);
  }
  async delete(ref: string, key: string) {
    await (await this.load()).deletePassword(this.service, account(ref, key));
  }
}

export class MemorySecretStore implements SecretStore {
  readonly data = new Map<string, string>();
  async get(ref: string, key: string) {
    return this.data.get(account(ref, key)) ?? null;
  }
  async set(ref: string, key: string, value: string) {
    this.data.set(account(ref, key), value);
  }
  async delete(ref: string, key: string) {
    this.data.delete(account(ref, key));
  }
}

/** Prefix of the environment variables read in place of the keychain (CI). */
export const SECRET_ENV_PREFIX = 'SARAL_SECRET_';

/**
 * Env var name for a secret: `SARAL_SECRET_<REF>_<KEY>`, where `<REF>` is the secret ref upper-cased
 * (other characters → `_`) and `<KEY>` the camelCase key in UPPER_SNAKE (`clientSecret` →
 * `CLIENT_SECRET`). Example: `SARAL_SECRET_ADMINDEV_CLIENT_SECRET`.
 */
export function secretEnvName(ref: string, key: string): string {
  const refPart = ref.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
  const keyPart = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]/g, '_')
    .toUpperCase();
  return `${SECRET_ENV_PREFIX}${refPart}_${keyPart}`;
}

/**
 * Reads a secret from its env var first (CI), then from the wrapped store (the OS keychain).
 * Writes and deletes go to the wrapped store only; env vars are never changed.
 */
export class EnvSecretStore implements SecretStore {
  constructor(
    private readonly inner: SecretStore,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}
  async get(ref: string, key: string) {
    const v = this.env[secretEnvName(ref, key)];
    if (v) return v;
    return this.inner.get(ref, key);
  }
  set(ref: string, key: string, value: string) {
    return this.inner.set(ref, key, value);
  }
  delete(ref: string, key: string) {
    return this.inner.delete(ref, key);
  }
}

/** Engine and CLI default: `SARAL_SECRET_*` env vars, then the OS keychain. */
export function defaultSecretStore(env?: Record<string, string | undefined>): SecretStore {
  return new EnvSecretStore(new KeytarSecretStore(), env);
}

/** Wraps a store and reports every value it returns (so runs can redact them). */
export function observedSecretStore(
  inner: SecretStore,
  onValue: (value: string) => void,
): SecretStore {
  return {
    async get(ref, key) {
      const v = await inner.get(ref, key);
      if (v) onValue(v);
      return v;
    },
    set: (ref, key, value) => inner.set(ref, key, value),
    delete: (ref, key) => inner.delete(ref, key),
  };
}

/** Replaces any occurrence of the given secrets (and sid/token query params) with `***`. */
export function redact(text: string, secrets: (string | null | undefined)[] = []): string {
  let out = text.replace(
    /([?&](?:sid|access_token|refresh_token|code|code_verifier|assertion|password)=)[^&\s"']+/gi,
    '$1***',
  );
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***');
  return out;
}
