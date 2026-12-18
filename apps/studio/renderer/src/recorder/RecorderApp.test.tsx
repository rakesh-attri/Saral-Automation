import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it("runs in the Recorder's own browser by default; Fresh browser opens a new one and is kept", async () => {
    const { unmount } = render(<RecorderApp />);
    const runTest = await screen.findByRole('button', { name: 'Run test' });
    const fresh = screen.getByRole('checkbox', { name: 'Fresh browser' });
    expect(fresh).not.toBeChecked();

    fireEvent.click(runTest);
    await waitFor(() => expect(runStart).toHaveBeenCalledTimes(1));
    expect(runStart).toHaveBeenLastCalledWith(
      '/p',
      expect.objectContaining({ tests: [state.relPath], inRecorder: true }),
    );
    await screen.findByText('Running the test in this browser…');
    expect(fresh).toBeDisabled();
    endRun('run-1');

    fireEvent.click(fresh);
    fireEvent.click(runTest);
    await waitFor(() => expect(runStart).toHaveBeenCalledTimes(2));
    expect(runStart).toHaveBeenLastCalledWith('/p', expect.objectContaining({ inRecorder: false }));
    await screen.findByText('Running the test in a fresh browser…');

    // The choice is remembered for the next Recorder window.
    unmount();
    render(<RecorderApp />);
    expect(await screen.findByRole('checkbox', { name: 'Fresh browser' })).toBeChecked();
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
