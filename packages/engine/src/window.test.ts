import { describe, expect, it } from 'vitest';
import { windowArgs } from './builder';

describe('windowArgs (Docked Recorder)', () => {
  it('opens Chromium-family windows at the bounds; Firefox gets none', () => {
    expect(windowArgs({ x: 10.4, y: -3, width: 1200, height: 800 })).toEqual([
      '--window-position=10,0',
      '--window-size=1200,800',
    ]);
    expect(windowArgs({ x: 0, y: 0, width: 1, height: 1 }, 'firefox')).toEqual([]);
    expect(windowArgs(undefined)).toEqual([]);
  });
});
