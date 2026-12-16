import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestCaseSchema, TestDocument, TreeOpSchema, locate, type TestCase } from '@saral/model';
import type { DocStateDto, SaralBridge } from '../../../../shared/ipc';
import { TestViewer } from '../TestViewer';

const SECTIONS = [
  ['location', 'Location'],
  ['element', 'Element'],
  ['action', 'Action'],
  ['timing', 'Timing'],
  ['behaviour', 'Behaviour'],
] as const;

const lead = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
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
        steps: [
          {
            id: 's_a2',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'Company', section: null },
            interaction: 'set',
            value: { type: 'text', expr: 'Acme' },
          },
        ],
      },
    ],
  });

let doc: TestDocument;
let applied: unknown[];
const state = (selection?: string[]): DocStateDto => ({
  root: '/p',
  relPath: 't.test.yaml',
  test: doc.test,
  ...doc.state(),
  ...(selection ? { selection } : {}),
});

beforeEach(() => {
  localStorage.clear();
  doc = new TestDocument(sample());
  applied = [];
  window.saral = {
    docOpen: vi.fn(async () => ({ ok: true, state: state() })),
    docApply: vi.fn(async (_r: string, _p: string, op: unknown) => {
      applied.push(op);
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
});
afterEach(() => vi.restoreAllMocks());

const row = (id: string) => document.querySelector(`[data-step-id="${id}"]`) as HTMLElement;
const props = () => screen.getByRole('complementary', { name: 'Properties' });

async function open() {
  render(<TestViewer root="/p" path="t.test.yaml" />);
  await screen.findByRole('tree', { name: 'Steps' });
}

describe('properties panel', () => {
  it('adds Set Values from the palette and fills it in the form — no YAML', async () => {
    await open();
    fireEvent.click(row('s_o1'));
    fireEvent.click(screen.getByRole('button', { name: 'Add step after' }));
    const search = screen.getByRole('searchbox', { name: 'Search steps' });
    fireEvent.change(search, { target: { value: 'set values' } });
    await act(async () => void fireEvent.keyDown(search, { key: 'Enter' }));
    const added = doc.test.steps[2];
    expect(added?.type).toBe('setValues');
    const id = added?.id ?? '';

    const form = props();
    expect(form).toHaveTextContent('Set Values');
    const name = within(form).getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(name);

    // An invalid name shows the schema's message and is not applied.
    fireEvent.change(name, { target: { value: '1bad' } });
    expect(await within(form).findByText('Variable names are letters, digits and _')).toBeVisible();
    await new Promise((r) => setTimeout(r, 400));
    expect(applied.filter((o) => (o as { kind: string }).kind === 'replace')).toHaveLength(0);

    fireEvent.change(name, { target: { value: 'companyName' } });
    const value = within(form).getByRole('textbox', { name: 'Value' });
    fireEvent.change(value, { target: { value: 'Saral' } });
    fireEvent.change(value, { target: { value: 'Saral {UniqueId()}' } });
    await waitFor(() =>
      expect(locate(doc.test.steps, id)?.step).toMatchObject({
        values: [{ name: 'companyName', expr: 'Saral {UniqueId()}', scope: 'test' }],
      }),
    );
    const replaces = applied.filter((o) => (o as { kind: string }).kind === 'replace');
    expect(replaces.at(-1)).toMatchObject({
      coalesce: `props:${id}:values.0.expr`,
      field: 'Value',
    });
    // Typing into one field is one undo step.
    expect(doc.state().undoLabel).toBe('Edit Set Values · Value');
    await act(async () => void fireEvent.keyDown(row(id), { key: 'z', ctrlKey: true }));
    expect(locate(doc.test.steps, id)?.step).toMatchObject({
      values: [{ name: 'companyName', expr: '' }],
    });
    await act(async () => void fireEvent.keyDown(row(id), { key: 'y', ctrlKey: true }));

    // A second variable through the array editor.
    fireEvent.click(within(form).getByRole('button', { name: 'Add value' }));
    const second = within(form).getByRole('group', { name: 'Values 2' });
    fireEvent.change(within(second).getByRole('textbox', { name: 'Name' }), {
      target: { value: 'other' },
    });
    await waitFor(() =>
      expect(locate(doc.test.steps, id)?.step).toMatchObject({
        values: [{ name: 'companyName' }, { name: 'other', expr: '' }],
      }),
    );
    expect(screen.queryByRole('dialog', { name: 'Edit step YAML' })).toBeNull();

    // The YAML view shows the same step.
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Edit as YAML' }));
    const yaml = (await screen.findByRole('textbox', { name: 'Step YAML' })) as HTMLTextAreaElement;
    expect(yaml.value).toContain('name: companyName');
    expect(yaml.value).toContain('expr: Saral {UniqueId()}');
  });

  it('edits a UI action through the five Builder sections', async () => {
    await open();
    fireEvent.click(row('s_a2'));
    const form = props();
    for (const [id, title] of SECTIONS)
      expect(
        within(form).getByTestId(`recorder-section-${id}`).querySelector(':scope > summary'),
      ).toHaveTextContent(title);
    expect(form).toHaveTextContent('Lead · New');
    expect(within(form).getByLabelText('Interaction')).toHaveDisplayValue('Set');

    fireEvent.change(within(form).getByRole('textbox', { name: 'Value' }), {
      target: { value: '{companyName}' },
    });
    await waitFor(() =>
      expect(locate(doc.test.steps, 's_a2')?.step).toMatchObject({
        value: { type: 'text', expr: '{companyName}' },
      }),
    );
    fireEvent.change(within(form).getByRole('spinbutton', { name: 'Timeout (ms)' }), {
      target: { value: '45000' },
    });
    fireEvent.change(within(form).getByLabelText('Wait after'), { target: { value: 'sleep' } });
    await waitFor(() =>
      expect(locate(doc.test.steps, 's_a2')?.step).toMatchObject({
        waits: { timeoutMs: 45000, after: 'custom', afterCustom: { kind: 'sleep', ms: 1000 } },
      }),
    );
    // Switching to a check removes the value and adds an assertion.
    fireEvent.change(within(form).getByLabelText('Interaction'), { target: { value: 'assert' } });
    await waitFor(() =>
      expect(locate(doc.test.steps, 's_a2')?.step).toMatchObject({
        interaction: 'assert',
        assertion: { op: 'equals', expected: '{companyName}' },
      }),
    );
    expect(locate(doc.test.steps, 's_a2')?.step).not.toHaveProperty('value');

    // "Edit Page Context step" selects the container, whose page is edited in its own form.
    fireEvent.click(within(form).getByRole('button', { name: 'Edit Page Context step' }));
    expect(props()).toHaveTextContent('UI Page Context');
    expect(within(props()).getByRole('textbox', { name: 'Object' })).toHaveValue('Lead');
  });

  it('Save applies a pending edit first', async () => {
    await open();
    fireEvent.click(row('s_c1'));
    fireEvent.change(within(props()).getByRole('textbox', { name: 'Connection' }), {
      target: { value: 'B' },
    });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    await waitFor(() => expect(doc.dirty).toBe(false));
    expect(doc.test.steps[0]).toMatchObject({ connection: 'B' });
  });

  it('shows a count for multi-selection', async () => {
    await open();
    fireEvent.click(row('s_c1'));
    fireEvent.click(row('s_a2'), { ctrlKey: true });
    expect(props()).toHaveTextContent('2 steps selected');
  });
});
