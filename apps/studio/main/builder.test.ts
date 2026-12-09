import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MetadataService } from '@saral/metadata';
import type { BuilderEvent } from '../shared/ipc';
import { createBuilderHost, type BuilderLike } from './builder';
import { createHandlers } from './handlers';

const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const copy = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'saral-builder-'));
  temps.push(dir);
  await cp(SAMPLE, dir, { recursive: true });
  return dir;
};
const info = {
  name: 'S',
  version: '0',
  platform: 'test',
  versions: { electron: '1', chrome: '1', node: '1' },
};
const lead = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;

function fakeSession() {
  const doStep = vi.fn(async () => ({ status: 'Done', result: { status: 'passed' } }));
  const close = vi.fn(async () => undefined);
  const session: BuilderLike = {
    page: { url: () => 'https://x/lightning/o/Lead/new' } as never,
    doStep,
    close,
    testLocator: async () => ({ strategy: 'selectionName', count: 1, message: 'ok' }),
    refreshLocators: async () => [],
    browser: { context: { on: () => undefined } },
  };
  return { session, doStep, close };
}

describe('Builder host', () => {
  it('creates a test, then Add saves and Add & Do saves + runs in the session', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session, doStep } = fakeSession();
    let onDraft: ((d: never) => void) | undefined;
    const h = createHandlers({
      getAppInfo: () => info,
      metadata: {
        secrets: { get: async () => null } as never,
        open: async () => ({
          service: { warmUp: async () => undefined } as unknown as MetadataService,
          org: {} as never,
        }),
      },
      builder: {
        profileRoot: join(root, 'profiles'),
        emit: (e) => events.push(e),
        start: async (o) => {
          onDraft = o.onDraft as never;
          return session;
        },
      },
    });
    const rel = await h['test:create'](root, {
      name: 'Record Lead',
      folder: 'lead',
      connection: 'AdminDev',
    });
    expect(rel).toBe('tests/lead/RecordLead.test.yaml');
    await expect(
      h['test:create'](root, { name: 'Record Lead', folder: 'lead', connection: null }),
    ).rejects.toThrow(/already exists/);

    const state = await h['builder:launch'](root, 'AdminDev', rel);
    expect(state).toMatchObject({ connection: 'AdminDev', relPath: rel });
    onDraft?.({ kind: 'x' } as never);
    expect(events[0]?.kind).toBe('draft');

    const field = (name: string) => ({
      id: 's_new',
      type: 'ui.action',
      target: { kind: 'sfField', object: 'Lead', field: name, section: null },
      interaction: 'set',
      value: { type: 'text', expr: 'x' },
    });
    const a = await h['builder:add']({
      step: field('LastName'),
      pageContext: lead,
      wrap: false,
      selectedId: null,
      run: false,
    });
    expect(a.passed).toBeNull();
    expect(doStep).not.toHaveBeenCalled();
    const b = await h['builder:add']({
      step: field('Company'),
      pageContext: lead,
      wrap: false,
      selectedId: null,
      run: true,
    });
    expect(b.passed).toBe(true);
    expect(doStep).toHaveBeenCalledOnce();
    // Both steps share one On-Screen container after the Connect step.
    expect(b.test.steps.map((s) => s.type)).toEqual(['ui.connect', 'ui.onScreen']);
    const yaml = await readFile(join(root, rel), 'utf8');
    expect(yaml).toContain('field: LastName');
    expect(yaml).toContain('field: Company');
    expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name/);

    await expect(
      h['builder:add']({
        step: { bad: 1 },
        pageContext: lead,
        wrap: false,
        selectedId: null,
        run: false,
      }),
    ).rejects.toThrow();
    await h['builder:close']();
    expect(await h['builder:state']()).toBeNull();
  });

  it('refuses paths outside tests and unknown connections', async () => {
    const root = await copy();
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      emit: () => undefined,
      start: async () => fakeSession().session,
    });
    await expect(host.launch(root, 'AdminDev', '../x.test.yaml')).rejects.toThrow();
    await expect(host.launch(root, 'Nope', 'tests/lead/CreateLead.test.yaml')).rejects.toThrow(
      /not found/,
    );
    expect(() => host.setTest('tests/a.test.yaml')).toThrow(/not running/);
  });
});
