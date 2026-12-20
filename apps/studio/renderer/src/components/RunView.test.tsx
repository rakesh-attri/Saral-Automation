import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectFileDto, RunEventDto, SaralBridge, TestResult } from '../../../shared/ipc';
import { RunPanel, newRun, reduceRun, type RunState } from './RunView';
import { ProjectExplorer } from './ProjectExplorer';

const info = {
  runId: 'run-1',
  title: 'tests/lead',
  tests: ['tests/lead/A.test.yaml'],
  debug: true,
};
const result: TestResult = {
  testId: 't_a',
  name: 'A',
  file: '/p/tests/lead/A.test.yaml',
  environment: 'dev',
  status: 'failed',
  startedAt: '2026-12-12T10:00:00.000Z',
  durationMs: 4000,
  steps: [
    {
      id: 'row:1',
      type: 'dataRow',
      label: 'Row 1 · Company=Acme',
      status: 'failed',
      startedAt: '',
      durationMs: 3000,
      attempts: 1,
      screenshots: ['/p/results/runs/r/shot.png'],
      logs: [],
      children: [],
      error: { name: 'E', message: 'Save failed' },
    },
  ],
  variables: {},
  outDir: '/p/results/runs/r',
  rows: [
    { index: 1, values: { Company: 'Acme' }, status: 'failed', durationMs: 3000, variables: {} },
    {
      index: 2,
      values: { Company: 'Beta' },
      status: 'passed',
      durationMs: 1000,
      variables: {},
      recordIds: ['00Q1'],
    },
  ],
};

type NoId<T> = T extends unknown ? Omit<T, 'runId'> : never;
const ev = (e: NoId<RunEventDto>): RunEventDto => ({ runId: 'run-1', ...e }) as RunEventDto;

beforeEach(() => {
  window.saral = {
    readTest: vi.fn(async () => ({
      ok: true,
      test: { id: 't_a', name: 'A', steps: [{ id: 's_1', type: 'setValues', values: [] }] },
    })),
    runDebug: vi.fn(async () => true),
    runStop: vi.fn(async () => null),
    runVariables: vi.fn(async () => [{ name: 'LeadId', scope: 'test', value: '00Q1' }]),
    runSetVariable: vi.fn(async () => [{ name: 'LeadId', scope: 'test', value: 'x' }]),
    runScreenshot: vi.fn(async () => 'data:image/png;base64,AAAA'),
    rerunFailed: vi.fn(),
    openReport: vi.fn(async () => '/p/report.html'),
    listRuns: vi.fn(async () => []),
  } as unknown as SaralBridge;
});
afterEach(cleanup);

describe('Run view', () => {
  it('reduces events: live step status, pause, data row, result, end', () => {
    let r: RunState = newRun(info);
    r = reduceRun(r, ev({ kind: 'testStart', index: 0, file: 'tests/lead/A.test.yaml' }));
    r = reduceRun(r, ev({ kind: 'step', index: 0, phase: 'start', stepId: 's_1', callDepth: 0 }));
    expect(r.tests[0]?.live['s_1']?.status).toBe('running');
    r = reduceRun(r, ev({ kind: 'log', index: 0, message: 'data row 2 of 5' }));
    expect(r.tests[0]?.row).toBe('2 of 5');
    r = reduceRun(
      r,
      ev({
        kind: 'paused',
        info: { testId: 't_a', stepId: 's_1', label: 'S1', reason: 'breakpoint', callDepth: 0 },
      }),
    );
    expect(r.state).toBe('paused');
    r = reduceRun(r, ev({ kind: 'paused', info: null }));
    expect(r.state).toBe('running');
    r = reduceRun(r, ev({ kind: 'testEnd', index: 0, result }));
    expect(r.tests[0]?.result?.status).toBe('failed');
    r = reduceRun(r, ev({ kind: 'error', message: 'boom' }));
    expect(r).toMatchObject({ state: 'error', error: 'boom' });
  });

  it('paused debug run: toolbar commands, variables panel, Stop', async () => {
    let r = reduceRun(
      newRun(info),
      ev({ kind: 'testStart', index: 0, file: 'tests/lead/A.test.yaml' }),
    );
    r = reduceRun(
      r,
      ev({
        kind: 'paused',
        info: {
          testId: 't_a',
          stepId: 's_1',
          label: 'Set values',
          reason: 'breakpoint',
          callDepth: 0,
        },
      }),
    );
    render(
      <RunPanel
        root="/p"
        runs={[r]}
        active="run-1"
        onActive={vi.fn()}
        onCloseRun={vi.fn()}
        onRerun={vi.fn()}
        onHide={vi.fn()}
      />,
    );
    expect(screen.getByRole('status', { name: 'Paused' })).toHaveTextContent('Set values');
    fireEvent.click(screen.getByRole('button', { name: 'Step over' }));
    expect(window.saral.runDebug).toHaveBeenCalledWith('run-1', { kind: 'stepOver' });
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(window.saral.runDebug).toHaveBeenCalledWith('run-1', { kind: 'continue' });
    const vars = await screen.findByRole('region', { name: 'Variables' });
    expect(vars).toHaveTextContent('LeadId');
    fireEvent.click(within(vars).getByRole('button', { name: '00Q1' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Variable value' }), {
      target: { value: 'x' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(window.saral.runSetVariable).toHaveBeenCalledWith('run-1', 'LeadId', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(window.saral.runStop).toHaveBeenCalledWith('run-1');
  });

  it('finished run: data rows, errors, screenshots, Rerun failed and reports', async () => {
    let r = reduceRun(newRun(info), ev({ kind: 'testEnd', index: 0, result }));
    r = reduceRun(
      r,
      ev({
        kind: 'end',
        summary: {
          runId: 'r',
          title: 't',
          startedAt: '',
          durationMs: 4000,
          status: 'failed',
          totals: { tests: 1, passed: 0, failed: 1, notRun: 0 },
          environment: 'dev',
          browser: 'chromium',
          outDir: '/p/results/runs/r',
          consolidated: false,
        },
        reports: { html: '/p/results/runs/r/report.html' },
      }),
    );
    render(
      <RunPanel
        root="/p"
        runs={[r]}
        active="run-1"
        onActive={vi.fn()}
        onCloseRun={vi.fn()}
        onRerun={vi.fn()}
        onHide={vi.fn()}
      />,
    );
    const rows = screen.getByRole('table', { name: 'Data rows of tests/lead/A.test.yaml' });
    expect(within(rows).getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByText('Save failed').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Show screenshot' }));
    expect(await screen.findByRole('img', { name: 'Screenshot shot.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open HTML report' }));
    expect(window.saral.openReport).toHaveBeenCalledWith('/p', '/p/results/runs/r', 'html');
    expect(screen.getByRole('button', { name: 'Rerun failed' })).toBeTruthy();
    expect(screen.getByLabelText('Run summary')).toHaveTextContent('0 of 1 passed');
  });
});

describe('Locator healed in the Run view (M12a-5)', () => {
  it('names the fallback that matched; Update locator makes it the primary', async () => {
    const healed: TestResult = {
      ...result,
      status: 'passed',
      rows: [],
      steps: [
        {
          id: 's_9',
          type: 'ui.action',
          label: 'Click Saral Tasks card · Add task',
          status: 'passed',
          startedAt: '',
          durationMs: 400,
          attempts: 1,
          screenshots: [],
          logs: [],
          children: [],
          locator: {
            strategy: 'smartLocator',
            matchedIndex: 1,
            healed: true,
            matched: 'role button "Add task"',
          },
        },
      ],
    };
    Object.assign(window.saral, {
      updateLocator: vi.fn(async () => ({ updated: 'test', path: 'tests/lead/A.test.yaml' })),
    });
    const r = reduceRun(newRun(info), ev({ kind: 'testEnd', index: 0, result: healed }));
    render(
      <RunPanel
        root="/p"
        runs={[r]}
        active="run-1"
        onActive={vi.fn()}
        onCloseRun={vi.fn()}
        onRerun={vi.fn()}
        onHide={vi.fn()}
      />,
    );
    const note = screen.getByText(/Locator healed: fallback 1 matched/);
    expect(note).toHaveTextContent('role button "Add task"');
    fireEvent.click(within(note).getByRole('button', { name: 'Update locator' }));
    expect(window.saral.updateLocator).toHaveBeenCalledWith(
      '/p',
      'tests/lead/A.test.yaml',
      's_9',
      1,
    );
    expect(await screen.findByText(/Updated in tests\/lead\/A.test.yaml/)).toBeTruthy();
  });
});

describe('Explorer filter and Run menus', () => {
  const files: ProjectFileDto[] = [
    { path: 'tests/lead/A.test.yaml', kind: 'test', hasError: false },
    { path: 'tests/lead/B.test.yaml', kind: 'test', hasError: false },
    { path: 'data/leads.xlsx', kind: 'data', hasError: false },
  ];
  it('filters by name, Recent and Favourites; Ctrl+click picks tests for Run selected', () => {
    const onRun = vi.fn();
    const onFav = vi.fn();
    render(
      <ProjectExplorer
        files={files}
        selected={null}
        onSelect={vi.fn()}
        onRun={onRun}
        onRunFolder={vi.fn()}
        recent={['data/leads.xlsx']}
        favourites={new Set(['tests/lead/B.test.yaml'])}
        onToggleFavourite={onFav}
      />,
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter files' }), {
      target: { value: 'b.test' },
    });
    expect(screen.getByRole('button', { name: /tests\/lead\/B\.test\.yaml/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /A\.test\.yaml/ })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter files' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Recent' }));
    expect(screen.getByRole('button', { name: /leads\.xlsx/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /A\.test\.yaml/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Favourites' }));
    expect(screen.getByRole('button', { name: /B\.test\.yaml/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Favourite' }));
    expect(onFav).toHaveBeenCalledWith('tests/lead/B.test.yaml');
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    fireEvent.click(screen.getByRole('button', { name: 'A.test.yaml' }), { ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'B.test.yaml' }), { ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Run selected (2)' }));
    expect(onRun).toHaveBeenCalledWith(
      ['tests/lead/A.test.yaml', 'tests/lead/B.test.yaml'],
      '2 selected tests',
    );
  });

  it('right-click a test folder: Run folder; a test: Run', () => {
    const onRun = vi.fn();
    const onRunFolder = vi.fn();
    render(
      <ProjectExplorer
        files={files}
        selected={null}
        onSelect={vi.fn()}
        onRun={onRun}
        onRunFolder={onRunFolder}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /lead$/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Run folder' }));
    expect(onRunFolder).toHaveBeenCalledWith('tests/lead');
    fireEvent.contextMenu(screen.getByRole('button', { name: 'A.test.yaml' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Run' }));
    expect(onRun).toHaveBeenCalledWith(['tests/lead/A.test.yaml'], 'tests/lead/A.test.yaml');
  });
});

describe('Failure summary in the Run view (B11)', () => {
  it('Show step opens the failing step in its test', () => {
    const failed: TestResult = {
      ...result,
      rows: [],
      failure: {
        kind: 'step',
        text: 'Step "Assert Rating" failed: expected "Hot" to equal "Cold"',
        stepId: 's_7',
        label: 'Assert Rating',
        message: 'expected "Hot" to equal "Cold"',
      },
    };
    let r = reduceRun(
      newRun({ ...info, debug: false }),
      ev({ kind: 'testStart', index: 0, file: 'tests/lead/A.test.yaml' }),
    );
    r = reduceRun(r, ev({ kind: 'testEnd', index: 0, result: failed }));
    const onOpenStep = vi.fn();
    render(
      <RunPanel
        root="/p"
        runs={[r]}
        active="run-1"
        onActive={vi.fn()}
        onCloseRun={vi.fn()}
        onRerun={vi.fn()}
        onHide={vi.fn()}
        onOpenStep={onOpenStep}
      />,
    );
    const alert = screen.getByRole('alert', { name: 'Run failure' });
    fireEvent.click(within(alert).getByRole('button', { name: 'Show step' }));
    expect(onOpenStep).toHaveBeenCalledWith('tests/lead/A.test.yaml', 's_7');
  });
});
