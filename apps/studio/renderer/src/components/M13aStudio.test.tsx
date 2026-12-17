import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SaralBridge } from '../../../shared/ipc';
import { NewTestDialog } from './NewTestDialog';
import { GettingStarted } from './GettingStarted';

const conn = (name: string) => ({ path: `connections/${name}.yaml`, connection: { name } });

describe('New Test dialog (M13a)', () => {
  it('picks folder, app and start page, then launches docked with the start steps', async () => {
    const createTest = vi.fn(async () => 'tests/lead/NewLead.test.yaml');
    window.saral = {
      listConnections: vi.fn().mockResolvedValue([conn('Dev')]),
      listTestFolders: vi.fn().mockResolvedValue(['lead']),
      createTestFolder: vi.fn(async (_r: string, f: string) => f),
      metadataComponents: vi.fn().mockResolvedValue([
        { kind: 'app', id: '02u1', name: 'standard__LightningService', label: 'Service' },
        { kind: 'app', id: '02u2', name: 'standard__LightningSales', label: 'Sales' },
      ]),
      metadataObjects: vi.fn().mockResolvedValue([
        { apiName: 'Lead', label: 'Lead', layoutable: true },
        { apiName: 'LeadHistory', label: 'Lead History', layoutable: false },
      ]),
      createTest,
    } as unknown as SaralBridge;
    const onCreated = vi.fn();
    render(<NewTestDialog root="/p" onCreated={onCreated} onCancel={() => undefined} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'New Lead' },
    });
    await screen.findByRole('option', { name: 'lead' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Existing folder' }), {
      target: { value: 'lead' },
    });
    await screen.findByRole('option', { name: 'Sales' });
    fireEvent.change(screen.getByRole('combobox', { name: 'App' }), {
      target: { value: 'standard__LightningSales' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Start page' }), {
      target: { value: 'new' },
    });
    await screen.findByRole('option', { name: 'Lead (Lead)' });
    expect(screen.queryByRole('option', { name: /Lead History/ })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Start page object' }), {
      target: { value: 'Lead' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createTest).toHaveBeenCalledWith('/p', {
      name: 'New Lead',
      folder: 'lead',
      connection: 'Dev',
      app: 'standard__LightningSales',
      startPage: { object: 'Lead', kind: 'new' },
    });
    expect(onCreated).toHaveBeenCalledWith('tests/lead/NewLead.test.yaml', {
      connection: 'Dev',
      replay: true,
      docked: true,
      autoNav: true,
    });
  });

  it('shows Connect to Salesforce when the project has no connection', async () => {
    window.saral = {
      listConnections: vi.fn().mockResolvedValue([]),
      listTestFolders: vi.fn().mockResolvedValue([]),
    } as unknown as SaralBridge;
    const onConnect = vi.fn();
    render(
      <NewTestDialog root="/p" onCreated={vi.fn()} onCancel={vi.fn()} onConnect={onConnect} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Connect to Salesforce' }));
    expect(onConnect).toHaveBeenCalled();
  });
});

describe('Getting started', () => {
  it('lists Connect → Sync Metadata → New Test → Record → Run', () => {
    render(<GettingStarted />);
    const steps = screen
      .getByRole('region', { name: 'Getting started' })
      .querySelectorAll('li strong');
    expect([...steps].map((s) => s.textContent)).toEqual([
      'Connect',
      'Sync Metadata',
      'New Test',
      'Record',
      'Run',
    ]);
  });
});
