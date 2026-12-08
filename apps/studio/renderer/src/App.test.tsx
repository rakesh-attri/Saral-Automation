import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('shows app info from the preload bridge', async () => {
    window.saral = {
      getAppInfo: vi.fn().mockResolvedValue({
        name: 'SaralAutomation Studio',
        version: '1.2.3',
        platform: 'win32',
        versions: { electron: '40', chrome: '1', node: '1' },
      }),
      ping: vi.fn(),
    };
    render(<App />);
    expect(await screen.findByTestId('app-info')).toHaveTextContent('v1.2.3 · Electron 40 · win32');
  });
});
