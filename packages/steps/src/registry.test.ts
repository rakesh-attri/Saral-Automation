import { describe, expect, it } from 'vitest';
import { STEP_TYPES } from '@saral/model';
import { builtinRegistry } from './index';
import * as ui from './ui';

describe('builtinRegistry', () => {
  it('has an executor for every step type in the model', () => {
    expect(builtinRegistry().types().sort()).toEqual([...STEP_TYPES].sort());
  });
  it('refuses duplicate registrations', () => {
    const r = builtinRegistry();
    expect(() => r.register(r.get('assert'))).toThrow(/already registered/);
  });
  it('has a UI descriptor for every leaf/container step except group', () => {
    expect(
      Object.values(ui)
        .map((u) => u.type)
        .sort(),
    ).toEqual(STEP_TYPES.filter((t) => t !== 'group').sort());
  });
});
