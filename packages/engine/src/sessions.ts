import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BrowserContext } from 'playwright';
import type { BrowserName } from '@saral/model';
import type { SecretStore } from '@saral/metadata';

/** Keychain entry holding the key that encrypts saved browser sessions. */
export const SESSION_KEY_REF = 'sessions';
const KEY_NAME = 'key';

/** Playwright storage state (cookies + local storage). */
export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

export interface SavedSession {
  instanceUrl: string;
  savedAt: string;
  state: StorageState;
}

/**
 * Saved browser session per connection and browser (Session reuse): a run that finds one opens
 * the org with its cookies instead of logging in through frontdoor and loading the API session
 * first. The file is encrypted (AES-256-GCM) with a key kept in the OS keychain, so the cookies
 * are never on disk in clear text. A store without a keychain key saves nothing.
 */
export class SessionStore {
  constructor(
    private readonly projectRoot: string,
    private readonly secrets: SecretStore,
  ) {}

  path(connection: string, browser: BrowserName): string {
    const safe = `${connection}.${browser}`.replace(/[^\w.-]/g, '_');
    return join(this.projectRoot, '.saral', 'sessions', `${safe}.bin`);
  }

  private async key(create: boolean): Promise<Buffer | null> {
    const hex = await this.secrets.get(SESSION_KEY_REF, KEY_NAME).catch(() => null);
    if (hex && /^[0-9a-f]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
    if (!create) return null;
    const k = randomBytes(32);
    try {
      await this.secrets.set(SESSION_KEY_REF, KEY_NAME, k.toString('hex'));
    } catch {
      return null;
    }
    return k;
  }

  async load(connection: string, browser: BrowserName): Promise<SavedSession | null> {
    try {
      const key = await this.key(false);
      if (!key) return null;
      const buf = await readFile(this.path(connection, browser));
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      const json = Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
      const s = JSON.parse(json) as SavedSession;
      return typeof s.instanceUrl === 'string' && s.state ? s : null;
    } catch {
      return null;
    }
  }

  async save(
    connection: string,
    browser: BrowserName,
    instanceUrl: string,
    context: BrowserContext,
  ): Promise<void> {
    const key = await this.key(true);
    if (!key) return;
    const s: SavedSession = {
      instanceUrl,
      savedAt: new Date().toISOString(),
      state: await context.storageState(),
    };
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(JSON.stringify(s), 'utf8'), c.final()]);
    const file = this.path(connection, browser);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.concat([iv, c.getAuthTag(), body]));
  }

  /** Forgets a session that no longer works (expired, logged out). */
  async drop(connection: string, browser: BrowserName): Promise<void> {
    await rm(this.path(connection, browser), { force: true });
  }
}
