import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SaralBridge } from '../../../shared/ipc';
import { VariablesPanel, showValue } from './VariablesPanel';

describe('VariablesPanel', () => {
  it('lists name, scope and value, masked secrets, and the last step output', async () => {
    const builderVariables = vi.fn().mockResolvedValue({
      variables: [
        { name: 'leadId', scope: 'test', value: '00Q000000000001AAA' },
        { name: 'pwd', scope: 'env', value: '***' },
      ],
      lastOutput: { stepId: 's_7f2c', value: 'Acme' },
    });
    window.saral = { builderVariables } as unknown as SaralBridge;
    const { rerender } = render(<VariablesPanel refreshKey={0} />);
    const table = await screen.findByRole('table', { name: 'Variables' });
    const pwd = within(table).getByText('pwd').closest('tr') as HTMLElement;
    expect(pwd).toHaveTextContent('env');
    expect(pwd).toHaveTextContent('***');
    expect(screen.getByLabelText('Last step output')).toHaveTextContent('s_7f2c');
    expect(screen.getByLabelText('Last step output')).toHaveTextContent('Acme');
    rerender(<VariablesPanel refreshKey={1} />);
    expect(builderVariables).toHaveBeenCalledTimes(2);
  });

  it('shows lists and long text compactly', () => {
    expect(showValue(['a', 'b'])).toBe('["a","b"]');
    expect(showValue('x'.repeat(200))).toHaveLength(118);
  });
});
