import { describe, expect, it, vi } from 'vitest';
import { createHandlers } from './handlers';
import { bridgeChannels, createBridge } from '../shared/ipc';

const info = {
  name: 'SaralAutomation Studio',
  version: '0.0.0',
  platform: 'test',
  versions: { electron: '1', chrome: '1', node: '1' },
};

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
});

describe('createBridge', () => {
  it('routes bridge methods to their channels', async () => {
    const invoke = vi.fn().mockResolvedValue('pong: x');
    const bridge = createBridge(invoke);
    await expect(bridge.ping('x')).resolves.toBe('pong: x');
    expect(invoke).toHaveBeenCalledWith('app:ping', 'x');
  });
});
