import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestCaseSchema } from '@saral/model';
import type { RunEventDto, SaralBridge } from '../../../shared/ipc';
import { RecorderApp } from './RecorderApp';

const state = {
  root: '/p',
  connection: 'AdminDev',
  relPath: 'tests/m13a/NewLead.test.yaml',
  docked: true,
};

/** Every bridge call resolves to nothing; event subscriptions return an unsubscribe. */
function bridge(overrides: Partial<Record<keyof SaralBridge, unknown>>): SaralBridge {
  const fns = new Map<string | symbol, unknown>(Object.entries(overrides));
  return new Proxy({} as SaralBridge, {
    get: (_t, key) => {
      if (!fns.has(key))
        fns.set(
          key,
          String(key).startsWith('on')
            ? vi.fn(() => () => undefined)
            : vi.fn(async () => undefined),
        );
      return fns.get(key);
    },
  });
}

describe('Docked Recorder: Run test (M12a-1)', () => {
  let runStart: ReturnType<typeof vi.fn>;
  let runEvent: (e: RunEventDto) => void = () => undefined;
  beforeEach(() => {
    localStorage.clear();
    let n = 0;
    runStart = vi.fn(async () => ({ runId: `run-${++n}`, title: 't', tests: [], debug: false }));
    window.saral = bridge({
      builderState: vi.fn(async () => state),
      readTest: vi.fn(async () => ({ id: 't_1', name: 'New Lead', steps: [] })),
      runStart,
      onRunEvent: vi.fn((cb: (e: RunEventDto) => void) => {
        runEvent = cb;
        return () => undefined;
      }),
    });
  });
  const endRun = (runId: string) =>
    act(() => runEvent({ runId, kind: 'end', summary: {}, reports: {} } as unknown as RunEventDto));

  /** Opens the More menu and returns the item. */
  const menuItem = async (name: string | RegExp, role = 'menuitem') => {
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    return screen.getByRole(role as 'menuitem', { name });
  };

  it("runs in the Recorder's own browser by default; Fresh browser opens a new one and is kept", async () => {
    const { unmount } = render(<RecorderApp />);
    const runTest = await screen.findByRole('button', { name: 'Run test' });
    expect(await menuItem('Fresh browser', 'menuitemcheckbox')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    fireEvent.keyDown(screen.getByRole('menu', { name: 'More' }), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(runTest);
    await waitFor(() => expect(runStart).toHaveBeenCalledTimes(1));
    expect(runStart).toHaveBeenLastCalledWith(
      '/p',
      expect.objectContaining({ tests: [state.relPath], inRecorder: true }),
    );
    await screen.findByText('Running the test in this browser…');
    expect(await menuItem('Fresh browser', 'menuitemcheckbox')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    endRun('run-1');

    fireEvent.click(await menuItem('Fresh browser', 'menuitemcheckbox'));
    fireEvent.click(runTest);
    await waitFor(() => expect(runStart).toHaveBeenCalledTimes(2));
    expect(runStart).toHaveBeenLastCalledWith('/p', expect.objectContaining({ inRecorder: false }));
    await screen.findByText('Running the test in a fresh browser…');

    // The choice is remembered for the next Recorder window.
    unmount();
    render(<RecorderApp />);
    expect(await menuItem('Fresh browser', 'menuitemcheckbox')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});

describe('Docked Recorder: failure summary (M12a-5)', () => {
  let runEvent: (e: RunEventDto) => void = () => undefined;
  beforeEach(() => {
    localStorage.clear();
    window.saral = bridge({
      builderState: vi.fn(async () => state),
      readTest: vi.fn(async () => ({ id: 't_1', name: 'New Lead', steps: [] })),
      runStart: vi.fn(async () => ({
        runId: 'run-9',
        title: 't',
        tests: [state.relPath],
        debug: false,
      })),
      runScreenshot: vi.fn(async () => 'data:image/png;base64,AAAA'),
      onRunEvent: vi.fn((cb: (e: RunEventDto) => void) => {
        runEvent = cb;
        return () => undefined;
      }),
    });
  });

  it('a failed run names the step, its error and screenshot; never a bare "Run failed"', async () => {
    render(<RecorderApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run test' }));
    await screen.findByText(/Running the test/);
    act(() =>
      runEvent({
        runId: 'run-9',
        kind: 'testEnd',
        index: 0,
        result: {
          testId: 't_1',
          name: 'New Lead',
          file: null,
          environment: null,
          status: 'failed',
          startedAt: '',
          durationMs: 1,
          steps: [],
          variables: {},
          outDir: '/p/results/runs/r',
          failure: {
            kind: 'browserClosed',
            text: 'The browser closed while step "Click Save" was running',
            stepId: 's_save',
            label: 'Click Save',
            message: 'The browser closed while step "Click Save" was running',
            screenshot: '/p/results/runs/r/s_save.png',
          },
        },
      } as unknown as RunEventDto),
    );
    act(() =>
      runEvent({ runId: 'run-9', kind: 'end', summary: {}, reports: {} } as unknown as RunEventDto),
    );
    const alert = await screen.findByRole('alert', { name: 'Run failure' });
    expect(alert).toHaveTextContent('The browser closed while step "Click Save" was running');
    expect(within(alert).getByRole('button', { name: 'Show step' })).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: 'Show screenshot' })).toBeInTheDocument();
    expect(screen.queryByText(/^Run failed$/)).toBeNull();
  });

  it('a run that could not start says why', async () => {
    render(<RecorderApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run test' }));
    await screen.findByText(/Running the test/);
    act(() =>
      runEvent({ runId: 'run-9', kind: 'error', message: 'Project load failed' } as RunEventDto),
    );
    expect(await screen.findByRole('status', { name: 'Last run' })).toHaveTextContent(
      'Saral could not run the test: Project load failed',
    );
  });
});

describe('Docked Recorder: layout (M12a-2)', () => {
  let paused: ReturnType<typeof vi.fn>;
  let undock: ReturnType<typeof vi.fn>;
  let builderEvent: (e: unknown) => void = () => undefined;
  beforeEach(() => {
    localStorage.clear();
    paused = vi.fn(async (on: boolean) => ({ ...state, paused: on }));
    undock = vi.fn(async () => null);
    window.saral = bridge({
      builderState: vi.fn(async () => ({ ...state, recordClicks: false, autoNav: true })),
      builderSetPaused: paused,
      undockRecorder: undock,
      builderVariables: vi.fn(async () => ({ variables: [], lastOutput: null })),
      onBuilderEvent: vi.fn((cb: (e: unknown) => void) => {
        builderEvent = cb;
        return () => undefined;
      }),
    });
  });

  it('one header: the test name once, Recording / Paused, Run test and the More menu', async () => {
    render(<RecorderApp />);
    const header = (await screen.findByRole('button', { name: 'Run test' })).closest(
      'header',
    ) as HTMLElement;
    expect(header).toHaveTextContent('NewLead');
    expect(screen.queryByText('Saral Recorder', { selector: 'strong' })).toBeNull();
    expect(
      within(header)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(['Recording', 'Run test', 'Finish', '']);
    fireEvent.click(screen.getByRole('button', { name: 'Recording: pause recording' }));
    await waitFor(() => expect(paused).toHaveBeenCalledWith(true));
    expect(await screen.findByRole('button', { name: 'Paused: resume recording' })).toBeVisible();
    // Undock, Variables and the rest are in the More menu.
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const items = [...screen.getByRole('menu', { name: 'More' }).querySelectorAll('button')].map(
      (m) => m.textContent,
    );
    expect(items.slice(0, 6)).toEqual([
      'Run from here',
      'Fresh browser',
      'Video',
      'Record clicks',
      'Auto page steps',
      'Resume recording',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Variables…' }));
    expect(await screen.findByRole('dialog', { name: 'Variables' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undock' }));
    await waitFor(() => expect(undock).toHaveBeenCalledOnce());
  });

  it('the step tree is resizable with the keyboard and keeps its height', async () => {
    const { unmount } = render(<RecorderApp />);
    const grip = await screen.findByRole('separator', { name: 'Resize the step tree' });
    const h = Number(grip.getAttribute('aria-valuenow'));
    fireEvent.keyDown(grip, { key: 'ArrowDown' });
    expect(Number(grip.getAttribute('aria-valuenow'))).toBe(h + 20);
    unmount();
    render(<RecorderApp />);
    expect(
      Number(
        (await screen.findByRole('separator', { name: 'Resize the step tree' })).getAttribute(
          'aria-valuenow',
        ),
      ),
    ).toBe(h + 20);
  });

  it('a recorded step is selected and highlighted; the status line shows what happened', async () => {
    const { container } = render(<RecorderApp />);
    await screen.findByRole('button', { name: 'Run test' });
    act(() =>
      builderEvent({ kind: 'recorded', relPath: state.relPath, stepId: 's_new1', status: 'Done' }),
    );
    expect(container.querySelector('style')?.textContent).toContain('[data-step-id="s_new1"]');
    expect(screen.getByRole('status')).toHaveTextContent('Done');
  });
});

describe('Docked Recorder: Run from here (M12a-1b)', () => {
  const test = TestCaseSchema.parse({
    id: 't_1',
    name: 'New Lead',
    steps: [
      { id: 's_c', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_p',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps: [{ id: 's_co', type: 'sleep', ms: 1 }],
      },
    ],
  });
  let runStart: ReturnType<typeof vi.fn>;
  let check: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    runStart = vi.fn(async () => ({ runId: 'run-1', title: 't', tests: [], debug: false }));
    check = vi.fn();
    window.saral = bridge({
      builderState: vi.fn(async () => state),
      docOpen: vi.fn(async () => ({
        ok: true,
        state: {
          root: '/p',
          relPath: state.relPath,
          test,
          dirty: false,
          canUndo: false,
          canRedo: false,
        },
      })),
      builderCheckRunFrom: check,
      runStart,
    });
  });

  const selectCompany = async () => {
    render(<RecorderApp />);
    fireEvent.click(await screen.findByText(/s_co/));
    const btn = screen.getAllByRole('button', { name: 'Run from here' })[0] as HTMLElement;
    await waitFor(() => expect(btn).toBeEnabled());
    return btn;
  };

  it("on the step's page: runs from the step in this browser", async () => {
    check.mockResolvedValue({ ok: true });
    fireEvent.click(await selectCompany());
    await waitFor(() => expect(runStart).toHaveBeenCalled());
    expect(check).toHaveBeenCalledWith('s_co');
    expect(runStart).toHaveBeenCalledWith(
      '/p',
      expect.objectContaining({ fromStepId: 's_co', inRecorder: true }),
    );
  });

  it('on another page: warns, and offers Run whole test instead', async () => {
    check.mockResolvedValue({
      ok: false,
      expected: 'Lead · new',
      actual: 'Lead · view',
      message: 'This step runs on Lead · new, but the browser is on Lead · view.',
    });
    fireEvent.click(await selectCompany());
    const warning = await screen.findByRole('alertdialog', {
      name: 'Wrong page for Run from here',
    });
    expect(warning).toHaveTextContent('the browser is on Lead · view');
    expect(runStart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(runStart).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Run from here' })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Run whole test instead' }));
    await waitFor(() => expect(runStart).toHaveBeenCalledTimes(1));
    expect(runStart.mock.calls[0]?.[1]).not.toHaveProperty('fromStepId');
  });

  it('with Fresh browser: no page check (the run opens the start page itself)', async () => {
    localStorage.setItem('saral.recorderFreshBrowser', 'true');
    fireEvent.click(await selectCompany());
    await waitFor(() => expect(runStart).toHaveBeenCalled());
    expect(check).not.toHaveBeenCalled();
    expect(runStart).toHaveBeenCalledWith(
      '/p',
      expect.objectContaining({ fromStepId: 's_co', inRecorder: false }),
    );
  });
});

describe('Docked Recorder: Finish, close and Video (M12a-6)', () => {
  it('Finish saves and closes through main; Close asks first and stops on Cancel', async () => {
    localStorage.clear();
    const finishRecorder = vi.fn(async () => state.relPath);
    let answer = false;
    const confirmCloseRecorder = vi.fn(async () => answer);
    const closeBuilder = vi.fn(async () => null);
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    window.saral = bridge({
      builderState: vi.fn(async () => state),
      finishRecorder,
      confirmCloseRecorder,
      closeBuilder,
    });
    render(<RecorderApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(finishRecorder).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close Saral Recorder' }));
    await waitFor(() => expect(confirmCloseRecorder).toHaveBeenCalledTimes(1));
    expect(closeBuilder).not.toHaveBeenCalled();
    answer = true;
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close Saral Recorder' }));
    await waitFor(() => expect(closeBuilder).toHaveBeenCalledTimes(1));
    close.mockRestore();
  });

  it('Video asks Run test for a video (main runs it in a fresh browser)', async () => {
    localStorage.clear();
    const runStart = vi.fn(async () => ({
      runId: 'run-1',
      title: 't',
      tests: [state.relPath],
      debug: false,
      freshForVideo: true,
    }));
    window.saral = bridge({ builderState: vi.fn(async () => state), runStart });
    render(<RecorderApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
    await waitFor(() =>
      expect(runStart).toHaveBeenCalledWith(
        '/p',
        expect.objectContaining({ inRecorder: true, evidence: { video: 'always' } }),
      ),
    );
    await screen.findByText('Running the test in a fresh browser…');
  });
});
