import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  permissionLaunch,
  withDefaultPermissions,
  writeChromiumContentSettings,
} from './permissions';

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('permissionLaunch', () => {
  it('blocks notifications by default on Chromium-family browsers', () => {
    for (const b of ['chromium', 'chrome', 'edge'] as const) {
      const p = permissionLaunch(b, withDefaultPermissions());
      expect(p.args).toEqual(['--disable-notifications']);
      expect(p.chromiumContentSettings).toEqual({
        notifications: 2,
        geolocation: null,
        clipboard: null,
        media_stream_camera: null,
        media_stream_mic: null,
      });
      expect(p.firefoxPrefs).toEqual({});
      expect(p.grant).toEqual([]);
    }
  });

  it('blocks notifications by default on Firefox through prefs', () => {
    const p = permissionLaunch('firefox', withDefaultPermissions());
    expect(p.args).toEqual([]);
    expect(p.firefoxPrefs).toEqual({
      'permissions.default.desktop-notification': 2,
      'dom.webnotifications.enabled': false,
      'permissions.default.geo': 0,
      'permissions.default.camera': 0,
      'permissions.default.microphone': 0,
    });
    expect(p.chromiumContentSettings).toEqual({});
  });

  it('maps Allow to grants and profile settings, Ask to removal', () => {
    const perms = withDefaultPermissions({
      notifications: 'ask',
      geolocation: 'allow',
      clipboard: 'allow',
      camera: 'block',
      microphone: 'allow',
    });
    const c = permissionLaunch('chromium', perms);
    expect(c.args).toEqual([]);
    expect(c.grant).toEqual(['geolocation', 'clipboard-read', 'clipboard-write', 'microphone']);
    expect(c.chromiumContentSettings).toMatchObject({
      notifications: null,
      geolocation: 1,
      clipboard: 1,
      media_stream_camera: 2,
      media_stream_mic: 1,
    });
    const f = permissionLaunch('firefox', perms);
    expect(f.grant).toEqual(['geolocation', 'microphone']);
    expect(f.firefoxPrefs).toEqual({
      'permissions.default.desktop-notification': 0,
      'permissions.default.geo': 1,
      'permissions.default.camera': 2,
      'permissions.default.microphone': 1,
    });
  });
});

describe('writeChromiumContentSettings', () => {
  it('creates the Preferences file in a new profile', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'saral-perm-'));
    temps.push(dir);
    await writeChromiumContentSettings(dir, { notifications: 2, geolocation: null });
    const prefs = JSON.parse(await readFile(join(dir, 'Default', 'Preferences'), 'utf8'));
    expect(prefs).toEqual({ profile: { default_content_setting_values: { notifications: 2 } } });
  });

  it('keeps other prefs and removes settings set back to Ask', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'saral-perm-'));
    temps.push(dir);
    await mkdir(join(dir, 'Default'));
    await writeFile(
      join(dir, 'Default', 'Preferences'),
      JSON.stringify({
        intl: { accept_languages: 'en' },
        profile: { name: 'x', default_content_setting_values: { notifications: 2, popups: 1 } },
      }),
    );
    await writeChromiumContentSettings(dir, { notifications: null, geolocation: 2 });
    const prefs = JSON.parse(await readFile(join(dir, 'Default', 'Preferences'), 'utf8'));
    expect(prefs).toEqual({
      intl: { accept_languages: 'en' },
      profile: { name: 'x', default_content_setting_values: { popups: 1, geolocation: 2 } },
    });
  });
});
