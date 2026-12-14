import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuilderSessionOptions } from '@saral/engine';
import { createHandlers } from './handlers';
import { noMetadata, type BuilderLike } from './builder';

const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const info = {
  name: 'S',
  version: '0',
  platform: 'test',
  versions: { electron: '1', chrome: '1', node: '1' },
};

describe('Saral Recorder on a web page (no connection file)', () => {
  it('starts a session with an in-memory Web connection and no metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-web-'));
    temps.push(root);
    await cp(SAMPLE, root, { recursive: true });
    let opts: BuilderSessionOptions | null = null;
    const metadataOpen = vi.fn();
    const session: BuilderLike = {
      page: { url: () => 'https://example.com/' } as never,
      doStep: vi.fn(),
      close: vi.fn(async () => undefined),
      testLocator: vi.fn(),
      refreshLocators: async () => [],
      setRecordClicks: vi.fn(async () => undefined),
      setVar: vi.fn(),
      browser: { context: { on: () => undefined } },
    };
    const h = createHandlers({
      getAppInfo: () => info,
      metadata: { secrets: { get: async () => null } as never, open: metadataOpen },
      builder: {
        profileRoot: join(root, 'profiles'),
        emit: () => undefined,
        start: async (o) => {
          opts = o;
          return session;
        },
      },
    });
    const rel = await h['test:create'](root, { name: 'Web Page', folder: 'web', connection: null });
    await expect(h['builder:launchWeb'](root, 'example.com', rel)).rejects.toThrow(/http/);
    const state = await h['builder:launchWeb'](root, 'https://example.com', rel);
    expect(state).toMatchObject({ connection: 'Web', relPath: rel, url: 'https://example.com/' });
    const o = opts as BuilderSessionOptions | null;
    expect(o?.connection).toMatchObject({ name: 'Web', auth: 'web', url: 'https://example.com' });
    expect(metadataOpen).not.toHaveBeenCalled();
    await expect(o?.metadata.listObjects()).rejects.toThrow(/web page/);
    // The test starts with a UI Connect to the session's connection.
    const doc = await h['doc:open'](root, rel);
    expect(
      doc.ok && doc.state.test.steps.map((s) => [s.type, 'connection' in s && s.connection]),
    ).toEqual([['ui.connect', 'Web']]);
    // No connection file is written.
    expect((await h['connection:list'](root)).map((c) => c.connection.name)).toEqual(['AdminDev']);
  });

  it('noMetadata answers every call with a rejection and is not a thenable', async () => {
    const md = noMetadata('https://x.test');
    expect((md as unknown as { then?: unknown }).then).toBeUndefined();
    await expect(md.getObject('Lead')).rejects.toThrow(/no Salesforce metadata/);
  });
});
