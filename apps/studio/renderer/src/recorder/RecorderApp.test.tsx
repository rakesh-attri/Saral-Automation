import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
