import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenDocResult, ProjectSnapshot, ReadTestResult, SaralBridge } from '../../shared/ipc';
import { App } from './App';

const snapshot: ProjectSnapshot = {
  root: '/p',
  name: 'Sample Project',
  files: [
    { path: 'saral.project.yaml', kind: 'project', hasError: false },
    { path: 'tests/lead/CreateLead.test.yaml', kind: 'test', hasError: false },
    { path: 'tests/broken.test.yaml', kind: 'test', hasError: true },
  ],
  errors: [
    {
      file: 'tests/broken.test.yaml',
      issues: [{ path: 'steps.0.type', message: 'Invalid input', line: 5, column: 11 }],
    },
  ],
};

const leadTest: ReadTestResult = {
  ok: true,
  test: {
    id: 't_lead01',
    name: 'Create Lead',
    tags: ['smoke'],
    steps: [
      {
        id: 's_1',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
        steps: [
          {
            id: 's_2',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
            interaction: 'set',
            value: { type: 'picklist', expr: 'New' },
            flags: {
              leaveField: false,
              pressEnter: false,
              typeSlowly: false,
              clearBeforeSet: false,
              expectSaveError: false,
            },
            waits: {
              before: 'auto',
              after: 'auto',
              timeoutMs: 30000,
              pollMs: 100,
              waitForRefresh: false,
            },
            options: {
              screenshot: 'onFailure',
              continueOnFail: false,
              retries: 'inherit',
              scrollIntoView: true,
              highlight: false,
              disabled: false,
            },
          },
        ],
      },
    ],
  },
};

const leadDoc: OpenDocResult = {
  ok: true,
  state: {
    root: '/p',
    relPath: 'tests/lead/CreateLead.test.yaml',
    test: leadTest.ok ? leadTest.test : (undefined as never),
    dirty: false,
    canUndo: false,
    canRedo: false,
  },
};

function mockBridge(over: Partial<SaralBridge> = {}): SaralBridge {
  return {
    getAppInfo: vi.fn().mockResolvedValue({
      name: 'S',
      version: '1.2.3',
      platform: 'win32',
      versions: { electron: '40', chrome: '1', node: '1' },
    }),
    ping: vi.fn(),
    focusStudio: vi.fn(),
    listTestFolders: vi.fn().mockResolvedValue(['lead']),
    createTestFolder: vi.fn().mockImplementation(async (_r: string, f: string) => f),
    builderSetAutoNav: vi.fn(),
    builderCheckRunFrom: vi.fn(),
    dockRecorder: vi.fn(),
    undockRecorder: vi.fn(),
    recentProjects: vi.fn().mockResolvedValue(['/p']),
    pickAndOpenProject: vi.fn().mockResolvedValue(snapshot),
    openProject: vi.fn().mockResolvedValue(snapshot),
    pickAndCreateProject: vi.fn().mockResolvedValue(snapshot),
    readTest: vi.fn().mockResolvedValue(leadTest),
    findUsages: vi.fn(),
    validateProject: vi.fn(),
    dataPreview: vi.fn(),
    docOpen: vi.fn().mockResolvedValue(leadDoc),
    docApply: vi.fn(),
    docUndo: vi.fn(),
    docRedo: vi.fn(),
    docSave: vi.fn(),
    docDiscard: vi.fn().mockResolvedValue(null),
    docDirty: vi.fn().mockResolvedValue([]),
    docDrafts: vi.fn().mockResolvedValue([]),
    docRestoreDraft: vi.fn(),
    docDiscardDraft: vi.fn().mockResolvedValue(null),
    onDocEvent: () => () => undefined,
    onRunEvent: () => () => undefined,
    onHelpEvent: () => () => undefined,
    getOnboarding: vi.fn().mockResolvedValue({ show: false, status: 'done' }),
    setOnboarding: vi.fn().mockResolvedValue(null),
    cliStatus: vi.fn().mockResolvedValue({ version: '2.71.6' }),
    cliAliases: vi.fn().mockResolvedValue([]),
    cliLoginWeb: vi.fn(),
    cliLoginCancel: vi.fn().mockResolvedValue(null),
    openIssue: vi.fn().mockResolvedValue(null),
    warmUpMetadata: vi.fn().mockResolvedValue({ done: 0, total: 0, current: null, errors: [] }),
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
    runVideo: vi.fn(),
    openRunFolder: vi.fn(),
    listRuns: vi.fn().mockResolvedValue([]),
    compareRuns: vi.fn(),
    consolidateRuns: vi.fn(),
    openReport: vi.fn(),
    readPlan: vi.fn(),
    savePlan: vi.fn(),
    createPlan: vi.fn(),
    runPlan: vi.fn(),
    gitStatus: vi.fn().mockResolvedValue({
      repo: false,
      branch: null,
      tracking: null,
      ahead: 0,
      behind: 0,
      files: [],
    }),
    gitClone: vi.fn(),
    gitStage: vi.fn(),
    gitUnstage: vi.fn(),
    gitCommit: vi.fn(),
    gitPush: vi.fn(),
    gitPull: vi.fn(),
    gitBranches: vi.fn(),
    gitCheckout: vi.fn(),
    gitCreateBranch: vi.fn(),
    listProxies: vi.fn(),
    saveProxy: vi.fn(),
    deleteProxy: vi.fn(),
    selectProxy: vi.fn(),
    testProxy: vi.fn(),
    getBrowserPermissions: vi.fn(),
    setBrowserPermissions: vi.fn(),
    getProjectEvidence: vi.fn().mockResolvedValue({}),
    setProjectEvidence: vi.fn(),
    launchWebRecorder: vi.fn(),
    finishRecorder: vi.fn(),
    confirmCloseRecorder: vi.fn().mockResolvedValue(true),
    listConnections: vi.fn().mockResolvedValue([]),
    saveConnection: vi.fn(),
    deleteConnection: vi.fn(),
    setPasswordVariable: vi.fn(),
    deletePasswordVariable: vi.fn(),
    passwordVariableStatus: vi.fn(),
    testConnection: vi.fn(),
    authorizeConnection: vi.fn(),
    openMetadataExplorer: vi.fn(),
    listEnvironments: vi.fn().mockResolvedValue([]),
    saveEnvironmentOverride: vi.fn(),
    metadataStatus: vi.fn(),
    metadataObjects: vi.fn(),
    metadataObject: vi.fn(),
    metadataPicklists: vi.fn(),
    metadataLayout: vi.fn(),
    metadataActions: vi.fn(),
    metadataComponents: vi.fn(),
    metadataSearch: vi.fn(),
    reloadMetadata: vi.fn(),
    onMetadataProgress: () => () => undefined,
    createTest: vi.fn(),
    saveTest: vi.fn(),
    updateLocator: vi.fn(),
    builderStopStep: vi.fn(),
    launchBuilder: vi.fn(),
    builderState: vi.fn().mockResolvedValue(null),
    builderSetTest: vi.fn(),
    closeBuilder: vi.fn(),
    builderAdd: vi.fn(),
    builderRerun: vi.fn(),
    builderTestLocator: vi.fn(),
    builderTestPoLocators: vi.fn(),
    builderAddRequired: vi.fn(),
    listPageObjects: vi.fn().mockResolvedValue([]),
    readPageObject: vi.fn(),
    savePageObject: vi.fn(),
    addPoElement: vi.fn(),
    renamePageObject: vi.fn(),
    builderRefreshLocators: vi.fn(),
    builderAcceptNav: vi.fn(),
    builderStoreRecordId: vi.fn(),
    builderSetRecordClicks: vi.fn(),
    builderSetPaused: vi.fn(),
    builderReadValue: vi.fn(),
    builderSetCursor: vi.fn(),
    builderVariables: vi.fn(),
    onBuilderEvent: () => () => undefined,
    ...over,
  };
}

describe('Studio', () => {
  beforeEach(() => {
    window.saral = mockBridge();
  });

  it('shows the welcome screen with app info and recents', async () => {
    render(<App />);
    expect(await screen.findByTestId('app-info')).toHaveTextContent('v1.2.3 · Electron 40 · win32');
    expect(await screen.findByRole('button', { name: '/p' })).toBeInTheDocument();
  });

  it('creates a project from the welcome screen', async () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create…' }));
    expect(await screen.findByRole('tree', { name: 'Project explorer' })).toBeInTheDocument();
    expect(window.saral.pickAndCreateProject).toHaveBeenCalledWith('Mine');
  });

  it('opens a project, shows explorer, problems and the step tree', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    const explorer = await screen.findByRole('tree', { name: 'Project explorer' });
    expect(within(explorer).getByLabelText('has errors')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Project problems' })).toHaveTextContent(
      'tests/broken.test.yaml:5:11',
    );

    fireEvent.click(within(explorer).getByRole('button', { name: 'CreateLead.test.yaml' }));
    const steps = await screen.findByRole('tree', { name: 'Steps' });
    expect(steps).toHaveTextContent('Page context: Lead · New (AdminDev)');
    expect(steps).toHaveTextContent('Set Status = "New"');
    expect(window.saral.docOpen).toHaveBeenCalledWith('/p', 'tests/lead/CreateLead.test.yaml');
  });

  it('Continue recording opens the test in the Saral Recorder on its start page (M12a-3)', async () => {
    const launchBuilder = vi.fn().mockResolvedValue({
      root: '/p',
      connection: 'AdminDev',
      relPath: 'tests/lead/CreateLead.test.yaml',
      url: 'about:blank',
      recordClicks: false,
      autoNav: true,
      docked: true,
    });
    window.saral = mockBridge({ launchBuilder });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    const explorer = await screen.findByRole('tree', { name: 'Project explorer' });
    fireEvent.click(within(explorer).getByRole('button', { name: 'CreateLead.test.yaml' }));
    await screen.findByRole('tree', { name: 'Steps' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue recording' }));
    await waitFor(() => expect(launchBuilder).toHaveBeenCalled());
    expect(launchBuilder).toHaveBeenCalledWith(
      '/p',
      'AdminDev',
      'tests/lead/CreateLead.test.yaml',
      expect.objectContaining({ replay: true }),
    );
    // The explorer's right-click menu offers it too.
    fireEvent.contextMenu(within(explorer).getByRole('button', { name: 'CreateLead.test.yaml' }));
    expect(screen.getByRole('menuitem', { name: 'Continue recording' })).toBeInTheDocument();
  });

  it('the toolbar keeps rarely used actions in the Project menu (M12a-3)', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    await screen.findByRole('tree', { name: 'Project explorer' });
    expect(screen.queryByRole('button', { name: 'Validate Project' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Project menu' }));
    const menu = screen.getByRole('menu', { name: 'Project menu' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual([
      'Proxy profiles…',
      'Browser permissions…',
      'Evidence…',
      'Validate Project',
      'Reload',
      'Close project',
    ]);
  });

  it('shows validation errors for an invalid test', async () => {
    window.saral = mockBridge({
      docOpen: vi.fn().mockResolvedValue({ ok: false, error: snapshot.errors[0] }),
    });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    const explorer = await screen.findByRole('tree', { name: 'Project explorer' });
    fireEvent.click(within(explorer).getByRole('button', { name: /broken\.test\.yaml/ }));
    expect(await screen.findByRole('region', { name: 'Validation errors' })).toHaveTextContent(
      'steps.0.type',
    );
  });
});
