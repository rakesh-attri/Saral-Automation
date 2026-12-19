import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MetadataProgressEvent, ProjectSnapshot, SaralBridge } from '../../../shared/ipc';
import { App } from '../App';
import { FIRST_TEST_PRESET, NewTestDialog } from './NewTestDialog';
import { SetupGuide, SYNC_OBJECTS, safeName } from './onboarding/SetupGuide';
import { HelpDialogs, HelpMenu } from './HelpMenu';
import { ReportsBrowser } from './RunView';

const snap: ProjectSnapshot = { root: '/p', name: 'Sales QA', files: [], errors: [] };
const org = {
  orgName: 'Acme',
  orgId: '00D1',
  username: 'me@acme.com',
  apiVersion: '64.0',
  instanceUrl: 'https://acme.my.salesforce.com',
};
const done = { done: SYNC_OBJECTS.length, total: SYNC_OBJECTS.length, current: null, errors: [] };

function bridge(over: Partial<SaralBridge> = {}) {
  const progress: ((e: MetadataProgressEvent) => void)[] = [];
  const b = {
    recentProjects: vi.fn().mockResolvedValue([]),
    pickAndCreateProject: vi.fn().mockResolvedValue(snap),
    pickAndOpenProject: vi.fn().mockResolvedValue(snap),
    openProject: vi.fn().mockResolvedValue(snap),
    listConnections: vi.fn().mockResolvedValue([]),
    saveConnection: vi.fn(async (_r: string, i: { connection: { name: string } }) => ({
      path: `connections/${i.connection.name}.yaml`,
      connection: i.connection,
      storedSecrets: [],
    })),
    authorizeConnection: vi.fn().mockResolvedValue(null),
    cliStatus: vi.fn().mockResolvedValue({ version: '2.71.6' }),
    cliAliases: vi.fn().mockResolvedValue([{ alias: 'saral-dev', username: 'me@acme.com' }]),
    cliLoginWeb: vi.fn(async (_r: string, i: { name: string; alias: string }) => ({
      path: '',
      connection: { name: i.name, auth: 'sfCli', alias: i.alias },
      storedSecrets: [],
    })),
    cliLoginCancel: vi.fn().mockResolvedValue(null),
    testConnection: vi.fn().mockResolvedValue(org),
    reloadMetadata: vi.fn().mockResolvedValue({}),
    warmUpMetadata: vi.fn(async (root: string, conn: string) => {
      for (const p of progress)
        p({ root, conn, progress: { done: 2, total: 5, current: 'Contact', errors: [] } });
      return done;
    }),
    metadataComponents: vi
      .fn()
      .mockResolvedValue([
        { kind: 'app', id: '02u2', name: 'standard__LightningSales', label: 'Sales' },
      ]),
    onMetadataProgress: (cb: (e: MetadataProgressEvent) => void) => {
      progress.push(cb);
      return () => undefined;
    },
    ...over,
  };
  window.saral = b as unknown as SaralBridge;
  return b;
}

describe('Setup guide (M12a-4)', () => {
  it('goes from Welcome to Record your first test with a CLI alias', async () => {
    const b = bridge();
    const onFinish = vi.fn();
    let project: ProjectSnapshot | null = null;
    const { rerender } = render(
      <SetupGuide
        project={project}
        onProject={(p) => (project = p)}
        onFinish={onFinish}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByText('Step 1 of 6')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create project…' }));
    await waitFor(() => expect(project).toBe(snap));
    rerender(
      <SetupGuide project={snap} onProject={vi.fn()} onFinish={onFinish} onSkip={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // Connect to Salesforce: Salesforce CLI alias.
    expect(screen.getByRole('heading', { name: 'Connect to Salesforce' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Salesforce CLI alias/ }));
    await screen.findByRole('option', { name: 'saral-dev (me@acme.com)' });
    fireEvent.click(screen.getByRole('button', { name: 'Save connection' }));
    await waitFor(() =>
      expect(b.saveConnection).toHaveBeenCalledWith('/p', {
        connection: { name: 'saral-dev', auth: 'sfCli', alias: 'saral-dev' },
        secrets: {},
      }),
    );
    // Test connection.
    expect(await screen.findByText('Acme (00D1)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // Sync Metadata: object list, then the fields of the guide's objects, then apps.
    await screen.findByText(/Done: 5 objects and 1 apps/);
    expect(b.reloadMetadata).toHaveBeenCalledWith('/p', 'saral-dev', 'all');
    expect(b.warmUpMetadata).toHaveBeenCalledWith('/p', 'saral-dev', [...SYNC_OBJECTS]);
    const bar = screen.getByRole('progressbar', { name: 'Sync Metadata progress' });
    expect(bar.getAttribute('value')).toBe(bar.getAttribute('max'));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record your first test' }));
    expect(onFinish).toHaveBeenCalledWith({
      project: snap,
      connection: 'saral-dev',
      recordFirst: true,
    });
  });

  it('Browser login runs sf org login web and can be cancelled', async () => {
    let finishLogin: () => void = () => undefined;
    const b = bridge({
      cliLoginWeb: vi.fn(
        (_r: string, i: { name: string; alias: string }) =>
          new Promise((resolve) => {
            finishLogin = () =>
              resolve({ path: '', connection: { name: i.name, auth: 'sfCli', alias: i.alias } });
          }),
      ) as never,
    });
    render(<SetupGuide project={snap} onProject={vi.fn()} onFinish={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Browser login/ }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Login URL' }), {
      target: { value: 'https://test.salesforce.com' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'New alias' }), {
      target: { value: 'my sandbox' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in in the browser' }));
    const waiting = await screen.findByRole('status', { name: 'Browser login' });
    expect(b.cliLoginWeb).toHaveBeenCalledWith('/p', {
      name: 'my-sandbox',
      alias: 'my-sandbox',
      loginUrl: 'https://test.salesforce.com',
    });
    fireEvent.click(within(waiting).getByRole('button', { name: 'Cancel' }));
    expect(b.cliLoginCancel).toHaveBeenCalled();
    finishLogin();
    expect(await screen.findByRole('heading', { name: 'Test connection' })).toBeTruthy();
  });

  it('says how to install the Salesforce CLI when it is missing', async () => {
    const b = bridge({ cliStatus: vi.fn().mockResolvedValue({ version: null }) });
    render(<SetupGuide project={snap} onProject={vi.fn()} onFinish={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Browser login/ }));
    const note = await screen.findByRole('note', { name: 'Salesforce CLI missing' });
    expect(note.textContent).toContain('npm install -g @salesforce/cli');
    fireEvent.click(within(note).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(b.cliStatus).toHaveBeenCalledTimes(2));
  });

  it('Use my own connected app saves an OAuth Web connection and authorizes it', async () => {
    const b = bridge();
    render(<SetupGuide project={snap} onProject={vi.fn()} onFinish={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my own connected app' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Client id' }), {
      target: { value: 'CID' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Connection name' }), {
      target: { value: 'Prod' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in in the browser' }));
    await waitFor(() => expect(b.authorizeConnection).toHaveBeenCalledWith('/p', 'Prod'));
    expect(b.saveConnection).toHaveBeenCalledWith('/p', {
      connection: {
        name: 'Prod',
        auth: 'oauthWeb',
        loginUrl: 'https://login.salesforce.com',
        clientId: 'CID',
        callbackPort: 1717,
      },
      secrets: {},
    });
  });

  it('shows a failed connection test in plain words with Try again', async () => {
    const b = bridge({
      listConnections: vi.fn().mockResolvedValue([{ connection: { name: 'Dev', auth: 'sfCli' } }]),
      testConnection: vi
        .fn()
        .mockRejectedValueOnce(
          new Error("Error invoking remote method 'connection:test': Error: expired"),
        )
        .mockResolvedValue(org),
    });
    render(<SetupGuide project={snap} onProject={vi.fn()} onFinish={vi.fn()} onSkip={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use Dev' }));
    expect((await screen.findByRole('alert')).textContent).toBe('expired');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Acme (00D1)')).toBeTruthy();
    expect(b.testConnection).toHaveBeenCalledTimes(2);
  });

  it('safeName keeps names usable as aliases', () => {
    expect(safeName(' my sandbox!! ')).toBe('my-sandbox');
    expect(safeName('a.b_c-d')).toBe('a.b_c-d');
  });
});

describe('Record your first test preset', () => {
  it('opens New Test with the Sales app and Lead New', async () => {
    bridge({
      listConnections: vi.fn().mockResolvedValue([{ connection: { name: 'Dev' } }]),
      listTestFolders: vi.fn().mockResolvedValue([]),
      metadataObjects: vi
        .fn()
        .mockResolvedValue([{ apiName: 'Lead', label: 'Lead', layoutable: true }]),
    });
    render(
      <NewTestDialog
        root="/p"
        initial={{ ...FIRST_TEST_PRESET, connection: 'Dev' }}
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect((screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe(
      'My first test',
    );
    await waitFor(() =>
      expect((screen.getByRole('combobox', { name: 'App' }) as HTMLSelectElement).value).toBe(
        'standard__LightningSales',
      ),
    );
    expect((screen.getByRole('combobox', { name: 'Start page' }) as HTMLSelectElement).value).toBe(
      'new',
    );
    await waitFor(() =>
      expect(
        (screen.getByRole('combobox', { name: 'Start page object' }) as HTMLSelectElement).value,
      ).toBe('Lead'),
    );
  });

  it('falls back to an app labelled Sales', async () => {
    bridge({
      listConnections: vi.fn().mockResolvedValue([{ connection: { name: 'Dev' } }]),
      listTestFolders: vi.fn().mockResolvedValue([]),
      metadataObjects: vi.fn().mockResolvedValue([]),
      metadataComponents: vi
        .fn()
        .mockResolvedValue([{ kind: 'app', id: '1', name: 'Custom_Sales', label: 'Sales' }]),
    });
    render(
      <NewTestDialog
        root="/p"
        initial={{ ...FIRST_TEST_PRESET, connection: 'Dev' }}
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect((screen.getByRole('combobox', { name: 'App' }) as HTMLSelectElement).value).toBe(
        'Custom_Sales',
      ),
    );
  });
});

describe('Help menu (M12a-4)', () => {
  it('lists the five items and sends the chosen action', () => {
    const onSelect = vi.fn();
    render(<HelpMenu onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help menu' }));
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual([
      'Quick start',
      'Setup guide…',
      'Keyboard shortcuts',
      "What's new",
      'Report a problem…',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: "What's new" }));
    expect(onSelect).toHaveBeenCalledWith('whatsNew');
  });

  it('shows Quick start, shortcuts and What’s new', () => {
    const onSetupGuide = vi.fn();
    const { rerender } = render(
      <HelpDialogs
        action="quickStart"
        onClose={vi.fn()}
        onSetupGuide={onSetupGuide}
        projectName={null}
      />,
    );
    const qs = screen.getByRole('dialog', { name: 'Quick start' });
    expect(within(qs).getAllByRole('heading').length).toBeGreaterThan(0);
    fireEvent.click(within(qs).getByRole('button', { name: 'Open the Setup guide' }));
    expect(onSetupGuide).toHaveBeenCalled();
    rerender(
      <HelpDialogs
        action="shortcuts"
        onClose={vi.fn()}
        onSetupGuide={vi.fn()}
        projectName={null}
      />,
    );
    expect(screen.getByText('Ctrl+S')).toBeTruthy();
    rerender(
      <HelpDialogs action="whatsNew" onClose={vi.fn()} onSetupGuide={vi.fn()} projectName={null} />,
    );
    expect(screen.getByRole('heading', { name: /M12a-3/ })).toBeTruthy();
  });

  it('Report a problem opens a prefilled issue without paths', async () => {
    const openIssue = vi.fn().mockResolvedValue(null);
    window.saral = {
      getAppInfo: vi.fn().mockResolvedValue({
        name: 'S',
        version: '1.4.0',
        platform: 'win32',
        versions: { electron: '40', chrome: '140', node: '24' },
      }),
      openIssue,
    } as unknown as SaralBridge;
    const onClose = vi.fn();
    render(
      <HelpDialogs
        action="reportProblem"
        onClose={onClose}
        onSetupGuide={vi.fn()}
        projectName="Sales QA"
      />,
    );
    await screen.findByText(/Version 1.4.0/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Problem title' }), {
      target: { value: 'Recorder froze' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open GitHub issue' }));
    await waitFor(() => expect(openIssue).toHaveBeenCalled());
    const [title, body] = openIssue.mock.calls[0] as [string, string];
    expect(title).toBe('Recorder froze');
    expect(body).toContain('Project: Sales QA');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Report a problem' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('First run (App)', () => {
  it('shows the Setup guide on a first run; Skip setup saves it and shows Welcome', async () => {
    const setOnboarding = vi.fn().mockResolvedValue(null);
    bridge({
      getOnboarding: vi.fn().mockResolvedValue({ show: true, status: null }),
      setOnboarding,
      onHelpEvent: () => () => undefined,
      getAppInfo: vi.fn().mockResolvedValue({
        name: 'S',
        version: '1',
        platform: 'win32',
        versions: { electron: '1', chrome: '1', node: '1' },
      }),
    } as Partial<SaralBridge>);
    render(<App />);
    expect(await screen.findByRole('dialog', { name: 'Setup guide' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip setup' }));
    expect(setOnboarding).toHaveBeenCalledWith('skipped');
    expect(await screen.findByRole('button', { name: 'Start the Setup guide' })).toBeTruthy();
    // Reopened from the Welcome screen.
    fireEvent.click(screen.getByRole('button', { name: 'Start the Setup guide' }));
    expect(screen.getByRole('dialog', { name: 'Setup guide' })).toBeTruthy();
  });

  it('a native Help menu choice opens the same dialog', async () => {
    let send: (a: 'shortcuts') => void = () => undefined;
    bridge({
      getOnboarding: vi.fn().mockResolvedValue({ show: false, status: 'done' }),
      onHelpEvent: (cb: (a: 'shortcuts') => void) => {
        send = cb;
        return () => undefined;
      },
      getAppInfo: vi.fn().mockResolvedValue(null),
    } as Partial<SaralBridge>);
    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Start the Setup guide' })).toBeTruthy(),
    );
    send('shortcuts');
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
  });
});

describe('Empty states (M12a-4)', () => {
  it('an empty Run history offers the next action', async () => {
    window.saral = { listRuns: vi.fn().mockResolvedValue([]) } as unknown as SaralBridge;
    const run = vi.fn();
    render(<ReportsBrowser root="/p" refreshKey={0} emptyAction={{ label: 'New Test', run }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New Test' }));
    expect(run).toHaveBeenCalled();
  });
});
