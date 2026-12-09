import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftStep } from '@saral/recorder';
import type { SaralBridge } from '../../../shared/ipc';
import { BuilderPanel } from './BuilderPanel';

const builder = { root: '/p', connection: 'AdminDev', relPath: 'tests/a.test.yaml', url: 'u' };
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
  target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
  field: field('Status', 'Status', 'Picklist'),
  picklistValues: ['Open - Not Contacted', 'Working - Contacted'],
  valueType: 'picklist',
  interaction: 'set',
  value: 'Open - Not Contacted',
  locatorCandidates: [{ strategy: 'selectionName', query: 'locator(x)', count: 1 }],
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
  it('shows the five sections for a draft and Add & Do on Enter', async () => {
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
    for (const s of ['Page Structure', 'Field Details', 'Interaction Type', 'Waits', 'Options'])
      expect(screen.getByText(s)).toBeInTheDocument();
    expect(screen.getByText(/Lead · New/)).toBeInTheDocument();
    expect(screen.getByLabelText('Sub-context')).toHaveTextContent('Modal: New Lead');
    await screen.findByRole('option', { name: 'Company (Company)' });
    const interaction = screen.getByLabelText('Interaction');
    expect(interaction).toHaveDisplayValue('Set');
    expect(screen.getByRole('option', { name: 'Set by index' })).toBeInTheDocument();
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

  it('explains unknown targets and shows the idle hint without a draft', () => {
    const { rerender } = render(
      <BuilderPanel
        builder={builder}
        draft={{ ...draft, target: { kind: 'unknown', description: 'div "x"' } }}
        selectedStepId={null}
        onAdded={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Page object fields arrive in M10');
    expect(screen.getByRole('button', { name: 'Add & Do' })).toBeDisabled();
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
