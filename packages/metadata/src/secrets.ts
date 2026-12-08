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

/** Replaces any occurrence of the given secrets (and sid/token query params) with `***`. */
export function redact(text: string, secrets: (string | null | undefined)[] = []): string {
  let out = text.replace(
    /([?&](?:sid|access_token|refresh_token|code|code_verifier|assertion|password)=)[^&\s"']+/gi,
    '$1***',
  );
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***');
  return out;
}
