import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LayoutMeta, ObjectMeta } from '@saral/model';
import type { SaralBridge } from '../../../shared/ipc';
import { MetadataExplorer } from './MetadataExplorer';
import { ReloadCacheDialog } from './ReloadCacheDialog';
import { FIELD_DRAG_TYPE } from '../fieldDrag';

const RT = '012000000000000AAA';
const field = (apiName: string, label: string, dataType: string, extra = {}) => ({
  apiName,
  label,
  dataType,
  length: null,
  precision: null,
  scale: null,
  required: false,
  createable: true,
  updateable: true,
  calculated: false,
  custom: false,
  nameField: false,
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
  ...extra,
});
const lead: ObjectMeta = {
  apiName: 'Lead',
  label: 'Lead',
  labelPlural: 'Leads',
  keyPrefix: '00Q',
  custom: false,
  createable: true,
  updateable: true,
  nameFields: [],
  defaultRecordTypeId: RT,
  eTag: 'e',
  fields: [
    field('Company', 'Company', 'String', { required: true, length: 255 }),
    field('Status', 'Lead Status', 'Picklist', { required: true }),
  ],
  recordTypes: [{ id: RT, name: 'Master', master: true, available: true, defaultForUser: true }],
};
const layout: LayoutMeta = {
  object: 'Lead',
  recordTypeId: RT,
  mode: 'Create',
  layoutId: null,
  sections: [
    {
      id: 's1',
      heading: 'Lead Information',
      showHeading: true,
      columns: 2,
      rows: [[{ label: 'Company', fields: ['Company'], required: true, editable: true }]],
    },
  ],
};

function install(over: Partial<SaralBridge> = {}) {
  window.saral = {
    listConnections: vi.fn().mockResolvedValue([{ connection: { name: 'Dev' } }]),
    metadataStatus: vi.fn().mockResolvedValue({
      orgId: '00D1',
      orgName: 'Acme',
      cachedObjects: 0,
      lastSync: null,
      warmUp: null,
    }),
    metadataObjects: vi.fn().mockResolvedValue([
      {
        apiName: 'Lead',
        label: 'Lead',
        labelPlural: 'Leads',
        keyPrefix: '00Q',
        custom: false,
        layoutable: true,
        queryable: true,
      },
      {
        apiName: 'Account',
        label: 'Account',
        labelPlural: 'Accounts',
        keyPrefix: '001',
        custom: false,
        layoutable: true,
        queryable: true,
      },
    ]),
    metadataObject: vi.fn().mockResolvedValue(lead),
    metadataPicklists: vi.fn().mockResolvedValue([
      {
        field: 'Status',
        recordTypeId: RT,
        defaultValue: 'Open - Not Contacted',
        controllerValues: {},
        values: [
          { value: 'Open - Not Contacted', label: 'Open - Not Contacted', validFor: [] },
          { value: 'Working - Contacted', label: 'Working - Contacted', validFor: [] },
        ],
      },
    ]),
    metadataLayout: vi.fn().mockResolvedValue(layout),
    metadataActions: vi.fn().mockResolvedValue([]),
    metadataComponents: vi.fn().mockResolvedValue([]),
    metadataSearch: vi.fn().mockResolvedValue([]),
    reloadMetadata: vi.fn(),
    onMetadataProgress: () => () => undefined,
    ...over,
  } as unknown as SaralBridge;
}

describe('MetadataExplorer', () => {
  it('browses Lead > Fields > Status and shows its details and picklist values', async () => {
    install();
    render(<MetadataExplorer root="/p" />);
    expect(await screen.findByText(/Acme · 00D1/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Lead \(Lead\)/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Fields \(2\)/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Lead Status/ }));
    const pane = await screen.findByLabelText('Element info');
    expect(within(pane).getByText('Lead.Status')).toBeInTheDocument();
    expect(within(pane).getByText('Picklist')).toBeInTheDocument();
    expect(within(pane).getByText('required')).toBeInTheDocument();
    expect(await within(pane).findByText('Working - Contacted')).toBeInTheDocument();
    expect(window.saral.metadataPicklists).toHaveBeenCalledWith('/p', 'Dev', 'Lead', RT);
  });

  it('filters objects with the search box and lists cached field matches', async () => {
    install({
      metadataSearch: vi.fn().mockResolvedValue([
        {
          kind: 'field',
          object: 'Lead',
          field: 'Status',
          label: 'Lead Status',
          dataType: 'Picklist',
        },
      ]),
    });
    render(<MetadataExplorer root="/p" />);
    expect(await screen.findByRole('button', { name: /Objects \(2\)/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search metadata'), { target: { value: 'lea' } });
    expect(await screen.findByRole('button', { name: /Objects \(1\)/ })).toBeInTheDocument();
    const matches = await screen.findByLabelText('Field matches');
    fireEvent.click(within(matches).getByRole('button', { name: /Lead\.Lead Status/ }));
    expect(await screen.findByLabelText('Element info')).toBeInTheDocument();
  });

  it('B03: no field matches shows how to search fields of objects not opened yet', async () => {
    install();
    render(<MetadataExplorer root="/p" />);
    expect(await screen.findByRole('button', { name: /Objects \(2\)/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search metadata'), { target: { value: 'Status' } });
    expect(await screen.findByRole('note', { name: 'Search hint' })).toHaveTextContent(
      /start with the object name/,
    );
    expect(window.saral.metadataSearch).toHaveBeenCalledWith('/p', 'Dev', 'Status');
  });

  it('drags a field (Field drop) and finds its usages from the right-click menu', async () => {
    const findUsages = vi.fn().mockResolvedValue([
      {
        path: 'tests/lead/CreateLead.test.yaml',
        stepId: 's_a2',
        trail: ['UI Page Context · Lead · new'],
        what: 'set Lead.Company',
      },
    ]);
    install({ findUsages });
    const onOpenStep = vi.fn();
    render(<MetadataExplorer root="/p" onOpenStep={onOpenStep} />);
    fireEvent.click(await screen.findByRole('button', { name: /Lead \(Lead\)/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Fields \(2\)/ }));
    const company = await screen.findByRole('button', { name: /^Company/ });
    expect(company).toHaveAttribute('draggable', 'true');
    const setData = vi.fn();
    fireEvent.dragStart(company, { dataTransfer: { setData, effectAllowed: '' } });
    expect(setData).toHaveBeenCalledWith(
      FIELD_DRAG_TYPE,
      JSON.stringify({ object: 'Lead', field: 'Company', valueType: 'text' }),
    );
    fireEvent.dragEnd(company);

    fireEvent.contextMenu(company);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Find Usages' }));
    expect(findUsages).toHaveBeenCalledWith('/p', {
      kind: 'field',
      object: 'Lead',
      field: 'Company',
    });
    const list = await screen.findByRole('region', { name: 'Usages of Lead.Company' });
    fireEvent.click(within(list).getByRole('button', { name: /CreateLead\.test\.yaml/ }));
    expect(onOpenStep).toHaveBeenCalledWith('tests/lead/CreateLead.test.yaml', 's_a2');
  });

  it('shows the New layout sections', async () => {
    install();
    render(<MetadataExplorer root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: /Lead \(Lead\)/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Layouts/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create (New)' }));
    const view = await screen.findByLabelText('Layout');
    expect(within(view).getByText('Lead Information')).toBeInTheDocument();
    expect(window.saral.metadataLayout).toHaveBeenCalledWith('/p', 'Dev', 'Lead', 'Create', null);
  });
});

describe('ReloadCacheDialog', () => {
  it('offers three modes and runs the chosen one', async () => {
    install({
      reloadMetadata: vi
        .fn()
        .mockResolvedValue({ mode: 'all', invalidated: ['Lead'], components: [] }),
    });
    const onClose = vi.fn();
    render(<ReloadCacheDialog root="/p" conn="Dev" onClose={onClose} />);
    expect(screen.getByLabelText(/Reconnect only/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Sync changed/)).toBeChecked();
    fireEvent.click(screen.getByLabelText(/Sync all/));
    fireEvent.click(screen.getByRole('button', { name: 'Sync' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Synced: Lead.');
    expect(window.saral.reloadMetadata).toHaveBeenCalledWith('/p', 'Dev', 'all');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledWith({ mode: 'all', invalidated: ['Lead'], components: [] });
  });
});
