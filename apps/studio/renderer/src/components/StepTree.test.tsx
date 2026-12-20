import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TestCaseSchema,
  TestDocument,
  TreeOpSchema,
  flatten,
  isDisabled,
  locate,
  type Step,
  type TestCase,
} from '@saral/model';
import type { DocStateDto, SaralBridge } from '../../../shared/ipc';
import { EMPTY_SELECTION, clickSelection, dropPosition } from './StepTree';
import { filterPalette, PALETTE } from './StepPalette';
import { TestViewer } from './TestViewer';
import { FIELD_DRAG_TYPE } from '../fieldDrag';

/** Non-null or fail (the lint rules forbid `!`). */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing value');
  return v;
}

const lead = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
const field = (id: string, name: string) => ({
  id,
  type: 'ui.action',
  target: { kind: 'sfField', object: 'Lead', field: name, section: null },
  interaction: 'set',
  value: { type: 'text', expr: name.toLowerCase() },
});

/** c1, o1[a1 LastName, a2 Company, a3 Status], v1 */
const sample = (): TestCase =>
  TestCaseSchema.parse({
    id: 't_x',
    name: 'Lead',
    steps: [
      { id: 's_c1', type: 'ui.connect', connection: 'A' },
      {
        id: 's_o1',
        type: 'ui.pageContext',
        connection: 'A',
        page: lead,
        steps: [field('s_a1', 'LastName'), field('s_a2', 'Company'), field('s_a3', 'Status')],
      },
      { id: 's_v1', type: 'setValues', values: [{ name: 'x', expr: '1' }] },
    ],
  });

let doc: TestDocument;
const state = (selection?: string[]): DocStateDto => ({
  root: '/p',
  relPath: 't.test.yaml',
  test: doc.test,
  ...doc.state(),
  ...(selection ? { selection } : {}),
});

function bridge(): SaralBridge {
  return {
    docOpen: vi.fn(async () => ({ ok: true, state: state() })),
    docApply: vi.fn(async (_r: string, _p: string, op: unknown) => {
      const r = doc.applyOp(TreeOpSchema.parse(op));
      return state(r.selection);
    }),
    docUndo: vi.fn(async () => (doc.undo(), state())),
    docRedo: vi.fn(async () => (doc.redo(), state())),
    docSave: vi.fn(async () => (doc.markSaved(), state())),
    onDocEvent: () => () => undefined,
    onRunEvent: () => () => undefined,
    runStart: vi.fn(),
    runStop: vi.fn(),
    runDebug: vi.fn(),
    runVariables: vi.fn().mockResolvedValue(null),
    runSetVariable: vi.fn(),
    runApplyEdits: vi.fn(),
    rerunFailed: vi.fn(),
    runStepBack: vi.fn(),
    runTestsIn: vi.fn().mockResolvedValue([]),
    runScreenshot: vi.fn(),
    listRuns: vi.fn().mockResolvedValue([]),
    compareRuns: vi.fn(),
    consolidateRuns: vi.fn(),
    openReport: vi.fn(),
  } as unknown as SaralBridge;
}

const row = (id: string) => document.querySelector(`[data-step-id="${id}"]`) as HTMLElement;
const item = (id: string) => row(id).closest('li') as HTMLElement;
const tree = () => screen.getByRole('tree', { name: 'Steps' });
const editor = () => screen.getByRole('article', { name: 'Test editor' });
const ids = () => flatten(doc.test.steps).map((s) => s.id);
/** jsdom drag events carry no coordinates: set clientY by hand. */
const drag = (
  kind: 'dragOver' | 'drop',
  el: HTMLElement,
  clientY: number,
  dataTransfer: object,
) => {
  const ev = createEvent[kind](el, { dataTransfer });
  Object.defineProperty(ev, 'clientY', { value: clientY });
  fireEvent(el, ev);
};

async function open() {
  render(<TestViewer root="/p" path="t.test.yaml" />);
  await screen.findByRole('tree', { name: 'Steps' });
}

beforeEach(() => {
  doc = new TestDocument(sample());
  window.saral = bridge();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 0,
    height: 20,
  } as DOMRect);
});
afterEach(() => vi.restoreAllMocks());

describe('selection and drop position (pure)', () => {
  it('click, Ctrl+click toggle and Shift+click range in document order', () => {
    const t = sample();
    let s = clickSelection(t, EMPTY_SELECTION, 's_a1', { toggle: false, range: false });
    expect(s).toEqual({ ids: ['s_a1'], anchor: 's_a1', focus: 's_a1' });
    s = clickSelection(t, s, 's_a3', { toggle: true, range: false });
    expect(s.ids).toEqual(['s_a1', 's_a3']);
    s = clickSelection(t, s, 's_a1', { toggle: true, range: false });
    expect(s).toMatchObject({ ids: ['s_a3'], focus: 's_a3' });
    s = clickSelection(t, single('s_c1'), 's_a2', { toggle: false, range: true });
    expect(s.ids).toEqual(['s_c1', 's_o1', 's_a1', 's_a2']);
    // B04: a plain click on the selected step keeps it selected (Ctrl+click or Escape clears).
    expect(clickSelection(t, single('s_v1'), 's_v1', { toggle: false, range: false })).toEqual(
      single('s_v1'),
    );
    expect(clickSelection(t, single('s_v1'), 's_v1', { toggle: true, range: false })).toMatchObject(
      { ids: [], focus: null },
    );
  });
  it('splits rows into before / inside / after', () => {
    expect(dropPosition(2, 20, true)).toBe('before');
    expect(dropPosition(10, 20, true)).toBe('inside');
    expect(dropPosition(18, 20, true)).toBe('after');
    expect(dropPosition(9, 20, false)).toBe('before');
    expect(dropPosition(11, 20, false)).toBe('after');
  });
  it('searches the palette by title, category or type', () => {
    expect(filterPalette(PALETTE, 'soql').map((e) => e.type)).toEqual(['sf.query']);
    expect(filterPalette(PALETTE, 'salesforce api').map((e) => e.type)).toEqual([
      'sf.create',
      'sf.read',
      'sf.update',
      'sf.query',
      'sf.delete',
      'sf.bulk',
      'sf.apexExecute',
      'sf.convertLead',
      'sf.approval',
      'sf.registerCleanup',
    ]);
    expect(filterPalette(PALETTE, 'loop').map((e) => e.type)).toEqual([
      'forEach',
      'while',
      'break',
    ]);
    expect(filterPalette(PALETTE, 'group')[0]?.type).toBe('group');
    expect(filterPalette(PALETTE, 'zzz')).toEqual([]);
  });
  it('finds Sleep in the Step Library', () => {
    expect(filterPalette(PALETTE, 'sleep').map((e) => e.type)).toEqual(['sleep']);
    expect(filterPalette(PALETTE, 'pause').map((e) => e.type)).toContain('sleep');
  });
});

function single(id: string) {
  return { ids: [id], anchor: id, focus: id };
}

describe('TestViewer tree editing', () => {
  it('multi-selects with Ctrl and Shift', async () => {
    await open();
    fireEvent.click(row('s_a1'));
    fireEvent.click(row('s_a3'), { ctrlKey: true });
    expect(item('s_a1')).toHaveAttribute('aria-selected', 'true');
    expect(item('s_a2')).toHaveAttribute('aria-selected', 'false');
    expect(item('s_a3')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(row('s_c1'));
    fireEvent.click(row('s_a2'), { shiftKey: true });
    expect(
      within(tree())
        .getAllByRole('treeitem')
        .filter((li) => li.getAttribute('aria-selected') === 'true'),
    ).toHaveLength(4);
  });

  it('B12: a click on another step right after typing in Properties selects that step', async () => {
    await open();
    fireEvent.click(row('s_a1'));
    const props = await screen.findByRole('complementary', { name: 'Properties' });
    fireEvent.change(within(props).getByLabelText('Value'), { target: { value: '{LastName}' } });
    // Before the debounced apply: the click moves the selection and flushes the pending edit.
    fireEvent.click(row('s_a2'));
    await waitFor(() => expect(window.saral.docApply).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(locate(doc.test.steps, 's_a1')?.step).toMatchObject({
        value: { expr: '{LastName}' },
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(item('s_a2')).toHaveAttribute('aria-selected', 'true');
    expect(item('s_a1')).toHaveAttribute('aria-selected', 'false');
  });

  it('groups, disables, deletes, undoes, redoes and saves from the keyboard', async () => {
    await open();
    fireEvent.click(row('s_a1'));
    fireEvent.click(row('s_a2'), { ctrlKey: true });
    await act(async () => void fireEvent.keyDown(editor(), { key: 'g', ctrlKey: true }));
    const group = (must(doc.test.steps[1]) as { steps: Step[] }).steps[0];
    expect(group?.type).toBe('group');
    expect(item(must(group).id)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('unsaved changes')).toBeInTheDocument();

    fireEvent.click(row('s_v1'));
    await act(async () => void fireEvent.keyDown(editor(), { key: '/', ctrlKey: true }));
    expect(isDisabled(must(doc.test.steps[2]))).toBe(true);
    expect(item('s_v1')).toHaveClass('disabled');
    expect(screen.getByRole('button', { name: 'Enable' })).toBeEnabled();

    await act(async () => void fireEvent.keyDown(editor(), { key: 'z', ctrlKey: true }));
    expect(isDisabled(must(doc.test.steps[2]))).toBe(false);
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveAttribute(
      'title',
      expect.stringMatching(/Redo Disable 1 step/),
    );
    await act(async () => void fireEvent.keyDown(editor(), { key: 'y', ctrlKey: true }));
    expect(isDisabled(must(doc.test.steps[2]))).toBe(true);

    fireEvent.click(row('s_a3'));
    await act(async () => void fireEvent.keyDown(editor(), { key: 'Delete' }));
    expect(ids()).not.toContain('s_a3');

    await act(async () => void fireEvent.keyDown(editor(), { key: 's', ctrlKey: true }));
    expect(window.saral.docSave).toHaveBeenCalledWith('/p', 't.test.yaml');
    expect(screen.queryByLabelText('unsaved changes')).toBeNull();
  });

  it('clones and ungroups from the toolbar and the context menu', async () => {
    await open();
    fireEvent.click(row('s_v1'));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Clone' })));
    expect(doc.test.steps).toHaveLength(4);
    fireEvent.contextMenu(row('s_a2'));
    const menu = screen.getByRole('menu', { name: 'Step menu' });
    expect(within(menu).getByRole('menuitem', { name: /Add child step/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await act(
      async () => void fireEvent.click(within(menu).getByRole('menuitem', { name: /^Group/ })),
    );
    const g = must((doc.test.steps[1] as { steps: Step[] }).steps[1]);
    expect(g.type).toBe('group');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Ungroup' })));
    expect((doc.test.steps[1] as { steps: Step[] }).steps.map((s) => s.id)).toEqual([
      's_a1',
      's_a2',
      's_a3',
    ]);
  });

  it('Field drop: a field from the Metadata Explorer lands in its UI Page Context', async () => {
    await open();
    const payload = JSON.stringify({ object: 'Lead', field: 'Email', valueType: 'text' });
    const dataTransfer = {
      types: [FIELD_DRAG_TYPE],
      getData: (t: string) => (t === FIELD_DRAG_TYPE ? payload : ''),
      dropEffect: '',
    };
    drag('dragOver', row('s_v1'), 15, dataTransfer);
    expect(row('s_v1')).toHaveClass('drop-bad');
    expect(row('s_v1')).toHaveAttribute('title', 'Drop Lead fields into a Lead UI Page Context');
    await act(async () => void drag('drop', row('s_v1'), 15, dataTransfer));
    expect(window.saral.docApply).not.toHaveBeenCalled();

    drag('dragOver', row('s_o1'), 10, dataTransfer);
    expect(row('s_o1')).toHaveClass('drop-inside');
    expect(row('s_o1')).not.toHaveClass('drop-bad');
    await act(async () => void drag('drop', row('s_o1'), 10, dataTransfer));
    const o1 = doc.test.steps[1];
    const added = o1?.type === 'ui.pageContext' ? o1.steps[3] : undefined;
    expect(added).toMatchObject({
      type: 'ui.action',
      target: { kind: 'sfField', object: 'Lead', field: 'Email', section: null },
      interaction: 'set',
      value: { type: 'text', expr: '' },
    });
    expect(JSON.stringify(added)).not.toMatch(/xpath|css=|selector/i);
  });

  it('drags with a drop guide and refuses forbidden drops', async () => {
    await open();
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.click(row('s_a3'));
    fireEvent.dragStart(row('s_a3'), { dataTransfer });
    drag('dragOver', row('s_a1'), 3, dataTransfer);
    expect(row('s_a1')).toHaveClass('drop-before');
    expect(row('s_a1')).not.toHaveClass('drop-bad');
    await act(async () => void drag('drop', row('s_a1'), 3, dataTransfer));
    expect(ids()).toEqual(['s_c1', 's_o1', 's_a3', 's_a1', 's_a2', 's_v1']);

    // A UI action dropped next to a top-level step would leave its Page Context.
    fireEvent.dragStart(row('s_a2'), { dataTransfer });
    drag('dragOver', row('s_v1'), 15, dataTransfer);
    expect(row('s_v1')).toHaveClass('drop-after', 'drop-bad');
    expect(row('s_v1')).toHaveAttribute('title', expect.stringMatching(/Page Context/));
    await act(async () => void drag('drop', row('s_v1'), 15, dataTransfer));
    expect(window.saral.docApply).toHaveBeenCalledTimes(1);

    // Into a container: middle of the row.
    fireEvent.dragStart(row('s_v1'), { dataTransfer });
    drag('dragOver', row('s_o1'), 10, dataTransfer);
    expect(row('s_o1')).toHaveClass('drop-inside');
    expect(row('s_o1')).not.toHaveClass('drop-bad');
  });

  it('adds a step through the searchable palette, opens its form, and edits it as YAML', async () => {
    await open();
    fireEvent.click(row('s_v1'));
    fireEvent.click(screen.getByRole('button', { name: 'Add step after' }));
    const palette = screen.getByRole('dialog', { name: 'Step palette' });
    const search = within(palette).getByRole('searchbox', { name: 'Search steps' });
    fireEvent.change(search, { target: { value: 'soql' } });
    expect(
      within(palette)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Salesforce Query sf.query']);
    await act(async () => void fireEvent.keyDown(search, { key: 'Enter' }));
    expect(doc.test.steps.map((s) => s.type)).toEqual([
      'ui.connect',
      'ui.pageContext',
      'setValues',
      'sf.query',
    ]);
    // The new step opens in the properties form with its first field focused — no YAML dialog.
    const props = screen.getByRole('complementary', { name: 'Properties' });
    expect(props).toHaveTextContent('Salesforce Query');
    expect(document.activeElement).toBe(within(props).getByRole('textbox', { name: 'Connection' }));
    expect(screen.queryByRole('dialog', { name: 'Edit step YAML' })).toBeNull();

    // "Edit as YAML" swaps in the raw editor.
    fireEvent.click(within(props).getByRole('checkbox', { name: 'Edit as YAML' }));
    const yaml = await screen.findByRole('textbox', { name: 'Step YAML' });
    expect((yaml as HTMLTextAreaElement).value).toContain('connection: A');

    fireEvent.change(yaml, { target: { value: 'type: sf.query\nconnection: A\nsoql: ""\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByRole('region', { name: 'Step errors' })).toHaveTextContent('soql');

    fireEvent.change(yaml, {
      target: {
        value: `id: ${must(doc.test.steps[3]).id}\ntype: sf.query\nconnection: A\nsoql: SELECT Id FROM Lead\n`,
      },
    });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Apply' })));
    expect(screen.queryByRole('group', { name: 'Edit step YAML' })).toBeNull();
    expect(doc.test.steps[3]).toMatchObject({ soql: 'SELECT Id FROM Lead' });
    expect(screen.getByRole('textbox', { name: 'SOQL' })).toHaveValue('SELECT Id FROM Lead');
  });

  it('shows placement errors from the palette', async () => {
    await open();
    fireEvent.click(row('s_a1'));
    fireEvent.click(screen.getByRole('button', { name: 'Add step after' }));
    const search = screen.getByRole('searchbox', { name: 'Search steps' });
    fireEvent.change(search, { target: { value: 'navigate' } });
    await act(async () => void fireEvent.keyDown(search, { key: 'Enter' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot go inside a Page Context/);
  });

  it('renames a group inline with F2', async () => {
    await open();
    fireEvent.click(row('s_v1'));
    await act(async () => void fireEvent.keyDown(editor(), { key: 'g', ctrlKey: true }));
    await act(async () => void fireEvent.keyDown(editor(), { key: 'F2' }));
    const input = screen.getByRole('textbox', { name: 'Step name' });
    fireEvent.change(input, { target: { value: 'Setup' } });
    await act(async () => void fireEvent.keyDown(input, { key: 'Enter' }));
    expect(tree()).toHaveTextContent('Group: Setup');
  });
});

describe('collapse / expand', () => {
  beforeEach(() => localStorage.clear());
  const kids = () => item('s_o1').querySelectorAll('[data-step-id]').length - 1;

  it('collapses with the chevron, remembers it per test, and expands all / collapses all', async () => {
    await open();
    expect(kids()).toBe(3);
    expect(item('s_o1')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse s_o1' }));
    expect(kids()).toBe(0);
    expect(item('s_o1')).toHaveAttribute('aria-expanded', 'false');
    expect(row('s_o1')).toHaveTextContent('3 steps');
    expect(localStorage.getItem('saral.tree.collapsed:/p:t.test.yaml')).toBe('["s_o1"]');

    // Reopening the test keeps it collapsed.
    cleanup();
    await open();
    expect(kids()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(kids()).toBe(3);
    expect(screen.getByRole('button', { name: 'Expand all' })).toBeDisabled();
    await act(
      async () => void fireEvent.keyDown(editor(), { key: '[', ctrlKey: true, shiftKey: true }),
    );
    expect(kids()).toBe(0);
    await act(
      async () => void fireEvent.keyDown(editor(), { key: ']', ctrlKey: true, shiftKey: true }),
    );
    expect(kids()).toBe(3);
    expect(localStorage.getItem('saral.tree.collapsed:/p:t.test.yaml')).toBeNull();
  });

  it('← / → collapse, expand and move between parent and child; ↑/↓ skip hidden steps', async () => {
    await open();
    fireEvent.click(row('s_a2'));
    await act(async () => void fireEvent.keyDown(editor(), { key: 'ArrowLeft' }));
    expect(row('s_o1')).toHaveClass('focus');
    await act(async () => void fireEvent.keyDown(editor(), { key: 'ArrowLeft' }));
    expect(kids()).toBe(0);
    await act(async () => void fireEvent.keyDown(editor(), { key: 'ArrowDown' }));
    expect(row('s_v1')).toHaveClass('focus');
    await act(async () => void fireEvent.keyDown(editor(), { key: 'ArrowUp' }));
    await act(async () => void fireEvent.keyDown(editor(), { key: 'ArrowRight' }));
    expect(kids()).toBe(3);
    await act(async () => void fireEvent.keyDown(editor(), { key: 'ArrowRight' }));
    expect(row('s_a1')).toHaveClass('focus');
  });

  it('reveals a step added inside a collapsed container', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse s_o1' }));
    fireEvent.click(row('s_o1'));
    fireEvent.click(screen.getByRole('button', { name: 'Add child step' }));
    const search = screen.getByRole('searchbox', { name: 'Search steps' });
    fireEvent.change(search, { target: { value: 'ui action' } });
    await act(async () => void fireEvent.keyDown(search, { key: 'Enter' }));
    expect(kids()).toBe(4);
  });

  it('opens a collapsed container when a drag hovers over it', async () => {
    vi.useFakeTimers();
    try {
      await act(async () => {
        render(<TestViewer root="/p" path="t.test.yaml" />);
        await vi.runOnlyPendingTimersAsync();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Collapse s_o1' }));
      const dt = { setData: () => undefined, effectAllowed: '', dropEffect: '' };
      fireEvent.dragStart(row('s_v1'), { dataTransfer: dt });
      drag('dragOver', row('s_o1'), 10, dt);
      expect(kids()).toBe(0);
      await act(async () => void vi.advanceTimersByTime(800));
      expect(kids()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('recovered drafts', () => {
  it('offers Restore / Discard for a recovered draft', async () => {
    const restored = TestCaseSchema.parse({ ...sample(), name: 'Recovered' });
    const b = window.saral as unknown as Record<string, unknown>;
    b['docOpen'] = vi.fn(async () => ({
      ok: true,
      state: state(),
      draft: { savedAt: '2026-12-09T10:00:00.000Z', stale: true, error: null },
    }));
    b['docRestoreDraft'] = vi.fn(async () => {
      doc.apply('Restore unsaved changes', () => ({ test: restored }));
      return state();
    });
    const onResolved = vi.fn();
    render(<TestViewer root="/p" path="t.test.yaml" onDraftResolved={onResolved} />);
    const banner = await screen.findByRole('group', { name: 'Recovered changes' });
    expect(banner).toHaveTextContent('were recovered');
    expect(banner).toHaveTextContent('The file changed on disk since');
    await act(
      async () => void fireEvent.click(within(banner).getByRole('button', { name: 'Restore' })),
    );
    expect(screen.queryByRole('group', { name: 'Recovered changes' })).toBeNull();
    expect(screen.getByRole('heading', { name: /Recovered/ })).toBeInTheDocument();
    expect(onResolved).toHaveBeenCalledOnce();
    expect(doc.state()).toMatchObject({ dirty: true, undoLabel: 'Restore unsaved changes' });
  });

  it('an invalid draft can only be discarded', async () => {
    const b = window.saral as unknown as Record<string, unknown>;
    const discard = vi.fn(async () => null);
    b['docDiscardDraft'] = discard;
    b['docOpen'] = vi.fn(async () => ({
      ok: true,
      state: state(),
      draft: {
        savedAt: '2026-12-09T10:00:00.000Z',
        stale: false,
        error: {
          file: 't (recovered draft)',
          issues: [{ path: 'name', message: 'bad', line: 0, column: 0 }],
        },
      },
    }));
    render(<TestViewer root="/p" path="t.test.yaml" />);
    const banner = await screen.findByRole('group', { name: 'Recovered changes' });
    expect(within(banner).queryByRole('button', { name: 'Restore' })).toBeNull();
    await act(
      async () => void fireEvent.click(within(banner).getByRole('button', { name: 'Discard' })),
    );
    expect(discard).toHaveBeenCalledWith('/p', 't.test.yaml');
  });
});
