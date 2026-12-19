import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StepOptions } from '@saral/model';
import { resolveEvidence } from '@saral/model';
import type { SaralBridge } from '../../../shared/ipc';
import { EffectiveEvidenceContext, EvidenceDialog, EvidenceFields } from './EvidenceFields';
import { RunOptionsFields, togglesEvidence, togglesSet } from './RunOptions';
import { OptionsSection } from './sections/ActionSections';
import { ProjectExplorer } from './ProjectExplorer';
import { ReportsBrowser } from './RunView';

const bridge = (b: Partial<SaralBridge>) => {
  window.saral = b as unknown as SaralBridge;
};

describe('Evidence fields (M12a-6)', () => {
  it('Inherit shows the value below and where it comes from; a choice sets the field', () => {
    const onChange = vi.fn();
    render(
      <EvidenceFields
        value={{ video: 'always' }}
        below={{ project: { trace: 'off' } }}
        onChange={onChange}
      />,
    );
    const trace = screen.getByRole('combobox', { name: 'Trace' });
    expect(
      within(trace).getByRole('option', { name: 'Inherit (Off · from project)' }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('combobox', { name: 'Screenshots' })).getByRole('option', {
        name: 'Inherit (On failure · default)',
      }),
    ).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Video' })).toHaveValue('always');
    fireEvent.change(screen.getByRole('combobox', { name: 'Screenshots' }), {
      target: { value: 'onFailure' },
    });
    expect(onChange).toHaveBeenLastCalledWith({ video: 'always', screenshots: 'onFailure' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Video' }), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('the project dialog loads and saves saral.project.yaml Evidence', async () => {
    const setProjectEvidence = vi.fn(async (_r: string, e: unknown) => e);
    bridge({
      getProjectEvidence: vi.fn().mockResolvedValue({ video: 'onFailure' }),
      setProjectEvidence: setProjectEvidence as never,
    });
    render(<EvidenceDialog root="/p" onClose={vi.fn()} />);
    const video = await screen.findByRole('combobox', { name: 'Video' });
    expect(video).toHaveValue('onFailure');
    fireEvent.change(screen.getByRole('combobox', { name: 'Trace' }), {
      target: { value: 'always' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(setProjectEvidence).toHaveBeenCalledWith('/p', {
        video: 'onFailure',
        trace: 'always',
      }),
    );
    expect(await screen.findByText('Evidence saved')).toBeTruthy();
  });
});

describe('Run options (M12a-6)', () => {
  it('maps the toggles to run options Evidence; unset uses the settings', () => {
    expect(togglesEvidence({})).toBeUndefined();
    expect(togglesEvidence({ screenshots: true, video: true, trace: false })).toEqual({
      screenshots: 'onFailure',
      video: 'always',
      trace: 'off',
    });
    expect(togglesEvidence({ screenshots: false })).toEqual({ screenshots: 'never' });
    expect(togglesSet({ video: true, trace: undefined })).toBe(1);
    const onChange = vi.fn();
    render(<RunOptionsFields value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Video' }), { target: { value: 'on' } });
    expect(onChange).toHaveBeenLastCalledWith({ video: true });
  });
});

describe('Step Behaviour (M12a-6)', () => {
  const options: StepOptions = {
    screenshot: 'inherit',
    continueOnFail: false,
    retries: 'inherit',
    disabled: false,
    scrollIntoView: true,
    highlight: false,
  };

  it('Inherit is the default and shows the effective value and its source', () => {
    const onChange = vi.fn();
    render(
      <EffectiveEvidenceContext.Provider
        value={resolveEvidence({
          test: { screenshots: 'always' },
          project: { screenshots: 'never' },
        })}
      >
        <OptionsSection options={options} onChange={onChange} />
      </EffectiveEvidenceContext.Provider>,
    );
    expect(screen.getByRole('combobox', { name: 'Screenshot' })).toHaveValue('inherit');
    expect(screen.getByTestId('effective-screenshot')).toHaveTextContent(
      'Effective: Always (from test)',
    );
    expect(
      within(screen.getByRole('combobox', { name: 'Screenshot' })).queryByRole('option', {
        name: 'On failure',
      }),
    ).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Screenshot' }), {
      target: { value: 'never' },
    });
    expect(onChange).toHaveBeenLastCalledWith({ ...options, screenshot: 'never' });
  });
});

describe('Explorer and Run history (M12a-6)', () => {
  it('hides .test.yaml in the tree but keeps it for screen readers; Git status is a badge', () => {
    render(
      <ProjectExplorer
        files={[{ path: 'tests/a/CreateLead.test.yaml', kind: 'test', hasError: false }]}
        selected={null}
        onSelect={vi.fn()}
        onRun={vi.fn()}
        gitStatus={new Map([['tests/a/CreateLead.test.yaml', '?']])}
      />,
    );
    const row = screen.getByRole('button', { name: /CreateLead\.test\.yaml/ });
    expect(within(row).getByText('.test.yaml')).toHaveClass('file-ext');
    const badge = within(row).getByLabelText('git untracked');
    expect(badge).toHaveTextContent('N');
    expect(badge).toHaveAttribute('title', 'Git: untracked');
    expect(badge).toHaveClass('git-badge', 'git-n');
  });

  it('Reports column: separate chips plus Open report and Open folder', async () => {
    const openReport = vi.fn().mockResolvedValue('x');
    const openRunFolder = vi.fn().mockResolvedValue('x');
    bridge({
      listRuns: vi.fn().mockResolvedValue([
        {
          runId: 'r1',
          title: 'tests/a',
          startedAt: '2026-12-19T10:00:00.000Z',
          durationMs: 1,
          status: 'passed',
          totals: { tests: 1, passed: 1, failed: 0, notRun: 0 },
          environment: null,
          browser: 'chromium',
          outDir: '/p/results/runs/r1',
          consolidated: false,
        },
      ]),
      openReport,
      openRunFolder,
    });
    render(<ReportsBrowser root="/p" refreshKey={0} />);
    const group = await screen.findByRole('group', { name: 'Reports of r1' });
    const names = within(group)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['Open report', 'Open folder', 'HTML', 'JUnit', 'JSON', 'CSV']);
    fireEvent.click(within(group).getByRole('button', { name: 'Open report' }));
    expect(openReport).toHaveBeenCalledWith('/p', '/p/results/runs/r1', 'html');
    fireEvent.click(within(group).getByRole('button', { name: 'CSV' }));
    expect(openReport).toHaveBeenLastCalledWith('/p', '/p/results/runs/r1', 'csv');
    fireEvent.click(within(group).getByRole('button', { name: 'Open folder' }));
    expect(openRunFolder).toHaveBeenCalledWith('/p', '/p/results/runs/r1');
  });
});
