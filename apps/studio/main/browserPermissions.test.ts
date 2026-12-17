import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject } from '@saral/model/node';
import { readBrowserPermissions, saveBrowserPermissions } from './browserPermissions';

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('Browser permissions', () => {
  it('reads the defaults, then saves into saral.project.yaml', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-perm-'));
    temps.push(root);
    await createProject(root, 'P');
    expect(await readBrowserPermissions(root)).toEqual({
      notifications: 'block',
      geolocation: 'ask',
      clipboard: 'ask',
      camera: 'ask',
      microphone: 'ask',
    });
    const saved = await saveBrowserPermissions(root, {
      notifications: 'block',
      geolocation: 'allow',
      clipboard: 'ask',
      camera: 'block',
      microphone: 'block',
    });
    expect(saved.geolocation).toBe('allow');
    expect(await readFile(join(root, 'saral.project.yaml'), 'utf8')).toMatch(/geolocation: allow/);
    expect((await readBrowserPermissions(root)).camera).toBe('block');
    await expect(
      // @ts-expect-error not a permission value
      saveBrowserPermissions(root, { ...saved, camera: 'deny' }),
    ).rejects.toThrow();
  });
});
