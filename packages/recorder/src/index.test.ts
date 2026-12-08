import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from './index';

describe('@saral/recorder', () => {
  it('exports its package name', () => {
    expect(PACKAGE_NAME).toBe('@saral/recorder');
  });
});
