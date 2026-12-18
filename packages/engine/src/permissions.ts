import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserContext } from 'playwright';
import {
  DEFAULT_BROWSER_PERMISSIONS,
  type BrowserName,
  type BrowserPermission,
  type BrowserPermissionKind,
  type BrowserPermissions,
} from '@saral/model';

/** Browser permissions with the defaults filled in (notifications blocked). */
export function withDefaultPermissions(p?: Partial<BrowserPermissions>): BrowserPermissions {
  return { ...DEFAULT_BROWSER_PERMISSIONS, ...(p ?? {}) };
}

/** Chromium content-setting names in the profile's `Preferences` file. */
const CHROMIUM_SETTING: Record<BrowserPermissionKind, string> = {
  notifications: 'notifications',
  geolocation: 'geolocation',
  clipboard: 'clipboard',
  camera: 'media_stream_camera',
  microphone: 'media_stream_mic',
};

/** Firefox default-permission prefs (0 ask, 1 allow, 2 block). Firefox has no clipboard prompt. */
const FIREFOX_PREF: Partial<Record<BrowserPermissionKind, string>> = {
  notifications: 'permissions.default.desktop-notification',
  geolocation: 'permissions.default.geo',
  camera: 'permissions.default.camera',
  microphone: 'permissions.default.microphone',
};

/** Playwright permission names granted for Allow. */
const GRANT: Record<BrowserPermissionKind, { chromium: string[]; firefox: string[] }> = {
  notifications: { chromium: ['notifications'], firefox: ['notifications'] },
  geolocation: { chromium: ['geolocation'], firefox: ['geolocation'] },
  clipboard: { chromium: ['clipboard-read', 'clipboard-write'], firefox: [] },
  camera: { chromium: ['camera'], firefox: ['camera'] },
  microphone: { chromium: ['microphone'], firefox: ['microphone'] },
};

const CODE: Record<BrowserPermission, number> = { ask: 0, allow: 1, block: 2 };
const KINDS = Object.keys(CHROMIUM_SETTING) as BrowserPermissionKind[];

export interface PermissionLaunch {
  /** Extra launch switches (Chromium family). */
  args: string[];
  /** Firefox prefs (empty on Chromium). */
  firefoxPrefs: Record<string, string | number | boolean>;
  /** Chromium `profile.default_content_setting_values`: 1 allow, 2 block, null = remove (ask). */
  chromiumContentSettings: Record<string, 1 | 2 | null>;
  /** Playwright permission names to grant after launch (Allow). */
  grant: string[];
}

/** How the browser is told about Browser permissions: switches, prefs, profile settings, grants. */
export function permissionLaunch(
  browser: BrowserName,
  perms: BrowserPermissions,
): PermissionLaunch {
  const firefox = browser === 'firefox';
  const out: PermissionLaunch = {
    args: [],
    firefoxPrefs: {},
    chromiumContentSettings: {},
    grant: [],
  };
  for (const kind of KINDS) {
    const v = perms[kind];
    if (v === 'allow') out.grant.push(...GRANT[kind][firefox ? 'firefox' : 'chromium']);
    if (firefox) {
      const pref = FIREFOX_PREF[kind];
      if (pref) out.firefoxPrefs[pref] = CODE[v];
    } else {
      out.chromiumContentSettings[CHROMIUM_SETTING[kind]] = v === 'ask' ? null : (CODE[v] as 1 | 2);
    }
  }
  if (perms.notifications === 'block') {
    if (firefox) out.firefoxPrefs['dom.webnotifications.enabled'] = false;
    else out.args.push('--disable-notifications');
  }
  return out;
}

/**
 * Writes the content settings into `<profile>/Default/Preferences` before Chromium starts. Keeps
 * every other pref; a null value removes the setting (back to the browser's own prompt).
 */
export async function writeChromiumContentSettings(
  userDataDir: string,
  settings: Record<string, 1 | 2 | null>,
): Promise<void> {
  const dir = join(userDataDir, 'Default');
  const file = join(dir, 'Preferences');
  let prefs: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (parsed && typeof parsed === 'object') prefs = parsed as Record<string, unknown>;
  } catch {
    // No profile yet, or an unreadable file: start from empty prefs.
  }
  const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const profile = obj(prefs['profile']);
  const values = Object.fromEntries(
    Object.entries({ ...obj(profile['default_content_setting_values']), ...settings }).filter(
      ([, v]) => v !== null,
    ),
  );
  prefs['profile'] = { ...profile, default_content_setting_values: values };
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify(prefs), 'utf8');
}

/** Grants Allow permissions one by one; a name this browser does not know is skipped. */
export async function grantAll(context: BrowserContext, names: string[]): Promise<void> {
  for (const n of names) await context.grantPermissions([n]).catch(() => undefined);
}
