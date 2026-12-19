import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHORTCUTS } from './shortcuts';

const RECORDER = join(import.meta.dirname, '../../../../packages/recorder/src');

describe('Keyboard shortcuts', () => {
  it('lists only bindings the code still handles', () => {
    for (const g of SHORTCUTS)
      for (const s of g.items) {
        const file = s.source.startsWith('recorder:')
          ? join(RECORDER, s.source.slice('recorder:'.length))
          : join(import.meta.dirname, s.source);
        expect(readFileSync(file, 'utf8'), `${s.keys} (${s.source})`).toContain(s.check);
      }
  });
});
