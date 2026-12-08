import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from './index';

describe('@saral/model', () => {
  it('exports its package name', () => {
    expect(PACKAGE_NAME).toBe('@saral/model');
  });
});
