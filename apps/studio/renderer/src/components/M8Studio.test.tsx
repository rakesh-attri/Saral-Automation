import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestCaseSchema, TestDocument, TreeOpSchema, type TestCase } from '@saral/model';
import type { DocStateDto, ProjectFileDto, SaralBridge } from '../../../shared/ipc';
import { TestViewer } from './TestViewer';
import { DataFileViewer } from './DataFileViewer';
import { ProjectExplorer } from './ProjectExplorer';
import { FIELD_DRAG_TYPE, OBJECT_DRAG_TYPE, TEST_DRAG_TYPE } from '../fieldDrag';

const sample = (): TestCase =>
  TestCaseSchema.parse({
    id: 't_x',
    name: 'Caller',
    steps: [
      { id: 's_c', type: 'sf.create', connection: 'A', object: 'Lead', fields: { LastName: 'x' } },
      { id: 's_v', type: 'setValues', values: [{ name: 'Total', expr: '1' }] },
    ],
  });

let doc: TestDocument;
const state = (selection?: string[]): DocStateDto => ({
  root: '/p',
  relPath: 'tests/Caller.test.yaml',
  test: doc.test,
  ...doc.state(),
  ...(selection ? { selection } : {}),
});
const reusable = TestCaseSchema.parse({
  id: 't_r',
  name: 'Create Lead',
  reusable: true,
  inputs: { LastName: { required: true }, Company: {} },
  outputs: ['LeadId'],
  steps: [],
});

beforeEach(() => {
  doc = new TestDocument(sample());
  window.saral = {
    docOpen: vi.fn(async () => ({ ok: true, state: state() })),
    docApply: vi.fn(async (_r: string, _p: string, op: unknown) => {
      const r = doc.applyOp(TreeOpSchema.parse(op));
      return state(r.selection);
    }),
    docUndo: vi.fn(async () => (doc.undo(), state())),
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
    readTest: vi.fn(async () => ({ ok: true, test: reusable })),
    findUsages: vi.fn(async () => [
      { path: 'tests/Caller.test.yaml', stepId: 's_v', trail: [], what: 'stores Total' },
    ]),
    dataPreview: vi.fn(async (_r: string, _p: string, sheet: string | null) => ({
      sheets: ['Leads', 'Other'],
      sheet: sheet ?? 'Leads',
      columns: ['LastName', 'Company'],
      rows: [{ LastName: 'Ada', Company: 'M8 A' }],
      total: 5,
    })),
  } as unknown as SaralBridge;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 0,
    height: 20,
  } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (id: string) => document.querySelector(`[data-step-id="${id}"]`) as HTMLElement;
const drag = (kind: 'dragOver' | 'drop', el: HTMLElement, y: number, dataTransfer: object) => {
  const ev = createEvent[kind](el, { dataTransfer });
  Object.defineProperty(ev, 'clientY', { value: y });
  fireEvent(el, ev);
};
const dt = (type: string, data: string) => ({
  types: [type],
  getData: (t: string) => (t === type ? data : ''),
  dropEffect: '',
});
async function open() {
  render(<TestViewer root="/p" path="tests/Caller.test.yaml" dataFiles={['data/leads.xlsx']} />);
  await screen.findByRole('tree', { name: 'Steps' });
}

describe('Studio M8: drops', () => {
  it('a field dropped on a Salesforce Create joins its fields', async () => {
    await open();
    const t = dt(
      FIELD_DRAG_TYPE,
      JSON.stringify({ object: 'Lead', field: 'Company', valueType: 'text' }),
    );
    drag('dragOver', row('s_c'), 10, t);
    expect(row('s_c')).not.toHaveClass('drop-bad');
    await act(async () => void drag('drop', row('s_c'), 10, t));
    expect(doc.test.steps[0]).toMatchObject({ fields: { LastName: 'x', Company: '' } });
  });
  it('an object dropped adds a Salesforce Create', async () => {
    await open();
    const t = dt(OBJECT_DRAG_TYPE, 'Account');
    drag('dragOver', row('s_v'), 15, t);
    await act(async () => void drag('drop', row('s_v'), 15, t));
    expect(doc.test.steps[2]).toMatchObject({
      type: 'sf.create',
      object: 'Account',
      connection: 'A',
    });
  });
  it('a test dragged from the explorer becomes a Call Test with its inputs and outputs', async () => {
    await open();
    const t = dt(TEST_DRAG_TYPE, 'tests/reusable/CreateLead.test.yaml');
    const tree = screen.getByRole('tree', { name: 'Steps' });
    fireEvent(tree, createEvent.dragOver(tree, { dataTransfer: t }));
    await act(async () => void fireEvent(tree, createEvent.drop(tree, { dataTransfer: t })));
    expect(doc.test.steps[2]).toMatchObject({
      type: 'callTest',
      test: 'tests/reusable/CreateLead.test.yaml',
      inputs: { LastName: '', Company: '' },
      outputs: { LeadId: 'LeadId' },
    });
  });
});

describe('Studio M8: Test settings and Find Usages', () => {
  it('edits the Data source in Test settings as one undo entry', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Test settings' }));
    const panel = screen.getByRole('region', { name: 'Test settings' });
    expect(within(panel).getByText(/data\/leads\.xlsx/)).toBeInTheDocument();
    const onError = within(panel).getByRole('combobox', { name: /Error/i });
    fireEvent.change(onError, { target: { value: 'continue' } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
      await Promise.resolve();
    });
    expect(doc.test.onError).toBe('continue');
    expect(doc.state().undoLabel).toMatch(/^Edit test settings/);
  });
  it('finds usages of a step type and of a variable from the step menu', async () => {
    await open();
    fireEvent.contextMenu(row('s_v'));
    const menu = screen.getByRole('menu', { name: 'Step menu' });
    expect(within(menu).getByText('Find Usages of Set Values steps')).toBeInTheDocument();
    await act(
      async () => void fireEvent.click(within(menu).getByText('Find Usages of variable Total')),
    );
    expect(window.saral.findUsages).toHaveBeenCalledWith('/p', { kind: 'variable', name: 'Total' });
    expect(
      await screen.findByRole('region', { name: 'Usages of variable Total' }),
    ).toHaveTextContent('stores Total');
  });
});

describe('Studio M8: data files', () => {
  it('shows the first rows of a sheet and switches sheets', async () => {
    const find = vi.fn();
    render(<DataFileViewer root="/p" path="data/leads.xlsx" onFindUsages={find} />);
    const table = await screen.findByRole('table', { name: 'Data preview' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((c) => c.textContent),
    ).toEqual(['#', 'LastName', 'Company']);
    expect(screen.getByText(/5 rows \(first 1 shown\)/)).toBeInTheDocument();
    await act(
      async () =>
        void fireEvent.change(screen.getByRole('combobox', { name: 'Sheet' }), {
          target: { value: 'Other' },
        }),
    );
    expect(window.saral.dataPreview).toHaveBeenLastCalledWith('/p', 'data/leads.xlsx', 'Other');
    fireEvent.click(screen.getByRole('button', { name: 'Find Usages' }));
    expect(find).toHaveBeenCalled();
  });
  it('explorer: tests drag, tests and data files offer Find Usages', () => {
    const files: ProjectFileDto[] = [
      { path: 'tests/reusable/CreateLead.test.yaml', kind: 'test', hasError: false },
      { path: 'data/leads.xlsx', kind: 'data', hasError: false },
    ];
    const find = vi.fn();
    render(
      <ProjectExplorer
        files={files}
        selected={null}
        onSelect={() => undefined}
        onFindUsages={find}
      />,
    );
    const test = screen.getByRole('button', { name: /CreateLead\.test\.yaml/ });
    expect(test).toHaveAttribute('draggable', 'true');
    const setData = vi.fn();
    fireEvent.dragStart(test, { dataTransfer: { setData, effectAllowed: '' } });
    expect(setData).toHaveBeenCalledWith(TEST_DRAG_TYPE, 'tests/reusable/CreateLead.test.yaml');
    fireEvent.contextMenu(screen.getByRole('button', { name: /leads\.xlsx/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Find Usages' }));
    expect(find).toHaveBeenCalledWith('data/leads.xlsx', 'data');
  });
});
