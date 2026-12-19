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
    metadataPicklists: vi.fn().mockResolvedValue([]),
  } as unknown as SaralBridge;
});

const panel = (over: Partial<Parameters<typeof BuilderPanel>[0]> = {}) => (
  <BuilderPanel
    builder={builder}
    draft={draft}
    selectedStepId={null}
    onAdded={() => undefined}
    onClose={() => undefined}
    {...over}
  />
);

describe('BuilderPanel · step card (M12a-2)', () => {
  it('shows the field, the action buttons and the picklist value up front; Enter = Save & Run', async () => {
    const onAdded = vi.fn();
    render(panel({ selectedStepId: 's_7f2b', onAdded }));
    expect(screen.getByRole('heading', { name: 'Lead · Status' })).toBeInTheDocument();
    expect(screen.getByText('Picklist · required')).toBeInTheDocument();
    const action = screen.getByRole('radiogroup', { name: 'Action' });
    expect(within(action).getByRole('radio', { name: 'Set' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(
      within(action)
        .getAllByRole('radio')
        .map((b) => b.textContent),
    ).toEqual(['Set', 'Assert', 'Click', 'Clear']);
    // The rest of the actions are under More; buttons-only actions are not offered.
    const more = screen.getByLabelText('More actions');
    expect(within(more).getByRole('option', { name: 'Select by position' })).toBeInTheDocument();
    expect(within(more).queryByRole('option', { name: 'Click and confirm' })).toBeNull();

    // The five sections are still there, under Advanced (collapsed, with a summary).
    const advanced = screen.getByText('Advanced').closest('details') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(screen.getByLabelText('Advanced summary')).toHaveTextContent(
      'Lead · New · auto waits · stop on error',
    );
    for (const [id, title] of SECTIONS)
      expect(
        within(advanced).getByTestId(`recorder-section-${id}`).querySelector(':scope > summary'),
      ).toHaveTextContent(title);
    expect(screen.getByLabelText('Sub-context')).toHaveTextContent('Modal: New Lead');
    expect(screen.getByLabelText('Start a new page section')).not.toBeChecked();
    await screen.findByRole('option', { name: 'Company (Company)' });

    // Picklist: a list of the values, the variable input one click away.
    const value = screen.getByRole('combobox', { name: 'Value' });
    expect(value).toHaveValue('Open - Not Contacted');
    fireEvent.change(value, { target: { value: 'Working - Contacted' } });
    fireEvent.submit(value.closest('form') as HTMLFormElement);
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0]?.[0]).toMatchObject({
      run: true,
      selectedId: 's_7f2b',
      step: { interaction: 'set', value: { type: 'picklist', expr: 'Working - Contacted' } },
    });
    expect(await screen.findByRole('status')).toHaveTextContent('selectionName');
    expect(onAdded).toHaveBeenCalledWith(expect.anything(), 's_1234');
    // After saving, the card closes.
    expect(screen.queryByRole('form', { name: 'New step' })).toBeNull();
    expect(screen.getByText('Record a step')).toBeInTheDocument();
  });

  it('Use a variable switches the picklist to the expression input', async () => {
    render(panel());
    fireEvent.click(screen.getByRole('button', { name: 'Use a variable' }));
    const value = screen.getByLabelText('Value', { selector: 'input' });
    fireEvent.change(value, { target: { value: '{status}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save step' }));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0]?.[0]).toMatchObject({
      run: false,
      step: { value: { type: 'picklist', expr: '{status}' } },
    });
  });

  it('Save step saves without running; Test locator reports the match; Cancel closes', async () => {
    render(panel());
    fireEvent.click(screen.getByRole('button', { name: 'Test locator' }));
    expect(await screen.findByRole('status')).toHaveTextContent('1 match');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'New step' })).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it('Assert: check, expected value and Use current value up front; Ignore case under Advanced', async () => {
    const read = vi.fn().mockResolvedValue('Working - Contacted');
    Object.assign(window.saral, { builderReadValue: read });
    const { unmount } = render(
      panel({ draft: { ...draft, interaction: 'assert', action: 'addAssertion' } }),
    );
    expect(
      within(screen.getByRole('radiogroup', { name: 'Action' })).getByRole('radio', {
        name: 'Assert',
      }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Check')).toHaveDisplayValue('equals');
    expect(screen.getByLabelText('Expected', { selector: 'input' })).toHaveValue(
      'Open - Not Contacted',
    );
    expect(screen.getByLabelText('Current value')).toHaveTextContent(
      'On page now: Open - Not Contacted',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use current value' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Expected', { selector: 'input' })).toHaveValue(
        'Working - Contacted',
      ),
    );
    expect(read).toHaveBeenCalledWith(draft.target, draft.pageContext, null);
    fireEvent.click(screen.getByLabelText('Ignore case'));
    expect(screen.queryByLabelText('Number locale')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save step' }));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0]?.[0].step.assertion).toMatchObject({
      op: 'equals',
      expected: 'Working - Contacted',
      ignoreCase: true,
    });
    unmount();

    render(panel({ draft: { ...draft, interaction: 'assert', action: 'addAssertion' } }));
    fireEvent.change(screen.getByLabelText('Check'), { target: { value: 'greaterOrEqual' } });
    expect(screen.getByLabelText('Check')).toHaveDisplayValue('is at least');
    expect(screen.queryByLabelText('Ignore case')).toBeNull();
    fireEvent.change(screen.getByLabelText('Number locale'), { target: { value: 'de-DE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save step' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls[1]?.[0].step.assertion).toMatchObject({
      op: 'greaterOrEqual',
      locale: 'de-DE',
    });
  });

  it('Set on a boolean field is a switch; a date field has a date picker and Today', () => {
    const { unmount } = render(
      panel({
        draft: {
          ...draft,
          target: { kind: 'sfField', object: 'Lead', field: 'DoNotCall', section: null },
          field: field('DoNotCall', 'Do Not Call', 'Boolean'),
          valueType: 'boolean',
          picklistValues: [],
          value: 'false',
        },
      }),
    );
    const sw = screen.getByRole('switch', { name: 'Value' });
    expect(sw).not.toBeChecked();
    fireEvent.click(sw);
    expect(sw).toBeChecked();
    unmount();
    render(
      panel({
        draft: {
          ...draft,
          target: { kind: 'sfField', object: 'Lead', field: 'Due__c', section: null },
          field: field('Due__c', 'Due', 'Date'),
          valueType: 'date',
          picklistValues: [],
          value: null,
        },
      }),
    );
    expect(screen.getByLabelText('Value')).toHaveAttribute('type', 'date');
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByLabelText('Value', { selector: 'input' })).toHaveValue('{TODAY}');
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
      panel({
        draft: {
          ...draft,
          pageContext: { kind: 'vf', page: 'Invoices', recordType: null },
          target: { kind: 'unknown', description: 'input "Ref"' },
          value: 'x',
          poCandidates: [
            { kind: 'css', value: 'input' },
            { kind: 'id', value: 'ref' },
          ],
          poName: 'ref',
        },
      }),
    );
    expect(screen.getByRole('button', { name: 'Save & Run' })).toBeDisabled();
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
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save & Run' })).toBeEnabled());
    expect(addEl).toHaveBeenCalledWith(
      builder.root,
      'pageobjects/Invoices.po.yaml',
      expect.objectContaining({ name: 'ref', valueType: 'text' }),
      null,
    );
    expect(
      screen.getByText(/^Page object element · pageobjects\/Invoices\.po\.yaml/),
    ).toBeInTheDocument();
    rerender(panel({ draft: null, key: 'idle' } as never));
    expect(screen.getByText(/Right-click a field in the browser/)).toBeInTheDocument();
    expect(screen.getByText(/Saral Recorder is running on/)).toBeInTheDocument();
  });
});

describe('BuilderPanel · running indicator (M12a-5)', () => {
  it('Save & Run shows the elapsed time and Stop while the step runs', async () => {
    let finish: (v: unknown) => void = () => undefined;
    add.mockReturnValue(new Promise((r) => (finish = r)));
    const stop = vi.fn().mockResolvedValue(true);
    Object.assign(window.saral, { builderStopStep: stop });
    render(panel());
    fireEvent.click(screen.getByRole('button', { name: 'Save & Run' }));
    const running = await screen.findByRole('timer', { name: 'Running step' });
    expect(running).toHaveTextContent(/^Running · \d+\.\d s$/);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stop).toHaveBeenCalled();
    finish({
      test: { id: 't_a', name: 'a', tags: [], steps: [] },
      stepId: 's_1',
      status: 'Stopped',
      passed: false,
    });
    await waitFor(() => expect(screen.queryByRole('timer', { name: 'Running step' })).toBeNull());
  });
});

describe('BuilderPanel · Smart locator (M12a-5)', () => {
  it('no page-object form by default; Save to page object suggests the file and the element name', async () => {
    const counts = vi.fn().mockResolvedValue({ counts: [1], errors: [null] });
    const addEl = vi.fn().mockResolvedValue({});
    Object.assign(window.saral, {
      listPageObjects: vi.fn().mockResolvedValue([]),
      builderTestPoLocators: counts,
      addPoElement: addEl,
    });
    render(
      panel({
        draft: {
          ...draft,
          action: 'clickElement',
          pageContext: { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null },
          target: {
            kind: 'smart',
            name: 'Saral Tasks card · Add task',
            locators: [
              { kind: 'role', role: 'button', name: 'Add task' },
              { kind: 'text', value: 'Add task' },
            ],
            within: { kind: 'card', label: 'Saral Tasks' },
          },
          field: null,
          picklistValues: [],
          valueType: 'text',
          interaction: 'click',
          value: null,
          locatorCandidates: [],
          poCandidates: [{ kind: 'text', value: 'Add task' }],
          poName: 'addTaskButton',
        },
      }),
    );
    // Ready to run: no page-object form, no locator to write.
    expect(screen.getByRole('button', { name: 'Save & Run' })).toBeEnabled();
    expect(screen.queryByLabelText('Page object path')).toBeNull();
    fireEvent.click(screen.getByText('Save to page object', { selector: 'summary' }));
    expect(await screen.findByLabelText('Page object path')).toHaveValue(
      'pageobjects/lead/LeadRecord.po.yaml',
    );
    expect(screen.getByLabelText('Element name')).toHaveValue('addTaskButton');
    // Saving targets the page-object element; the form closes.
    fireEvent.click(screen.getByRole('button', { name: 'Save to page object' }));
    expect(await screen.findByRole('heading', { name: 'addTaskButton' })).toBeInTheDocument();
    expect(addEl).toHaveBeenCalledWith(
      builder.root,
      'pageobjects/lead/LeadRecord.po.yaml',
      expect.objectContaining({ name: 'addTaskButton' }),
      null,
    );
    await waitFor(() => expect(screen.queryByLabelText('Page object path')).toBeNull());
    expect(
      screen.getByText(/^Page object element · pageobjects\/lead\/LeadRecord\.po\.yaml/),
    ).toBeInTheDocument();
  });
});

describe('BuilderPanel · Re-run Step', () => {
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
          values: [
            { value: 'Open', label: 'Open - Not Contacted', validFor: [] },
            { value: 'Working', label: 'Working - Contacted', validFor: [] },
          ],
        },
      ]),
    } as unknown as SaralBridge;
    const cancel = vi.fn();
    const props = {
      draft: null,
      existing,
      onCancelExisting: cancel,
    };
    const { unmount } = render(panel(props));
    expect(screen.getByRole('form', { name: 'Re-run Step' })).toBeInTheDocument();
    expect(screen.queryByTestId('recorder-section-location')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save & Run' })).toBeInTheDocument();
    await screen.findByRole('option', { name: 'Working - Contacted' });
    const value = screen.getByRole('combobox', { name: 'Value' });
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
    expect(screen.queryByRole('form', { name: 'Re-run Step' })).toBeNull();
    unmount();

    render(panel(props));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rerun).toHaveBeenCalledTimes(2));
    expect(rerun.mock.calls[1]?.[0]).toMatchObject({ run: false });
  });

  it('Cancel leaves the step as it is', () => {
    const cancel = vi.fn();
    render(panel({ draft: null, existing, onCancelExisting: cancel }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledOnce();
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
