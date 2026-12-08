import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionDto, SaralBridge } from '../../../shared/ipc';
import { ConnectionsPanel } from './ConnectionsPanel';

const dto: ConnectionDto = {
  path: 'connections/AdminDev.yaml',
  connection: {
    name: 'AdminDev',
    auth: 'password',
    loginUrl: 'https://login.salesforce.com',
    apiVersion: '62.0',
    username: 'admin@example.dev',
  },
  storedSecrets: ['password'],
};

function install(over: Partial<SaralBridge>) {
  window.saral = {
    listConnections: vi.fn().mockResolvedValue([dto]),
    saveConnection: vi.fn().mockResolvedValue(dto),
    testConnection: vi.fn(),
    ...over,
  } as unknown as SaralBridge;
}

describe('ConnectionsPanel', () => {
  it('tests a connection and shows org name, id, user and API version', async () => {
    install({
      testConnection: vi.fn().mockResolvedValue({
        orgName: 'Acme Dev',
        orgId: '00D000000000001',
        username: 'admin@example.dev',
        apiVersion: '62.0',
        instanceUrl: 'https://acme.my.salesforce.com',
      }),
    });
    render(<ConnectionsPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Acme Dev')).toBeInTheDocument();
    expect(screen.getByText('00D000000000001')).toBeInTheDocument();
    expect(screen.getAllByText('admin@example.dev').length).toBeGreaterThan(0);
    expect(screen.getByText('62.0')).toBeInTheDocument();
    expect(window.saral.testConnection).toHaveBeenCalledWith('/p', 'AdminDev');
  });

  it('adds a password connection; secrets go to save but are never prefilled', async () => {
    install({ listConnections: vi.fn().mockResolvedValue([]) });
    render(<ConnectionsPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add connection' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Mine' } });
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'u@x' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(window.saral.saveConnection).toHaveBeenCalled());
    expect(window.saral.saveConnection).toHaveBeenCalledWith('/p', {
      connection: {
        name: 'Mine',
        auth: 'password',
        loginUrl: 'https://login.salesforce.com',
        apiVersion: '62.0',
        username: 'u@x',
      },
      secrets: { password: 'pw' },
    });
  });

  it('shows errors from main without the IPC prefix', async () => {
    install({
      testConnection: vi
        .fn()
        .mockRejectedValue(
          new Error("Error invoking remote method 'connection:test': Error: No password"),
        ),
    });
    render(<ConnectionsPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^No password$/);
  });
});
