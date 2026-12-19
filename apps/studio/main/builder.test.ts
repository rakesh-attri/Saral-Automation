import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MetadataService } from '@saral/metadata';
import type { BuilderEvent } from '../shared/ipc';
import { createBuilderHost, type BuilderLike } from './builder';
import type { BuilderSessionOptions } from '@saral/engine';
import type { PageContext, UiPageContextStep } from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';
import type { DraftStep } from '@saral/recorder';
import { createHandlers } from './handlers';
import { createDocumentStore } from './documents';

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
    setRecordClicks: vi.fn(async () => undefined),
    setVar: vi.fn(),
    browser: { context: { on: () => undefined } },
  };
  return { session, doStep, close };
}

describe('Builder host', () => {
  it('creates a test, then Add saves and Add & Run saves + runs in the session', async () => {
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
    // Both steps share one Page Context container after the Connect step.
    expect(b.test.steps.map((s) => s.type)).toEqual(['ui.connect', 'ui.pageContext']);
    // Builder edits stay in the document until saved, and are undoable.
    expect(await readFile(join(root, rel), 'utf8')).not.toContain('field: Company');
    expect(await h['doc:dirty'](root)).toEqual([rel]);
    const undone = await h['doc:undo'](root, rel);
    expect(undone.redoLabel).toBe('Add UI Action');
    expect(JSON.stringify(undone.test)).not.toContain('Company');
    expect((await h['doc:redo'](root, rel)).dirty).toBe(true);
    expect((await h['doc:save'](root, rel)).dirty).toBe(false);
    const yaml = await readFile(join(root, rel), 'utf8');
    expect(yaml).toContain('field: LastName');
    expect(yaml).toContain('field: Company');
    expect(yaml).not.toMatch(/xpath|css=|data-target-selection-name/);

    // Re-run Step: the Company step is replaced in place (same id and position), as one undo
    // entry, and runs in the same session inside its UI Page Context.
    const before = b.test;
    const company = b.stepId;
    const edited = { ...field('Company'), value: { type: 'text', expr: 'Acme 2' } };
    const rr = await h['builder:rerun']({ stepId: company, step: edited, run: true });
    expect(rr).toMatchObject({ stepId: company, passed: true });
    expect(doStep).toHaveBeenCalledTimes(2);
    const [pageStep, ran] = doStep.mock.calls[1] as unknown as [UiPageContextStep, { id: string }];
    expect(pageStep.type).toBe('ui.pageContext');
    expect(ran).toMatchObject({ id: company, value: { expr: 'Acme 2' } });
    const ids = (t: typeof before) =>
      JSON.stringify(t.steps, (k, v: unknown) => (k === 'value' ? undefined : v));
    expect(ids(rr.test)).toBe(ids(before));
    const undoRerun = await h['doc:undo'](root, rel);
    expect(undoRerun.redoLabel).toBe('Re-run Step');
    expect(JSON.stringify(undoRerun.test)).not.toContain('Acme 2');
    await h['doc:redo'](root, rel);
    expect(await h['builder:variables']()).toMatchObject({
      lastOutput: { stepId: company },
    });
    const saveOnly = await h['builder:rerun']({
      stepId: company,
      step: field('Company'),
      run: false,
    });
    expect(saveOnly).toMatchObject({ status: 'Saved', passed: null });
    expect(doStep).toHaveBeenCalledTimes(2);
    await expect(
      h['builder:rerun']({ stepId: rr.test.steps[0]?.id ?? '', step: field('Company'), run: true }),
    ).rejects.toThrow(/UI Action/);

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

  it('records navigation, clicks and record ids into an empty test', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session, doStep } = fakeSession();
    let opts: BuilderSessionOptions | undefined;
    const changes: string[] = [];
    const docs = createDocumentStore({ emit: (e) => changes.push(e.relPath) });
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
    const rel = 'tests/lead/Empty.test.yaml';
    await saveFile(root, rel, 'test', { id: 't_e', name: 'Empty', tags: [], steps: [] });
    await host.launch(root, 'AdminDev', rel);
    let t = await docs.read(root, rel);
    expect(t.steps.map((s) => s.type)).toEqual(['ui.connect']);
    expect(changes).toContain(rel);
    expect((await loadFile(root, rel, 'test')).steps).toEqual([]);
    // Launching again does not add a second Connect.
    await host.launch(root, 'AdminDev', rel);
    expect((await docs.read(root, rel)).steps).toHaveLength(1);

    const st = await host.setRecordClicks(true);
    expect(st.recordClicks).toBe(true);
    expect(session.setRecordClicks).toHaveBeenCalledWith(true);

    const list = { kind: 'sfList', object: 'Lead', recordType: null } as const;
    const nav = await host.acceptNav(
      { kind: 'navigate', to: { kind: 'list', object: 'Lead', filter: 'Recent' }, page: list },
      null,
    );
    await expect(
      host.acceptNav({ kind: 'navigate', to: { kind: 'url', url: '/x' }, page: list }, null),
    ).rejects.toThrow(/raw URLs/);

    const draft = (page: PageContext, name: string) =>
      ({
        action: 'click',
        pageContext: page,
        subContext: [],
        frame: null,
        target: { kind: 'sfButton', object: 'Lead', name },
        field: null,
        picklistValues: [],
        valueType: 'text',
        interaction: 'click',
        value: null,
        locatorCandidates: [],
        row: null,
        poCandidates: [],
        poName: '',
      }) as DraftStep;
    const recorded = () => events.filter((e) => e.kind === 'recorded').length;
    opts?.onRecordedClick?.(draft(list, 'New'), null);
    await vi.waitFor(() => expect(recorded()).toBe(1));
    const on = await host.acceptNav({ kind: 'pageContext', page: lead }, null);
    // Save recorded in the new Page Context; the record page shows → save offer.
    opts?.onRecordedClick?.(
      draft(lead, 'SaveEdit'),
      Promise.resolve({ object: 'Lead', recordId: '00Q000000000001AAA' }),
    );
    await vi.waitFor(() => expect(events.some((e) => e.kind === 'saveOffer')).toBe(true));
    const offer = events.find((e) => e.kind === 'saveOffer');
    if (offer?.kind !== 'saveOffer') throw new Error('no offer');
    expect(offer).toMatchObject({ object: 'Lead', recordId: '00Q000000000001AAA' });
    expect(session.setVar).toHaveBeenCalledWith('LastRecordId', '00Q000000000001AAA');
    await host.storeRecordId(offer.stepId, 'LastRecordId', offer.recordId);
    await expect(host.storeRecordId(offer.stepId, 'bad name', offer.recordId)).rejects.toThrow();

    await docs.save(root, rel);
    t = await loadFile(root, rel, 'test');
    expect(t.steps.map((s) => s.type)).toEqual([
      'ui.connect',
      'ui.navigate',
      'ui.pageContext',
      'ui.pageContext',
    ]);
    expect(t.steps[1]?.id).toBe(nav.stepId);
    expect(t.steps[3]?.id).toBe(on.stepId);
    const kids = (i: number) => (t.steps[i] as UiPageContextStep).steps;
    expect(kids(2).map((s) => (s.type === 'ui.action' ? s.target : null))).toEqual([
      { kind: 'sfButton', object: 'Lead', name: 'New' },
    ]);
    const save = kids(3)[0];
    expect(save?.type === 'ui.action' && save.options.saveTo).toBe('LastRecordId');
    expect(doStep).not.toHaveBeenCalled();
    const yaml = await readFile(join(root, rel), 'utf8');
    expect(yaml).not.toMatch(/\/lightning\/|00Q000/);

    // Add & Run Save with an id output → save offer too.
    doStep.mockResolvedValueOnce({
      status: 'Done',
      result: { status: 'passed', output: '00Q000000000002AAA' } as never,
    });
    const n = events.filter((e) => e.kind === 'saveOffer').length;
    await host.add({
      step: {
        id: 's_new',
        type: 'ui.action',
        target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
        interaction: 'click',
      },
      pageContext: lead,
      wrap: false,
      selectedId: null,
      run: true,
    });
    expect(events.filter((e) => e.kind === 'saveOffer')).toHaveLength(n + 1);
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
    await expect(host.setTest('tests/a.test.yaml')).rejects.toThrow(/not running/);
  });
});

describe('Builder host: steps keep the order they were recorded in (M12a-1)', () => {
  it('a step submitted while the previous Add & Run still runs goes after that step', async () => {
    const root = await copy();
    const { session, doStep } = fakeSession();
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
        emit: () => undefined,
        start: async () => session,
      },
    });
    const rel = await h['test:create'](root, {
      name: 'Order',
      folder: 'lead',
      connection: 'AdminDev',
    });
    await h['builder:launch'](root, 'AdminDev', rel);
    const field = (name: string) => ({
      id: 's_new',
      type: 'ui.action',
      target: { kind: 'sfField', object: 'Lead', field: name, section: null },
      interaction: 'set',
      value: { type: 'text', expr: 'x' },
    });
    const add = (name: string, selectedId: string | null, run = true) =>
      h['builder:add']({ step: field(name), pageContext: lead, wrap: false, selectedId, run });
    const fields = (t: { steps: unknown[] }) =>
      JSON.stringify(t)
        .match(/"field":"\w+"/g)
        ?.map((x) => x.slice(9, -1));

    const last = await add('LastName', null);
    // Company's Add & Run is slow; Status is submitted while it still runs, so the Recorder
    // still has Last Name selected (Company's answer has not arrived).
    let finishCompany: () => void = () => undefined;
    doStep.mockImplementationOnce(
      () =>
        new Promise((r) => {
          finishCompany = () => r({ status: 'Done', result: { status: 'passed' } });
        }),
    );
    const company = add('Company', last.stepId);
    const status = add('Status', last.stepId);
    await vi.waitFor(() => expect(doStep).toHaveBeenCalledTimes(2));
    finishCompany();
    const c = await company;
    const st = await status;
    expect(fields(st.test)).toEqual(['LastName', 'Company', 'Status']);

    // Once answered, the selection is the user's again: adding after Last Name goes there.
    expect(c.stepId).not.toBe(st.stepId);
    const city = await add('City', last.stepId, false);
    expect(fields(city.test)).toEqual(['LastName', 'City', 'Company', 'Status']);
  });
});

describe('Builder host: Run from here page check (M12a-1b)', () => {
  it("matches the Recorder's page against the step's Page Context (object and mode)", async () => {
    const root = await copy();
    const { session } = fakeSession();
    let url = 'https://x.lightning.force.com/lightning/o/Lead/new';
    session.page = { url: () => url } as never;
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
        emit: () => undefined,
        start: async () => session,
      },
    });
    const rel = await h['test:create'](root, {
      name: 'Check',
      folder: 'lead',
      connection: 'AdminDev',
    });
    await h['builder:launch'](root, 'AdminDev', rel);
    const company = await h['builder:add']({
      step: {
        id: 's_new',
        type: 'ui.action',
        target: { kind: 'sfField', object: 'Lead', field: 'Company', section: null },
        interaction: 'set',
        value: { type: 'text', expr: 'x' },
      },
      pageContext: lead,
      wrap: false,
      selectedId: null,
      run: false,
    });
    expect(await h['builder:checkRunFrom'](company.stepId)).toEqual({ ok: true });
    // The same object in another mode (the saved record) is not the step's page.
    url = 'https://x.lightning.force.com/lightning/r/Lead/00Q000000000001AAA/view';
    const off = await h['builder:checkRunFrom'](company.stepId);
    expect(off).toMatchObject({ ok: false, expected: 'Lead · new', actual: 'Lead · view' });
    url = 'about:blank';
    expect(await h['builder:checkRunFrom'](company.stepId)).toMatchObject({
      ok: false,
      actual: 'no Salesforce page',
    });
    // A step outside any Page Context needs no particular page.
    const connect = company.test.steps[0]?.id ?? '';
    expect(await h['builder:checkRunFrom'](connect)).toEqual({ ok: true });
  });
});

describe('Builder host: the Recorder browser closes (M12a-3)', () => {
  it('stops quietly; undocking afterwards does not throw', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session } = fakeSession();
    let onClose: (() => void) | undefined;
    session.browser = {
      context: {
        on: (ev: string, cb: () => void) => {
          if (ev === 'close') onClose = cb;
        },
      },
    } as never;
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      docs: createDocumentStore({ emit: () => undefined }),
      emit: (e) => events.push(e),
      start: async () => session,
    });
    const rel = 'tests/lead/Closing.test.yaml';
    await saveFile(root, rel, 'test', { id: 't_c', name: 'Closing', tags: [], steps: [] });
    await host.launch(root, 'AdminDev', rel, undefined, { docked: true });
    expect(host.setDocked(true)?.docked).toBe(true);
    onClose?.();
    expect(events).toContainEqual({ kind: 'closed', reason: 'browser' });
    // The Docked Recorder window closes next and undocks: no "not running" exception.
    expect(() => host.setDocked(false)).not.toThrow();
    expect(host.setDocked(false)).toBeNull();
    expect(host.state()).toBeNull();
  });
});

describe('Builder host: toast checks and app navigation items (M12a-3)', () => {
  const base = (over: Partial<DraftStep>): DraftStep => ({
    action: 'addAssertion',
    pageContext: { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null },
    subContext: [],
    frame: null,
    target: { kind: 'unknown', description: 'span' },
    field: null,
    picklistValues: [],
    valueType: 'text',
    interaction: 'assert',
    value: null,
    locatorCandidates: [],
    row: null,
    poCandidates: [],
    poName: 'leadWasCreated',
    ...over,
  });

  it('Assert value… on a toast adds a Check Salesforce message without running it again', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session, doStep } = fakeSession();
    const quickAddResult = vi.fn(async () => undefined);
    session.quickAddResult = quickAddResult;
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
    const rel = 'tests/lead/Toast.test.yaml';
    await saveFile(root, rel, 'test', { id: 't_t', name: 'Toast', tags: [], steps: [] });
    await host.launch(root, 'AdminDev', rel);
    opts?.onDraft?.(base({ toast: 'Lead "rakesh" was created.' }), null as never);
    await vi.waitFor(() => expect(events.some((e) => e.kind === 'recorded')).toBe(true));
    const test = await docs.read(root, rel);
    const ctx = test.steps.find((s) => s.type === 'ui.pageContext') as UiPageContextStep;
    expect(ctx.steps[0]).toMatchObject({
      type: 'ui.pageMessage',
      source: 'toast',
      op: 'contains',
      expected: 'Lead "rakesh" was created.',
    });
    expect(doStep).not.toHaveBeenCalled();
    expect(quickAddResult).toHaveBeenCalledWith('Toast check added', true);
    expect(events.find((e) => e.kind === 'draft')).toBeUndefined();
  });

  it('M12a-5: Assert value… on the error after a refused Save adds Check Salesforce message and marks the Save', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session, doStep } = fakeSession();
    // The Save is refused (We hit a snag); the check of the error then passes.
    doStep
      .mockResolvedValueOnce({
        status: 'Failed: Save failed: Company',
        result: { status: 'failed' },
      })
      .mockResolvedValue({ status: 'Done', result: { status: 'passed' } });
    session.quickAddResult = vi.fn(async () => undefined);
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
    const rel = 'tests/lead/Snag.test.yaml';
    await saveFile(root, rel, 'test', { id: 't_s', name: 'Snag', tags: [], steps: [] });
    await host.launch(root, 'AdminDev', rel);
    const save = await host.add({
      step: {
        id: 's_new',
        type: 'ui.action',
        target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
        interaction: 'click',
      },
      pageContext: lead,
      wrap: false,
      selectedId: null,
      run: true,
    });
    expect(save.passed).toBe(false);
    opts?.onDraft?.(
      base({ pageContext: lead, pageError: 'Review the following fields Company' }),
      null as never,
    );
    await vi.waitFor(() => expect(events.some((e) => e.kind === 'recorded')).toBe(true));
    const recorded = events.find((e) => e.kind === 'recorded');
    expect(recorded).toMatchObject({ expectedSaveError: save.stepId });
    const test = await docs.read(root, rel);
    const ctx = test.steps.find((s) => s.type === 'ui.pageContext') as UiPageContextStep;
    expect(ctx.steps.map((s) => s.type)).toEqual(['ui.action', 'ui.pageMessage']);
    expect(ctx.steps[0]).toMatchObject({ flags: { expectSaveError: true } });
    expect(ctx.steps[1]).toMatchObject({
      source: 'pageError',
      op: 'contains',
      expected: 'Review the following fields Company',
    });
    // The check runs now: the error dialog stays until it is closed.
    expect(doStep).toHaveBeenCalledTimes(2);
    // One undo entry for the check and the mark.
    await docs.undo(root, rel);
    const undone = await docs.read(root, rel);
    const ctx2 = undone.steps.find((s) => s.type === 'ui.pageContext') as UiPageContextStep;
    expect(ctx2.steps).toHaveLength(1);
    expect(ctx2.steps[0]).toMatchObject({ flags: { expectSaveError: false } });
  });

  it('M12a-5: closing the Recorder (from the Docked Recorder too) tells every window', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session, close } = fakeSession();
    const host = createBuilderHost({
      secrets: {} as never,
      metadata: async () => ({}) as MetadataService,
      profileRoot: root,
      docs: createDocumentStore({ emit: () => undefined }),
      emit: (e) => events.push(e),
      start: async () => session,
    });
    const rel = 'tests/lead/Close.test.yaml';
    await saveFile(root, rel, 'test', { id: 't_c', name: 'Close', tags: [], steps: [] });
    await host.launch(root, 'AdminDev', rel);
    await host.close();
    expect(close).toHaveBeenCalled();
    expect(events).toContainEqual({ kind: 'closed' });
    // Closing again: nothing runs, nothing to tell.
    await host.close();
    expect(events.filter((e) => e.kind === 'closed')).toHaveLength(1);
  });

  it('Click on the Leads navigation item records and runs Go to Leads (no page object)', async () => {
    const root = await copy();
    const events: BuilderEvent[] = [];
    const { session } = fakeSession();
    const replay = vi.fn(async () => [{ status: 'passed' }]);
    session.replay = replay;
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
    const rel = 'tests/lead/Nav.test.yaml';
    await saveFile(root, rel, 'test', { id: 't_n', name: 'Nav', tags: [], steps: [] });
    await host.launch(root, 'AdminDev', rel);
    opts?.onDraft?.(
      base({
        action: 'clickElement',
        interaction: 'click',
        navTo: { label: 'Leads', object: 'Lead' },
      }),
      null as never,
    );
    await vi.waitFor(() => expect(replay).toHaveBeenCalled());
    const test = await docs.read(root, rel);
    expect(test.steps.map((s) => s.type)).toEqual(['ui.connect', 'ui.navigate']);
    expect(test.steps[1]).toMatchObject({ to: { kind: 'objectHome', object: 'Lead' } });
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'recorded', status: 'Recorded Go to Leads' }),
    );
  });
});
