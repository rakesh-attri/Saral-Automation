import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionDto, SaralBridge } from '../../../shared/ipc';
import { ConnectionsPanel } from './ConnectionsPanel';

const dto: ConnectionDto = {
  path: 'connections/AdminDev.yaml',
  connection: {
    name: 'AdminDev',
    auth: 'oauthJwt',
    loginUrl: 'https://login.salesforce.com',
    apiVersion: '62.0',
    clientId: 'CID',
    username: 'admin@example.dev',
    certPath: 'certs/server.key',
    ui: 'lightning',
  },
  storedSecrets: [],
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

  it('adds a client-credentials connection; the secret goes to save, write-only', async () => {
    install({ listConnections: vi.fn().mockResolvedValue([]) });
    const onFilesChanged = vi.fn();
    render(<ConnectionsPanel root="/p" onFilesChanged={onFilesChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add connection' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Mine' } });
    fireEvent.change(screen.getByLabelText(/^Type/), {
      target: { value: 'oauthClientCredentials' },
    });
    fireEvent.change(screen.getByLabelText(/^My Domain URL/), {
      target: { value: 'https://acme.my.salesforce.com' },
    });
    fireEvent.change(screen.getByLabelText(/^Client ID/), { target: { value: 'CID' } });
    fireEvent.change(screen.getByLabelText(/^Consumer secret/), { target: { value: 'cs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(onFilesChanged).toHaveBeenCalledTimes(1));
    expect(window.saral.saveConnection).toHaveBeenCalledWith('/p', {
      connection: {
        name: 'Mine',
        auth: 'oauthClientCredentials',
        loginUrl: 'https://acme.my.salesforce.com',
        apiVersion: '62.0',
        clientId: 'CID',
      },
      secrets: { clientSecret: 'cs' },
    });
  });

  it('shows errors from main without the IPC prefix', async () => {
    install({
      testConnection: vi
        .fn()
        .mockRejectedValue(
          new Error("Error invoking remote method 'connection:test': Error: No clientSecret"),
        ),
    });
    render(<ConnectionsPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^No clientSecret$/);
  });
});

describe('Environment overrides editor', () => {
  it('saves a per-environment user for one connection', async () => {
    const uat = {
      path: 'environments/uat.yaml',
      environment: { name: 'uat', connections: { AdminDev: 'AdminDev' }, variables: {} },
    };
    const saveEnvironmentOverride = vi.fn().mockResolvedValue({
      ...uat,
      environment: { ...uat.environment, overrides: { AdminDev: { username: 'qa@uat.dev' } } },
    });
    install({ listEnvironments: vi.fn().mockResolvedValue([uat]), saveEnvironmentOverride });
    render(<ConnectionsPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Per environment' }));
    const group = await screen.findByRole('group', { name: 'Environment uat' });
    const user = within(group).getByLabelText(/^Username/);
    expect(user).toHaveAttribute('placeholder', 'admin@example.dev');
    fireEvent.change(user, { target: { value: 'qa@uat.dev' } });
    fireEvent.click(within(group).getByRole('button', { name: 'Save uat' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved the uat override.');
    expect(saveEnvironmentOverride).toHaveBeenCalledWith(
      '/p',
      'environments/uat.yaml',
      'AdminDev',
      { username: 'qa@uat.dev' },
    );
    expect(within(group).getByRole('button', { name: 'Clear uat' })).toBeInTheDocument();
  });
});

describe('Run as user connections', () => {
  it('adds a connection that signs in as another user through an admin connection', async () => {
    install({});
    render(<ConnectionsPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add connection' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'AsSales' } });
    fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: 'runAs' } });
    expect(screen.queryByLabelText(/^Login URL/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Admin connection/), { target: { value: 'AdminDev' } });
    fireEvent.change(screen.getByLabelText(/^User/), { target: { value: ' sales@acme.dev ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(window.saral.saveConnection).toHaveBeenCalledWith('/p', {
        connection: {
          name: 'AsSales',
          auth: 'runAs',
          apiVersion: '62.0',
          runAs: { via: 'AdminDev', user: 'sales@acme.dev' },
        },
        secrets: {},
      }),
    );
  });
});
