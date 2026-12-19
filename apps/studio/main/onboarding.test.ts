import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySecretStore, type ExecLike } from '@saral/metadata';
import { createHandlers, issueUrl, ISSUES_URL } from './handlers';

const info = {
  name: 'S',
  version: '0.0.0',
  platform: 'test',
  versions: { electron: '1', chrome: '1', node: '1' },
};
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const temp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'saral-onb-'));
  temps.push(d);
  return d;
};

describe('Setup guide state (onboarding:get / set)', () => {
  it('shows the guide on a first run and not after it was finished', async () => {
    const dir = await temp();
    const file = join(dir, 'ui-settings.json');
    await writeFile(file, JSON.stringify({ recorderSplit: 0.6 }));
    const h = createHandlers({ getAppInfo: () => info, uiSettingsFile: file });
    expect(await h['onboarding:get']()).toEqual({ show: true, status: null });
    await h['onboarding:set']('done');
    expect(await h['onboarding:get']()).toEqual({ show: false, status: 'done' });
    // The Recorder split stays.
    const saved = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    expect(saved['recorderSplit']).toBe(0.6);
    await expect(h['onboarding:set']('later' as never)).rejects.toThrow();
  });

  it('does not show it to someone with recent projects, or when the file is bad', async () => {
    const dir = await temp();
    const file = join(dir, 'ui-settings.json');
    await writeFile(file, JSON.stringify({ onboarding: { status: 'nope' } }));
    const withRecent = createHandlers({
      getAppInfo: () => info,
      uiSettingsFile: file,
      recent: { list: async () => ['/p'], add: async () => undefined },
    });
    expect(await withRecent['onboarding:get']()).toEqual({ show: false, status: null });
    const fresh = createHandlers({ getAppInfo: () => info, uiSettingsFile: file });
    expect((await fresh['onboarding:get']()).show).toBe(true);
    // No settings file configured (tests, CLI): never shown.
    expect((await createHandlers({ getAppInfo: () => info })['onboarding:get']()).show).toBe(false);
  });
});

describe('Browser login (connection:cliLoginWeb)', () => {
  it('logs in with sf and saves a CLI alias connection', async () => {
    const { createProject } = await import('@saral/model/node');
    const root = await temp();
    await createProject(root, 'P');
    const exec = vi.fn<ExecLike>(async () => ({
      stdout: JSON.stringify({ status: 0, result: { username: 'me@x.com', orgId: '00D' } }),
      stderr: '',
      code: 0,
    }));
    const h = createHandlers({
      getAppInfo: () => info,
      connections: { secrets: new MemorySecretStore() },
      sfExec: exec,
    });
    const dto = await h['connection:cliLoginWeb'](root, {
      name: 'MyOrg',
      alias: 'my-org',
      loginUrl: 'https://login.salesforce.com',
    });
    expect(dto.connection).toMatchObject({ name: 'MyOrg', auth: 'sfCli', alias: 'my-org' });
    expect(exec.mock.calls[0]?.[1]).toContain('login');
    expect((await h['connection:list'](root)).map((c) => c.connection.name)).toContain('MyOrg');
  });

  it('Cancel aborts a login that waits for the user', async () => {
    let signal: AbortSignal | undefined;
    const exec: ExecLike = (_f, _a, opts) =>
      new Promise((resolve) => {
        signal = opts?.signal;
        opts?.signal?.addEventListener('abort', () =>
          resolve({ stdout: '', stderr: 'cancelled', code: 1 }),
        );
      });
    const h = createHandlers({ getAppInfo: () => info, sfExec: exec });
    const p = h['connection:cliLoginWeb']('/nowhere', {
      name: 'X',
      alias: 'x',
      loginUrl: 'https://login.salesforce.com',
    });
    await vi.waitFor(() => expect(signal).toBeDefined());
    await h['connection:cliLoginCancel']();
    await expect(p).rejects.toThrow(/cancelled/);
  });

  it('reports a missing CLI as no version', async () => {
    const h = createHandlers({
      getAppInfo: () => info,
      sfExec: async () => ({ stdout: '', stderr: "'sf' is not recognized", code: 1 }),
    });
    expect(await h['connection:cliStatus']()).toEqual({ version: null });
  });
});

describe('Report a problem (help:openIssue)', () => {
  it('opens a new issue on the project repo with the title and body', async () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);
    const h = createHandlers({ getAppInfo: () => info, openExternal });
    await h['help:openIssue']('Recorder froze', 'Version 1.0');
    const url = new URL(openExternal.mock.calls[0]?.[0] as string);
    expect(`${url.origin}${url.pathname}`).toBe(ISSUES_URL);
    expect(url.searchParams.get('title')).toBe('Recorder froze');
    expect(url.searchParams.get('body')).toBe('Version 1.0');
  });

  it('caps the body so the URL stays short', () => {
    const url = new URL(issueUrl('t'.repeat(500), 'b'.repeat(20_000)));
    expect(url.searchParams.get('title')).toHaveLength(120);
    expect(url.searchParams.get('body')).toHaveLength(6000);
  });
});
