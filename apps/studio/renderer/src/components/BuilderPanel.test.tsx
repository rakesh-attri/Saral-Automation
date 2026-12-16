import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiActionStepSchema } from '@saral/model';
import type { DraftStep } from '@saral/recorder';
import type { SaralBridge } from '../../../shared/ipc';
import { BuilderPanel } from './BuilderPanel';
import { BuilderRecording } from './BuilderRecording';

const SECTIONS = [
  ['location', 'Location'],
  ['element', 'Element'],
  ['action', 'Action'],
  ['timing', 'Timing'],
  ['behaviour', 'Behaviour'],
] as const;

const builder = {
  root: '/p',
  connection: 'AdminDev',
  relPath: 'tests/a.test.yaml',
  url: 'u',
  recordClicks: false,
};
const field = (apiName: string, label: string, dataType: string) => ({
  apiName,
  label,
  dataType,
  length: null,
  precision: null,
  scale: null,
  required: apiName === 'Status',
  createable: true,
  updateable: true,
  calculated: false,
  custom: false,
  nameField: false,
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
});
const draft: DraftStep = {
  action: 'addStep',
  pageContext: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
  subContext: ['Modal: New Lead'],
  frame: null,
  target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
  field: field('Status', 'Status', 'Picklist'),
  picklistValues: ['Open - Not Contacted', 'Working - Contacted'],
  valueType: 'picklist',
  interaction: 'set',
  value: 'Open - Not Contacted',
  locatorCandidates: [{ strategy: 'selectionName', query: 'locator(x)', count: 1 }],
  row: null,
  poCandidates: [],
  poName: '',
};

let add: ReturnType<typeof vi.fn>;
beforeEach(() => {
  add = vi.fn().mockResolvedValue({
    test: { id: 't_a', name: 'a', tags: [], steps: [] },
    stepId: 's_1234',
    status: 'Done · field Lead.Status → selectionName in modal',
    passed: true,
  });
  window.saral = {
    metadataObject: vi.fn().mockResolvedValue({
      apiName: 'Lead',
      fields: [field('Status', 'Status', 'Picklist'), field('Company', 'Company', 'String')],
    }),
    builderAdd: add,
    builderTestLocator: vi
      .fn()
      .mockResolvedValue({ strategy: 'selectionName', count: 1, message: 'Resolved ✓ 1 match' }),
    builderRefreshLocators: vi.fn().mockResolvedValue([]),
  } as unknown as SaralBridge;
});

describe('BuilderPanel', () => {
  it('shows the five sections for a draft and Add & Run on Enter', async () => {
    const onAdded = vi.fn();
    render(
      <BuilderPanel
        builder={builder}
        draft={draft}
        selectedStepId="s_7f2b"
        onAdded={onAdded}
        onClose={() => undefined}
      />,
    );
    for (const [id, title] of SECTIONS)
      expect(
        screen.getByTestId(`recorder-section-${id}`).querySelector(':scope > summary'),
      ).toHaveTextContent(title);
    expect(screen.getByText(/Lead · New/)).toBeInTheDocument();
    expect(screen.getByLabelText('Sub-context')).toHaveTextContent('Modal: New Lead');
    await screen.findByRole('option', { name: 'Company (Company)' });
    const interaction = screen.getByLabelText('Interaction');
    expect(interaction).toHaveDisplayValue('Set');
    expect(screen.getByRole('option', { name: 'Select by position' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Click and confirm' })).toBeNull();
    expect(screen.getByLabelText('Field metadata')).toHaveTextContent('required');

    const value = screen.getByDisplayValue('Open - Not Contacted');
    fireEvent.change(value, { target: { value: '{status}' } });
    fireEvent.submit(value.closest('form') as HTMLFormElement);
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0]?.[0]).toMatchObject({
      run: true,
      selectedId: 's_7f2b',
      step: { interaction: 'set', value: { type: 'picklist', expr: '{status}' } },
    });
    expect(await screen.findByRole('status')).toHaveTextContent('selectionName');
    expect(onAdded).toHaveBeenCalledWith(expect.anything(), 's_1234');
  });

  it('Add saves without running; Test locator reports the match', async () => {
    render(
      <BuilderPanel
        builder={builder}
        draft={draft}
        selectedStepId={null}
        onAdded={() => undefined}
        onClose={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Test locator' }));
    expect(await screen.findByRole('status')).toHaveTextContent('1 match');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0]?.[0]).toMatchObject({ run: false });
  });

  it('saves an unknown element to a page object, then targets it, and shows the idle hint', async () => {
    const counts = vi.fn().mockResolvedValue({ counts: [2, 1], errors: [null, null] });
    const addEl = vi.fn().mockResolvedValue({});
    Object.assign(window.saral, {
      listPageObjects: vi
        .fn()
        .mockResolvedValue([{ path: 'pageobjects/Inv.po.yaml', name: 'Inv' }]),
      builderTestPoLocators: counts,
      addPoElement: addEl,
    });
    const { rerender } = render(
      <BuilderPanel
        builder={builder}
        draft={{
          ...draft,
          pageContext: { kind: 'vf', page: 'Invoices', recordType: null },
          target: { kind: 'unknown', description: 'input "Ref"' },
          value: 'x',
          poCandidates: [
            { kind: 'css', value: 'input' },
            { kind: 'id', value: 'ref' },
          ],
          poName: 'ref',
        }}
        selectedStepId={null}
        onAdded={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Add & Run' })).toBeDisabled();
    expect(screen.getByLabelText('Page object path')).toHaveValue('pageobjects/Invoices.po.yaml');
    await waitFor(() => expect(screen.getByLabelText('Locator 2 matches')).toHaveTextContent('1'));
    expect(counts).toHaveBeenCalledWith(
      [
        { kind: 'css', value: 'input' },
        { kind: 'id', value: 'ref' },
      ],
      null,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to page object' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add & Run' })).toBeEnabled());
    expect(addEl).toHaveBeenCalledWith(
      builder.root,
      'pageobjects/Invoices.po.yaml',
      expect.objectContaining({ name: 'ref', valueType: 'text' }),
      null,
    );
    expect(screen.getByText(/Page object/)).toBeInTheDocument();
    rerender(
      <BuilderPanel
        key="idle"
        builder={builder}
        draft={null}
        selectedStepId={null}
        onAdded={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByText(/Right-click an element/)).toBeInTheDocument();
  });
});

describe('BuilderPanel · Re-run Step and assert modifiers', () => {
  const existing = {
    stepId: 's_9a1c',
    pageContext: draft.pageContext,
    step: UiActionStepSchema.parse({
      id: 's_9a1c',
      type: 'ui.action',
      target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
      interaction: 'set',
      value: { type: 'picklist', expr: 'Open - Not Contacted' },
    }),
  };

  it('loads an existing step; Enter = Save & Run replaces it in place, Save does not run', async () => {
    const rerun = vi.fn().mockResolvedValue({
      test: { id: 't_a', name: 'a', tags: [], steps: [] },
      stepId: 's_9a1c',
      status: 'Done (12 ms)',
      passed: true,
    });
    window.saral = {
      ...window.saral,
      builderRerun: rerun,
      metadataPicklists: vi.fn().mockResolvedValue([
        {
          field: 'Status',
          recordTypeId: '012000000000000AAA',
          defaultValue: null,
          controllerValues: {},
          values: [{ value: 'Working', label: 'Working - Contacted', validFor: [] }],
        },
      ]),
    } as unknown as SaralBridge;
    const cancel = vi.fn();
    render(
      <BuilderPanel
        builder={builder}
        draft={null}
        existing={existing}
        onCancelExisting={cancel}
        selectedStepId={null}
        onAdded={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByRole('form', { name: 'Re-run Step' })).toBeInTheDocument();
    expect(screen.queryByTestId('recorder-section-location')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save & Run' })).toBeInTheDocument();
    const value = screen.getByDisplayValue('Open - Not Contacted');
    fireEvent.change(value, { target: { value: 'Working - Contacted' } });
    fireEvent.submit(value.closest('form') as HTMLFormElement);
    await waitFor(() => expect(rerun).toHaveBeenCalledOnce());
    expect(rerun.mock.calls[0]?.[0]).toMatchObject({
      stepId: 's_9a1c',
      run: true,
      step: { id: 's_9a1c', value: { type: 'picklist', expr: 'Working - Contacted' } },
    });
    expect(add).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Done');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rerun).toHaveBeenCalledTimes(2));
    expect(rerun.mock.calls[1]?.[0]).toMatchObject({ run: false });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('Action section: Ignore case for text checks, Number locale for compare operators', async () => {
    render(
      <BuilderPanel
        builder={builder}
        draft={{ ...draft, interaction: 'assert', action: 'addAssertion' }}
        selectedStepId={null}
        onAdded={() => undefined}
        onClose={() => undefined}
      />,
    );
    fireEvent.click(screen.getByLabelText('Ignore case'));
    expect(screen.queryByLabelText('Number locale')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0]?.[0].step.assertion).toMatchObject({ op: 'equals', ignoreCase: true });

    fireEvent.change(screen.getByLabelText('Assertion'), { target: { value: 'greaterOrEqual' } });
    expect(screen.queryByLabelText('Ignore case')).toBeNull();
    fireEvent.change(screen.getByLabelText('Number locale'), { target: { value: 'de-DE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls[1]?.[0].step.assertion).toMatchObject({
      op: 'greaterOrEqual',
      locale: 'de-DE',
    });
  });
});

describe('BuilderRecording', () => {
  const list = { kind: 'sfList', object: 'Lead', recordType: null } as const;
  const view = { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null } as const;
  it('toggles Record clicks, accepts / ignores proposals and stores the record id', async () => {
    const acceptNav = vi.fn().mockResolvedValue({ test: { steps: [] }, stepId: 's_n1' });
    const store = vi.fn().mockResolvedValue({ test: { steps: [] } });
    const setClicks = vi.fn().mockResolvedValue({ ...builder, recordClicks: true });
    window.saral = {
      builderAcceptNav: acceptNav,
      builderStoreRecordId: store,
      builderSetRecordClicks: setClicks,
    } as unknown as SaralBridge;
    const onBuilder = vi.fn();
    const dismiss = vi.fn();
    const dismissOffer = vi.fn();
    const onAdded = vi.fn();
    render(
      <BuilderRecording
        builder={builder}
        proposals={[
          {
            id: 'p1',
            kind: 'navigate',
            to: { kind: 'list', object: 'Lead', filter: 'Recent' },
            page: list,
            label: 'Navigate · Lead · List (Recent)',
          },
          {
            id: 'p2',
            kind: 'navigate',
            to: { kind: 'record', object: 'Lead', recordId: '00Q000000000001AAA', mode: 'view' },
            page: view,
            hardCodedId: true,
            label: 'x',
          },
        ]}
        offers={[{ stepId: 's_save', object: 'Lead', recordId: '00Q000000000001AAA' }]}
        selectedStepId="s_sel"
        onBuilder={onBuilder}
        onDismissProposal={dismiss}
        onDismissOffer={dismissOffer}
        onAdded={onAdded}
      />,
    );
    fireEvent.click(screen.getByLabelText('Record clicks'));
    await waitFor(() =>
      expect(onBuilder).toHaveBeenCalledWith(expect.objectContaining({ recordClicks: true })),
    );
    expect(setClicks).toHaveBeenCalledWith(true);

    // Hard-coded id warns until a variable is used.
    const rec = screen.getByRole('group', { name: /Proposal Navigate · Lead · View/ });
    expect(rec).toHaveTextContent('Hard-coded record id');
    fireEvent.change(screen.getByDisplayValue('00Q000000000001AAA'), {
      target: { value: '{LastRecordId}' },
    });
    expect(rec).not.toHaveTextContent('Hard-coded record id');

    const card = screen.getByRole('group', { name: 'Proposal Navigate · Lead · List (Recent)' });
    fireEvent.click(within(card).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(acceptNav).toHaveBeenCalledOnce());
    expect(acceptNav.mock.calls[0]).toEqual([
      { kind: 'navigate', to: { kind: 'list', object: 'Lead', filter: 'Recent' }, page: list },
      's_sel',
    ]);
    expect(dismiss).toHaveBeenCalledWith('p1');
    expect(onAdded).toHaveBeenCalledWith(expect.anything(), 's_n1');

    // Flip to Page context: no navigate target is sent.
    fireEvent.click(within(rec).getByLabelText('Page context'));
    fireEvent.click(within(rec).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(acceptNav).toHaveBeenCalledTimes(2));
    expect(acceptNav.mock.calls[1]?.[0]).toEqual({ kind: 'pageContext', page: view });

    const offer = screen.getByRole('group', { name: 'Store record id' });
    expect(within(offer).getByLabelText('Variable name')).toHaveValue('LastRecordId');
    fireEvent.click(within(offer).getByRole('button', { name: 'Store' }));
    await waitFor(() =>
      expect(store).toHaveBeenCalledWith('s_save', 'LastRecordId', '00Q000000000001AAA'),
    );
    expect(dismissOffer).toHaveBeenCalledWith('s_save');
  });
});
