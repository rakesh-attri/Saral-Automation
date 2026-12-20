import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MetadataService } from '@saral/metadata';
import type { BuilderSessionOptions } from '@saral/engine';
import type { NavProposal } from '@saral/recorder';
import type { Step } from '@saral/model';
import type { BuilderEvent } from '../shared/ipc';
import { createBuilderHost, type BuilderLike } from './builder';
import { createDocumentStore } from './documents';
import { createTest, createTestFolder, listTestFolders } from './tests';
import {
  createRecorderDock,
  dockLayout,
  splitOf,
  type DockWindow,
  type Rect,
} from './recorderWindow';

const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const copy = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'saral-m13a-'));
  temps.push(dir);
  await cp(SAMPLE, dir, { recursive: true });
  return dir;
};

describe('New Test: folders and first steps', () => {
  it('creates a folder inline, lists folders, seeds Connect + Go To app + Go To start page', async () => {
    const root = await copy();
    expect(await createTestFolder(root, 'sales/leads')).toBe('sales/leads');
    await expect(createTestFolder(root, '../x')).rejects.toThrow(/Folder may use/);
    expect(await listTestFolders(root)).toEqual(expect.arrayContaining(['sales', 'sales/leads']));
    const rel = await createTest(root, {
      name: 'New Lead',
      folder: 'sales/leads',
      connection: 'AdminDev',
      app: 'standard__LightningSales',
      startPage: { object: 'Lead', kind: 'new' },
    });
    const text = await readFile(join(root, rel), 'utf8');
    expect(text).toMatch(
      /type: ui\.connect[\s\S]*kind: app\s+app: standard__LightningSales[\s\S]*kind: new\s+object: Lead/,
    );
    await expect(
      createTest(root, {
        name: 'Rec',
        folder: '',
        connection: 'AdminDev',
        startPage: { object: 'Lead', kind: 'record' },
      }),
    ).rejects.toThrow(/needs a record id/);
  });
});

function fakeSession(replayed: string[][]) {
  const session: BuilderLike = {
    page: { url: () => 'https://x/lightning/o/Lead/new' } as never,
    doStep: vi.fn(async () => ({ status: 'Done', result: { status: 'passed' } })),
    close: vi.fn(async () => undefined),
    testLocator: async () => ({ strategy: 'selectionName', count: 1, message: 'ok' }),
    refreshLocators: async () => [],
    setRecordClicks: vi.fn(async () => undefined),
    setVar: vi.fn(),
    replay: vi.fn(async (steps: Step[]) => {
      replayed.push(steps.map((s) => s.type));
      return steps.map(() => ({ status: 'passed' }));
    }),
    setWindowBounds: vi.fn(async () => true),
    browser: { context: { on: () => undefined } },
  };
  return session;
}

describe('Saral Recorder launch (M13a)', () => {
  it('replays the start steps, opens at window bounds, and records page changes with Auto page steps', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const replayed: string[][] = [];
    const session = fakeSession(replayed);
    let opts: BuilderSessionOptions | undefined;
    const docs = createDocumentStore({ emit: () => undefined });
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      docs,
      emit: (e) => events.push(e),
      start: async (o) => {
        opts = o;
        return session;
      },
    });
    const rel = await createTest(root, {
      name: 'Start',
      folder: 'lead',
      connection: 'AdminDev',
      app: 'standard__LightningSales',
      startPage: { object: 'Lead', kind: 'new' },
    });
    const bounds = { x: 0, y: 0, width: 1200, height: 900 };
    const st = await host.launch(root, 'AdminDev', rel, undefined, {
      replay: true,
      docked: true,
      windowBounds: bounds,
    });
    expect(opts?.windowBounds).toEqual(bounds);
    expect(replayed).toEqual([['ui.navigate', 'ui.navigate']]);
    expect(st).toMatchObject({ docked: true, autoNav: true });
    expect(events.some((e) => e.kind === 'status' && /^Opened /.test(e.message))).toBe(true);

    // A page change is recorded without a proposal card.
    const proposal: NavProposal = {
      id: 'n1',
      kind: 'navigate',
      to: { kind: 'list', object: 'Lead', filter: 'Recent' },
      page: { kind: 'sfList', object: 'Lead', recordType: null },
      label: 'Lead list',
    } as NavProposal;
    opts?.onNavigation?.(proposal);
    await vi.waitFor(async () => {
      const t = await docs.read(root, rel);
      expect(t.steps.map((s) => s.type)).toEqual([
        'ui.connect',
        'ui.navigate',
        'ui.navigate',
        'ui.navigate',
      ]);
    });
    expect(events.some((e) => e.kind === 'navigation')).toBe(false);
    expect(events.some((e) => e.kind === 'recorded')).toBe(true);

    // B09: a custom Lightning tab is recorded as Navigate to its path; other URLs still ask.
    opts?.onNavigation?.({
      id: 'nt',
      kind: 'navigate',
      to: { kind: 'url', url: '/lightning/n/Saral_M10_LWC' },
      page: { kind: 'sfApp', recordType: null },
      label: 'Navigate · tab Saral_M10_LWC',
    } as NavProposal);
    await vi.waitFor(async () => {
      const t = await docs.read(root, rel);
      expect(t.steps.at(-1)).toMatchObject({
        type: 'ui.navigate',
        to: { kind: 'url', url: '/lightning/n/Saral_M10_LWC' },
      });
    });
    opts?.onNavigation?.({
      id: 'nx',
      kind: 'navigate',
      to: { kind: 'url', url: 'https://example.test/x' },
      page: { kind: 'sfApp', recordType: null },
      label: 'Navigate · x',
    } as NavProposal);
    await vi.waitFor(() => expect(events.some((e) => e.kind === 'navigation')).toBe(true));
    events.length = 0;

    // Off: proposals again.
    host.setAutoNav(false);
    opts?.onNavigation?.({ ...proposal, id: 'n2' });
    await vi.waitFor(() => expect(events.some((e) => e.kind === 'navigation')).toBe(true));
    expect(await host.setWindowBounds(bounds)).toBe(true);
  });
});

describe('Recorder right-click "Check page layout" (M13a)', () => {
  it('adds a Check Page Layout step in the record page context and runs it', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const session = fakeSession([]);
    let opts: BuilderSessionOptions | undefined;
    const docs = createDocumentStore({ emit: () => undefined });
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      docs,
      emit: (e) => events.push(e),
      start: async (o) => {
        opts = o;
        return session;
      },
    });
    const rel = await createTest(root, {
      name: 'Layout',
      folder: 'lead',
      connection: 'AdminDev',
      startPage: { object: 'Lead', kind: 'new' },
    });
    await host.launch(root, 'AdminDev', rel);
    const draft = {
      action: 'checkLayout',
      pageContext: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
    } as never;
    opts?.onDraft(draft, {} as never);
    await vi.waitFor(() =>
      expect(
        events.some((e) => e.kind === 'status' && e.message === 'Check Page Layout passed'),
      ).toBe(true),
    );
    const t = await docs.read(root, rel);
    const page = t.steps.find((s) => s.type === 'ui.pageContext');
    expect(page && 'steps' in page ? page.steps.map((s) => s.type) : []).toEqual([
      'ui.checkLayout',
    ]);
    expect(session.doStep).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.kind === 'draft')).toBe(false);
    expect(events.find((e) => e.kind === 'recorded')).toMatchObject({
      status: 'Added Check Page Layout (Lead)',
    });

    // Not a record page: nothing is added.
    opts?.onDraft(
      { action: 'checkLayout', pageContext: { kind: 'sfList', object: 'Lead' } } as never,
      {} as never,
    );
    await vi.waitFor(() =>
      expect(
        events.some(
          (e) => e.kind === 'status' && e.error && /works on a record page/.test(e.message),
        ),
      ).toBe(true),
    );
  });
});

describe('Docked Recorder geometry and split', () => {
  const work: Rect = { x: 0, y: 40, width: 1920, height: 1000 };

  it('places the browser left and the Recorder right, clamped to minimum widths', () => {
    const l = dockLayout(work);
    expect(l.browser).toEqual({ x: 0, y: 40, width: 1306, height: 1000 });
    expect(l.recorder).toEqual({ x: 1306, y: 40, width: 614, height: 1000 });
    expect(dockLayout(work, 0.99).recorder.width).toBe(380);
    expect(dockLayout(work, 0.1).browser.width).toBe(800);
    expect(splitOf(work, { x: 960, y: 40, width: 960, height: 1000 })).toBeCloseTo(0.5);
  });

  it('opens one window, moves the browser on resize and remembers the split', async () => {
    const root = await copy();
    const file = join(root, 'ui-settings.json');
    let bounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
    const handlers: Record<string, () => void> = {};
    let destroyed = false;
    const win: DockWindow = {
      getBounds: () => bounds,
      setBounds: (r) => (bounds = r),
      on: (ev, cb) => (handlers[ev] = () => cb({ preventDefault: () => undefined })),
      close: () => {
        destroyed = true;
        handlers['closed']?.();
      },
      focus: () => undefined,
      isDestroyed: () => destroyed,
    };
    const moved: Rect[] = [];
    const onClosed = vi.fn();
    const dock = createRecorderDock({
      workArea: () => work,
      createWindow: (b) => {
        bounds = b;
        return win;
      },
      settingsFile: file,
      onBrowserBounds: (b) => moved.push(b),
      onClosed,
    });
    await dock.open();
    expect(dock.isOpen()).toBe(true);
    bounds = { x: 960, y: 40, width: 960, height: 1000 };
    handlers['resize']?.();
    await vi.waitFor(() => expect(moved.at(-1)).toEqual({ x: 0, y: 40, width: 960, height: 1000 }));
    await vi.waitFor(async () =>
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ recorderSplit: 0.5 }),
    );
    expect((await dock.layout()).recorder.x).toBe(960);
    dock.close();
    expect(onClosed).toHaveBeenCalled();
    expect(dock.isOpen()).toBe(false);
  });

  it('asks before the user closes it; Cancel keeps it open; close() does not ask (M12a-6)', async () => {
    const root = await copy();
    const handlers: Record<string, (e: { preventDefault(): void }) => void> = {};
    let destroyed = false;
    let closes = 0;
    const win: DockWindow = {
      getBounds: () => ({ x: 0, y: 0, width: 400, height: 400 }),
      setBounds: () => undefined,
      on: (ev, cb) => (handlers[ev] = cb),
      close: () => {
        closes++;
        let prevented = false;
        handlers['close']?.({ preventDefault: () => (prevented = true) });
        if (prevented) return;
        destroyed = true;
      },
      focus: () => undefined,
      isDestroyed: () => destroyed,
    };
    let answer = false;
    const confirmClose = vi.fn(async () => answer);
    const dock = createRecorderDock({
      workArea: () => work,
      createWindow: () => win,
      settingsFile: join(root, 'ui-settings.json'),
      onBrowserBounds: () => undefined,
      onClosed: () => undefined,
      confirmClose,
    });
    await dock.open();
    win.close(); // the title-bar X: Cancel
    await vi.waitFor(() => expect(confirmClose).toHaveBeenCalledTimes(1));
    expect(destroyed).toBe(false);
    answer = true;
    win.close(); // Save or Discard: closes
    await vi.waitFor(() => expect(destroyed).toBe(true));
    expect(closes).toBe(3);

    destroyed = false;
    confirmClose.mockClear();
    await dock.open();
    dock.close(); // Finish / the browser went away: no question
    expect(destroyed).toBe(true);
    expect(confirmClose).not.toHaveBeenCalled();
  });
});

describe('Quick add, pause and Recording markers (M12a-2)', () => {
  const draft = {
    action: 'setValue',
    pageContext: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
    subContext: [],
    frame: null,
    target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
    field: { apiName: 'Status', label: 'Lead Status', dataType: 'picklist' },
    picklistValues: ['Open', 'Working'],
    valueType: 'picklist',
    interaction: 'set',
    value: 'Open',
    locatorCandidates: [],
    row: null,
    poCandidates: [],
    poName: '',
  };

  it('offers the popover, saves and runs its answer at the cursor, and refreshes the markers', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const offers: unknown[] = [];
    const session = {
      ...fakeSession([]),
      setRecording: vi.fn(async () => undefined),
      offerQuickAdd: vi.fn(async (o: unknown) => void offers.push(o)),
      quickAddHint: vi.fn(async () => undefined),
      showMarkers: vi.fn(async () => undefined),
      readValue: vi.fn(async () => 'Working'),
    };
    let opts: BuilderSessionOptions | undefined;
    const docs = createDocumentStore({ emit: () => undefined });
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      docs,
      emit: (e) => events.push(e),
      start: async (o) => {
        opts = o;
        return session;
      },
    });
    const rel = await createTest(root, {
      name: 'Quick',
      folder: 'lead',
      connection: 'AdminDev',
      startPage: { object: 'Lead', kind: 'new' },
    });
    await host.launch(root, 'AdminDev', rel);

    // Right-click Set value…: no step card, a popover offer in the page.
    opts?.onDraft(draft as never, {} as never);
    await vi.waitFor(() => expect(offers).toHaveLength(1));
    expect(events.some((e) => e.kind === 'draft')).toBe(false);
    expect(offers[0]).toMatchObject({
      title: 'Lead Status',
      interaction: 'set',
      input: 'picklist',
      options: ['Open', 'Working'],
    });
    const id = (offers[0] as { id: string }).id;

    const answer = await opts?.onQuickAdd?.({
      id,
      interaction: 'set',
      value: 'Working',
      more: false,
    });
    expect(answer).toEqual({ ok: true, message: 'Done' });
    expect(session.doStep).toHaveBeenCalledTimes(1);
    const t = await docs.read(root, rel);
    const page = t.steps.find((s) => s.type === 'ui.pageContext');
    const step = page && 'steps' in page ? page.steps[0] : undefined;
    expect(step).toMatchObject({
      type: 'ui.action',
      interaction: 'set',
      value: { type: 'picklist', expr: 'Working' },
    });
    expect(events.find((e) => e.kind === 'recorded')).toMatchObject({ stepId: step?.id });
    await vi.waitFor(() => expect(session.showMarkers).toHaveBeenCalled());
    expect(session.showMarkers.mock.calls[0]).toEqual([
      expect.objectContaining({ type: 'ui.pageContext' }),
      { stepId: step?.id, ok: true },
    ]);

    // The same offer cannot be answered twice.
    expect(
      await opts?.onQuickAdd?.({ id, interaction: 'set', value: 'x', more: false }),
    ).toMatchObject({ ok: false });

    // Assert value… → More options: the step card opens with the expected value.
    opts?.onDraft(
      { ...draft, action: 'addAssertion', interaction: 'assert' } as never,
      {} as never,
    );
    await vi.waitFor(() => expect(offers).toHaveLength(2));
    const id2 = (offers[1] as { id: string; interaction: string }).id;
    // The current value is read from the page now, not taken from the capture.
    expect(offers[1]).toMatchObject({ interaction: 'assert', current: 'Working' });
    expect(
      await opts?.onQuickAdd?.({ id: id2, interaction: 'assert', value: 'Open', more: true }),
    ).toEqual({ ok: null, message: 'Opened in the Saral Recorder' });
    expect(events.find((e) => e.kind === 'draft')).toMatchObject({
      draft: { interaction: 'assert', value: 'Open' },
    });

    // An element with no Salesforce match goes to the step card.
    opts?.onDraft(
      { ...draft, target: { kind: 'unknown', description: 'div' } } as never,
      {} as never,
    );
    await vi.waitFor(() =>
      expect(session.quickAddHint).toHaveBeenCalledWith(
        'Opened in the Saral Recorder to finish this step',
      ),
    );

    // Pause / resume.
    expect(await host.setPaused(true)).toMatchObject({ paused: true });
    expect(session.setRecording).toHaveBeenLastCalledWith(false);
    expect(await host.setPaused(false)).toMatchObject({ paused: false });
  });
});

describe('Quick add Assert value… while a Save & Run is still running (M12a-2)', () => {
  it('waits for the running step, then offers the value the field shows after it', async () => {
    const root = await copy();
    let field = 'Open';
    let finish: () => void = () => undefined;
    const offers: { id: string; current: string }[] = [];
    const session = {
      ...fakeSession([]),
      // The Set runs until `finish`, then the field shows the new value.
      doStep: vi.fn(
        () =>
          new Promise<{ status: string; result: { status: string } }>((r) => {
            finish = () => {
              field = 'Working';
              r({ status: 'Done', result: { status: 'passed' } });
            };
          }),
      ),
      offerQuickAdd: vi.fn(async (o: { id: string; current: string }) => void offers.push(o)),
      readValue: vi.fn(async () => field),
    };
    let opts: BuilderSessionOptions | undefined;
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      docs: createDocumentStore({ emit: () => undefined }),
      emit: () => undefined,
      start: async (o) => {
        opts = o;
        return session;
      },
    });
    const rel = await createTest(root, {
      name: 'Race',
      folder: 'lead',
      connection: 'AdminDev',
      startPage: { object: 'Lead', kind: 'new' },
    });
    await host.launch(root, 'AdminDev', rel);
    const draft = {
      action: 'setValue',
      pageContext: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
      subContext: [],
      frame: null,
      target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
      field: { apiName: 'Status', label: 'Lead Status', dataType: 'picklist' },
      picklistValues: ['Open', 'Working'],
      valueType: 'picklist',
      interaction: 'set',
      value: 'Open',
      locatorCandidates: [],
      row: null,
      poCandidates: [],
      poName: '',
    };
    opts?.onDraft(draft as never, {} as never);
    await vi.waitFor(() => expect(offers).toHaveLength(1));
    const set = opts?.onQuickAdd?.({
      id: offers[0]?.id ?? '',
      interaction: 'set',
      value: 'Working',
      more: false,
    });
    await vi.waitFor(() => expect(session.doStep).toHaveBeenCalled());

    // Right-click Assert value… while the Set still runs: the capture saw "Open".
    opts?.onDraft(
      { ...draft, action: 'addAssertion', interaction: 'assert' } as never,
      {} as never,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(offers).toHaveLength(1); // not offered yet: waiting for the Set
    expect(session.readValue).not.toHaveBeenCalled();
    finish();
    await set;
    await vi.waitFor(() => expect(offers).toHaveLength(2));
    expect(offers[1]?.current).toBe('Working');
  });
});
