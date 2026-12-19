import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TestPlan } from '@saral/model';
import type {
  GitStatusDto,
  PlanDto,
  ProxyListDto,
  RunInfoDto,
  SaralBridge,
} from '../../../shared/ipc';
import { PlanEditor, cleanPlan, newFolder, updateFolder } from './PlanEditor';
import { GitPanel } from './GitPanel';
import { ProxyDialog, profileOf } from './ProxyDialog';
import { BrowserPermissionsDialog } from './BrowserPermissionsDialog';
import { ProjectExplorer } from './ProjectExplorer';
import { RunPanel, newRun, reduceRun } from './RunView';

const plan: TestPlan = {
  name: 'regression',
  include: [],
  exclude: [],
  folders: [
    {
      name: 'Leads',
      tests: ['tests/lead/CreateLead.test.yaml'],
      folders: [],
      setup: [],
      teardown: [],
    },
  ],
  tags: { include: [], exclude: [] },
  workers: 1,
  setup: [],
  teardown: [],
  cycles: { count: 0, rerun: 'failed' },
  tagDefinitions: { smoke: { owner: 'QA' } },
};
const dto = (p: TestPlan): PlanDto => ({
  path: 'plans/regression.plan.yaml',
  plan: p,
  source: '',
  error: null,
});
const TESTS = ['tests/lead/CreateLead.test.yaml', 'tests/lead/LeadRowsApi.test.yaml'];

describe('Plan editor', () => {
  it('edits plan settings, folders, instances, cycles and tag definitions, then saves', async () => {
    const savePlan = vi.fn(async (_r: string, _p: string, v: unknown) => dto(v as TestPlan));
    window.saral = {
      readPlan: vi.fn().mockResolvedValue(dto(plan)),
      savePlan,
    } as unknown as SaralBridge;
    const onRun = vi.fn();
    render(
      <PlanEditor
        root="/p"
        path="plans/regression.plan.yaml"
        tests={TESTS}
        environments={['dev', 'qa']}
        onRun={onRun}
      />,
    );
    const workers = await screen.findByRole('spinbutton', { name: 'Workers' });
    fireEvent.change(workers, { target: { value: '3' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Plan environment' }), {
      target: { value: 'qa' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Cycles' }), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Rerun' }), {
      target: { value: 'failedAndSkipped' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Watchdog idle ms' }), {
      target: { value: '60000' },
    });
    fireEvent.blur(screen.getByRole('textbox', { name: 'Include tags' }), {
      target: { value: 'smoke, lead' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'SLA max ms' }), {
      target: { value: '9000' },
    });
    // Plan Folder: add a test, an instance name and row filter, folder settings, a subfolder.
    const folder = screen.getByRole('treeitem', { name: 'Plan Folder Leads' });
    fireEvent.change(within(folder).getByRole('combobox', { name: 'Test to add to Leads' }), {
      target: { value: TESTS[1] },
    });
    fireEvent.click(within(folder).getByRole('button', { name: 'Add test' }));
    fireEvent.change(screen.getByRole('textbox', { name: `Instance name of ${TESTS[1]}` }), {
      target: { value: 'API rows' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: `Row filter of ${TESTS[1]}` }), {
      target: { value: "{row.Status} == 'Open'" },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Settings of Leads retries' }), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Settings of Leads browser' }), {
      target: { value: 'firefox' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Setup of Leads: test to add' }), {
      target: { value: TESTS[0] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add to setup of leads' }));
    fireEvent.click(
      within(folder).getAllByRole('button', { name: 'Add folder' })[0] as HTMLElement,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove tests/lead/CreateLead.test.yaml' }));
    // Tag definitions.
    fireEvent.change(screen.getByRole('textbox', { name: 'Area of smoke' }), {
      target: { value: 'Sales' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'New tag' }), {
      target: { value: 'api' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag definition' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Owner of api' }), {
      target: { value: 'Integration' },
    });
    expect(screen.getByText(/Test Plan regression ●/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await screen.findByText('Saved plans/regression.plan.yaml');
    const saved = savePlan.mock.calls[0]?.[2] as TestPlan;
    expect(saved).toMatchObject({
      workers: 3,
      environment: 'qa',
      cycles: { count: 2, rerun: 'failedAndSkipped' },
      watchdog: { idleMs: 60000 },
      tags: { include: ['smoke', 'lead'], exclude: [] },
      sla: { maxMs: 9000 },
      tagDefinitions: { smoke: { owner: 'QA', area: 'Sales' }, api: { owner: 'Integration' } },
    });
    expect(saved.folders[0]).toEqual({
      name: 'Leads',
      tests: [{ test: TESTS[1], name: 'API rows', rows: "{row.Status} == 'Open'" }],
      folders: [newFolder('Folder1')],
      settings: { browser: 'firefox', retries: 2 },
      setup: [TESTS[0]],
      teardown: [],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run plan' }));
    expect(onRun).toHaveBeenCalledWith('plans/regression.plan.yaml');
  });

  it('shows the validation error from save and does not run', async () => {
    window.saral = {
      readPlan: vi.fn().mockResolvedValue(dto(plan)),
      savePlan: vi.fn().mockRejectedValue(new Error('Test plan is not valid: workers')),
    } as unknown as SaralBridge;
    const onRun = vi.fn();
    render(
      <PlanEditor
        root="/p"
        path="plans/r.plan.yaml"
        tests={TESTS}
        environments={[]}
        onRun={onRun}
      />,
    );
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Workers' }), {
      target: { value: '99' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not valid');
    expect(onRun).not.toHaveBeenCalled();
  });

  it('shows a plan that does not load', async () => {
    window.saral = {
      readPlan: vi.fn().mockResolvedValue({
        path: 'plans/x.plan.yaml',
        plan: null,
        source: '',
        error: 'workers: bad',
      }),
    } as unknown as SaralBridge;
    render(
      <PlanEditor
        root="/p"
        path="plans/x.plan.yaml"
        tests={[]}
        environments={[]}
        onRun={vi.fn()}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('workers: bad');
  });

  it('helpers: nested folder updates and cleanPlan', () => {
    const f = [{ ...newFolder('A'), folders: [newFolder('B')] }];
    expect(updateFolder(f, [0, 0], (x) => ({ ...x, name: 'C' }))[0]?.folders[0]?.name).toBe('C');
    expect(updateFolder(f, [0, 0], () => null)[0]?.folders).toEqual([]);
    const c = cleanPlan({
      ...plan,
      environment: '',
      sla: {},
      folders: [{ ...newFolder('A'), tests: [{ test: 't', name: '', settings: {} }] }],
    } as TestPlan);
    expect(c.environment).toBeUndefined();
    expect(c.sla).toBeUndefined();
    expect(c.folders[0]?.tests).toEqual(['t']);
  });
});

describe('Run plan in the Run view', () => {
  it('adds cycle rows, shows cycle progress and the Consolidated report links', async () => {
    const info: RunInfoDto = {
      runId: 'run-1',
      title: 'Plan ci',
      tests: ['tests/a.test.yaml'],
      labels: ['All · tests/a.test.yaml'],
      debug: false,
      plan: 'plans/ci.plan.yaml',
    };
    let r = newRun(info);
    r = reduceRun(r, { runId: 'run-1', kind: 'testStart', index: 0, file: 'tests/a.test.yaml' });
    r = reduceRun(r, { runId: 'run-1', kind: 'cycle', cycle: 2, tests: 1 });
    r = reduceRun(r, {
      runId: 'run-1',
      kind: 'testStart',
      index: 1,
      file: 'tests/a.test.yaml',
      label: 'tests/a.test.yaml · cycle 2',
    });
    expect(r.tests.map((t) => t.label)).toEqual([
      'All · tests/a.test.yaml',
      'tests/a.test.yaml · cycle 2',
    ]);
    const openReport = vi.fn().mockResolvedValue('x');
    window.saral = {
      readTest: vi.fn().mockResolvedValue({ ok: false, error: { file: '', issues: [] } }),
      openReport,
      listRuns: vi.fn().mockResolvedValue([]),
    } as unknown as SaralBridge;
    const panel = (run: typeof r) => (
      <RunPanel
        root="/p"
        runs={[run]}
        active="run-1"
        onActive={vi.fn()}
        onCloseRun={vi.fn()}
        onRerun={vi.fn()}
        onHide={vi.fn()}
      />
    );
    const { rerender } = render(panel(r));
    expect(screen.getByRole('status', { name: 'Test Cycle' })).toHaveTextContent(
      'cycle 2: rerunning 1',
    );
    r = reduceRun(r, {
      runId: 'run-1',
      kind: 'end',
      summary: {
        runId: 'ci-1',
        title: 'Plan ci',
        startedAt: '',
        durationMs: 10,
        status: 'passed',
        totals: { tests: 1, passed: 1, failed: 0, notRun: 0 },
        environment: 'dev',
        browser: 'chromium',
        outDir: '/p/results/plans/ci-1',
        consolidated: false,
      },
      reports: {
        html: '/p/results/plans/ci-1/report.html',
        junit: '/p/results/plans/ci-1/junit.xml',
      },
      cycles: 2,
    });
    rerender(panel(r));
    const links = screen.getByLabelText('Consolidated report');
    expect(links).toHaveTextContent('(2 cycles)');
    fireEvent.click(within(links).getByRole('button', { name: 'JUnit' }));
    expect(openReport).toHaveBeenCalledWith('/p', '/p/results/plans/ci-1', 'junit');
    expect(within(links).queryByRole('button', { name: 'JSON' })).toBeNull();
  });
});

const status = (over: Partial<GitStatusDto> = {}): GitStatusDto => ({
  repo: true,
  branch: 'main',
  tracking: 'origin/main',
  ahead: 1,
  behind: 0,
  files: [
    { path: 'tests/a.test.yaml', status: 'M', staged: false },
    { path: 'plans/new.plan.yaml', status: '?', staged: false },
  ],
  ...over,
});

describe('Git panel', () => {
  it('stages, commits, pushes and switches branch through the bridge', async () => {
    const onStatus = vi.fn();
    const bridge = {
      gitStatus: vi.fn().mockResolvedValue(status()),
      gitBranches: vi.fn().mockResolvedValue({ current: 'main', all: ['main', 'dev'] }),
      gitStage: vi.fn().mockResolvedValue(
        status({
          files: [
            { path: 'tests/a.test.yaml', status: 'M', staged: true },
            { path: 'plans/new.plan.yaml', status: '?', staged: false },
          ],
        }),
      ),
      gitCommit: vi.fn().mockResolvedValue(status({ files: [], ahead: 2 })),
      gitPush: vi.fn().mockResolvedValue(status({ files: [], ahead: 0 })),
      gitCheckout: vi.fn().mockResolvedValue(status({ branch: 'dev', files: [] })),
      gitCreateBranch: vi.fn().mockResolvedValue(status({ branch: 'feature', files: [] })),
    };
    window.saral = bridge as unknown as SaralBridge;
    const onFilesChanged = vi.fn();
    render(<GitPanel root="/p" onStatus={onStatus} onFilesChanged={onFilesChanged} />);
    const changes = await screen.findByRole('list', { name: 'Changes' });
    expect(changes).toHaveTextContent('M tests/a.test.yaml');
    // Untracked: an N badge (new), not a bare "?" (M12a-6).
    expect(changes).toHaveTextContent('N plans/new.plan.yaml');
    expect(within(changes).getAllByTitle('Git: untracked')).toHaveLength(1);
    expect(onStatus).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stage tests/a.test.yaml' }));
    const staged = await screen.findByRole('list', { name: 'Staged changes' });
    await waitFor(() => expect(staged).toHaveTextContent('tests/a.test.yaml'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Commit message' }), {
      target: { value: 'Update test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Commit' }));
    await screen.findByText('Commit: done');
    expect(bridge.gitCommit).toHaveBeenCalledWith('/p', 'Update test');
    fireEvent.click(screen.getByRole('button', { name: 'Push' }));
    await screen.findByText('Push: done');
    fireEvent.change(await screen.findByRole('combobox', { name: 'Switch branch' }), {
      target: { value: 'dev' },
    });
    await screen.findByText('Switch to dev: done');
    expect(onFilesChanged).toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'New branch name' }), {
      target: { value: 'feature' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create branch' }));
    await screen.findByText('Create branch feature: done');
  });

  it('shows git errors and a folder that is not a repository', async () => {
    window.saral = {
      gitStatus: vi.fn().mockResolvedValue(status()),
      gitBranches: vi.fn().mockResolvedValue({ current: 'main', all: ['main'] }),
      gitPull: vi.fn().mockRejectedValue(new Error('Authentication failed')),
    } as unknown as SaralBridge;
    const { unmount } = render(<GitPanel root="/p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pull' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Pull: Authentication failed');
    unmount();
    window.saral = {
      gitStatus: vi.fn().mockResolvedValue(status({ repo: false, files: [] })),
    } as unknown as SaralBridge;
    render(<GitPanel root="/p" />);
    expect(await screen.findByText(/not in a git repository/)).toBeInTheDocument();
  });

  it('explorer: git badges, Run plan on a plan, New test plan', () => {
    const onRunPlan = vi.fn();
    const onNewPlan = vi.fn();
    render(
      <ProjectExplorer
        files={[
          { path: 'tests/a.test.yaml', kind: 'test', hasError: false },
          { path: 'plans/ci.plan.yaml', kind: 'plan', hasError: false },
        ]}
        selected={null}
        onSelect={vi.fn()}
        onRun={vi.fn()}
        onRunPlan={onRunPlan}
        onNewPlan={onNewPlan}
        gitStatus={new Map([['tests/a.test.yaml', 'M']])}
      />,
    );
    expect(screen.getByLabelText('git modified')).toHaveTextContent('M');
    fireEvent.contextMenu(screen.getByRole('button', { name: 'ci.plan.yaml' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Run plan' }));
    expect(onRunPlan).toHaveBeenCalledWith('plans/ci.plan.yaml');
    fireEvent.click(screen.getByRole('button', { name: 'New test plan' }));
    expect(onNewPlan).toHaveBeenCalled();
  });
});

describe('Proxy profiles', () => {
  it('creates a profile with write-only credentials, selects it and tests it', async () => {
    const empty: ProxyListDto = { proxies: [], selected: null };
    const corp: ProxyListDto = {
      proxies: [
        {
          path: 'proxies/corp.yaml',
          profile: {
            name: 'corp',
            kind: 'http',
            server: 'http://proxy:8080',
            bypass: [],
            secretRef: 'corp',
          },
          error: null,
        },
      ],
      selected: null,
    };
    const bridge = {
      listProxies: vi.fn().mockResolvedValue(empty),
      saveProxy: vi.fn().mockResolvedValue(corp),
      selectProxy: vi.fn().mockResolvedValue({ ...corp, selected: 'corp' }),
      testProxy: vi
        .fn()
        .mockResolvedValue({ ok: true, url: 'https://login.salesforce.com/', message: 'HTTP 200' }),
    };
    window.saral = bridge as unknown as SaralBridge;
    render(<ProxyDialog root="/p" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New proxy profile' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Proxy name' }), {
      target: { value: 'corp' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Proxy server' }), {
      target: { value: 'http://proxy:8080' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Bypass' }), {
      target: { value: 'localhost, *.corp' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Secret ref' }), {
      target: { value: 'corp' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Proxy user name' }), {
      target: { value: 'u' },
    });
    fireEvent.change(screen.getByLabelText('Proxy password'), { target: { value: 'p' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved proxies/corp.yaml');
    expect(bridge.saveProxy).toHaveBeenCalledWith('/p', {
      profile: {
        name: 'corp',
        kind: 'http',
        server: 'http://proxy:8080',
        bypass: ['localhost', '*.corp'],
        secretRef: 'corp',
      },
      secrets: { username: 'u', password: 'p' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Project proxy' }), {
      target: { value: 'corp' },
    });
    await screen.findByText('Project proxy: corp');
    fireEvent.click(screen.getByRole('button', { name: 'Test proxy' }));
    expect(await screen.findByRole('status', { name: 'Test result of corp' })).toHaveTextContent(
      'Reachable: HTTP 200',
    );
  });

  it('profileOf builds pac and socks profiles', () => {
    const base = {
      name: 'x',
      server: '',
      bypass: '',
      secretRef: '',
      pacUrl: '',
      username: '',
      password: '',
    };
    expect(profileOf({ ...base, kind: 'pac', pacUrl: ' http://wpad/p.pac ' })).toEqual({
      name: 'x',
      kind: 'pac',
      pacUrl: 'http://wpad/p.pac',
    });
    expect(profileOf({ ...base, kind: 'socks', server: 'socks5://h:1080' })).toEqual({
      name: 'x',
      kind: 'socks',
      server: 'socks5://h:1080',
      bypass: [],
    });
  });

  it('Browser permissions: shows the project values and saves a change', async () => {
    const current = {
      notifications: 'block',
      geolocation: 'ask',
      clipboard: 'ask',
      camera: 'ask',
      microphone: 'ask',
    } as const;
    const bridge = {
      getBrowserPermissions: vi.fn().mockResolvedValue(current),
      setBrowserPermissions: vi
        .fn()
        .mockImplementation((_r: string, p: unknown) => Promise.resolve(p)),
    };
    window.saral = bridge as unknown as SaralBridge;
    render(<BrowserPermissionsDialog root="/p" onClose={vi.fn()} />);
    const notifications = await screen.findByRole('combobox', { name: 'Notifications' });
    expect(notifications).toHaveValue('block');
    fireEvent.change(screen.getByRole('combobox', { name: 'Location' }), {
      target: { value: 'allow' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Browser permissions saved');
    expect(bridge.setBrowserPermissions).toHaveBeenCalledWith('/p', {
      ...current,
      geolocation: 'allow',
    });
  });
});
