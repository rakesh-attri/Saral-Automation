import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandlers } from './handlers';
import { bridgeChannels, createBridge } from '../shared/ipc';

const info = {
  name: 'SaralAutomation Studio',
  version: '0.0.0',
  platform: 'test',
  versions: { electron: '1', chrome: '1', node: '1' },
};
const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('IPC handlers', () => {
  it('handles every channel the bridge exposes', () => {
    const handlers = createHandlers({ getAppInfo: () => info });
    for (const channel of Object.values(bridgeChannels)) {
      expect(typeof handlers[channel]).toBe('function');
    }
  });

  it('returns app info and pong', async () => {
    const handlers = createHandlers({ getAppInfo: () => info });
    expect(await handlers['app:getInfo']()).toEqual(info);
    expect(await handlers['app:ping']('hi')).toBe('pong: hi');
  });

  it('opens the sample project and reads its Lead test', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const h = createHandlers({ getAppInfo: () => info, recent: { list: async () => [], add } });
    const snap = await h['project:open'](SAMPLE);
    expect(snap.name).toBe('Sample Project');
    expect(snap.errors).toEqual([]);
    expect(snap.files.map((f) => f.path)).toContain('tests/lead/CreateLead.test.yaml');
    expect(add).toHaveBeenCalledWith(SAMPLE);
    const r = await h['project:readTest'](SAMPLE, 'tests/lead/CreateLead.test.yaml');
    expect(r.ok && r.test.name).toBe('Create Lead');
  });

  it('refuses to read outside the project or non-test files', async () => {
    const h = createHandlers({ getAppInfo: () => info });
    await expect(h['project:readTest'](SAMPLE, '../../package.json')).rejects.toThrow();
    await expect(h['project:readTest'](SAMPLE, 'saral.project.yaml')).rejects.toThrow();
  });

  it('creates a project in the picked folder; cancel returns null', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'saral-studio-'));
    temps.push(parent);
    const h = createHandlers({ getAppInfo: () => info, pickDirectory: async () => parent });
    const snap = await h['project:pickAndCreate']('My Proj');
    expect(snap?.root).toBe(join(parent, 'My Proj'));
    expect(snap?.files.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['project', 'environment']),
    );
    const cancel = createHandlers({ getAppInfo: () => info, pickDirectory: async () => null });
    expect(await cancel['project:pickAndOpen']()).toBeNull();
    await expect(h['project:pickAndCreate']('../evil')).rejects.toThrow();
  });
});

describe('createBridge', () => {
  it('routes bridge methods to their channels', async () => {
    const invoke = vi.fn().mockResolvedValue('pong: x');
    const bridge = createBridge(invoke);
    await expect(bridge.ping('x')).resolves.toBe('pong: x');
    expect(invoke).toHaveBeenCalledWith('app:ping', 'x');
  });
});
