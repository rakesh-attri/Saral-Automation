import { describe, expect, it } from 'vitest';
import { aimMismatch } from './aim';
import { RECORDER_SCRIPT } from './inject';

describe('aimMismatch (K03 guard)', () => {
  it('passes when the highlighted, clicked and under-pointer fields agree', () => {
    expect(
      aimMismatch({ aimed: 'Last Name', target: 'Last Name', underPointer: 'Last Name' }),
    ).toBeNull();
  });

  it('refuses when the click reached another field than the one highlighted (form scrolled)', () => {
    const w = aimMismatch({
      aimed: 'Last Name',
      target: 'Lead Source',
      underPointer: 'Lead Source',
    });
    expect(w).toMatch(/"Last Name" was highlighted but the click reached "Lead Source"/);
    expect(w).toMatch(/Nothing was recorded/);
  });

  it('refuses when the element under the pointer is no longer the event target', () => {
    expect(aimMismatch({ aimed: 'Company', target: 'Company', underPointer: 'Industry' })).toMatch(
      /reached "Company" but the pointer is now on "Industry"/,
    );
  });

  it('refuses when a field was aimed at but the click hit something outside any field', () => {
    expect(aimMismatch({ aimed: 'Last Name', target: null })).toMatch(
      /"Last Name" was highlighted but the click reached another element/,
    );
  });

  it('ignores case, spacing and the required-field marker', () => {
    expect(aimMismatch({ aimed: '*Last  Name', target: 'last name' })).toBeNull();
    expect(aimMismatch({ aimed: 'Last  Name *', target: 'last name' })).toBeNull();
  });

  it('does not judge what it did not see: no hover, a non-field hover, no pointer check', () => {
    expect(aimMismatch({ target: 'Lead Source' })).toBeNull();
    expect(aimMismatch({ aimed: null, target: 'Lead Source' })).toBeNull();
    expect(aimMismatch({ aimed: undefined, target: null, underPointer: undefined })).toBeNull();
  });

  it('a capture on a non-field (button) where nothing moved passes', () => {
    expect(aimMismatch({ aimed: null, target: null, underPointer: null })).toBeNull();
  });

  it('is serialised into the recorder script and still works stand-alone', () => {
    expect(RECORDER_SCRIPT).toContain('aimMismatch');
    // The page gets the function text only: it must not depend on module scope.
    const fn = new Function(`return (${aimMismatch.toString()});`)() as typeof aimMismatch;
    expect(fn({ aimed: 'Last Name', target: 'Lead Source' })).toMatch(/Lead Source/);
    expect(fn({ aimed: 'Last Name', target: 'Last Name' })).toBeNull();
    expect(() => new Function(RECORDER_SCRIPT)).not.toThrow();
  });
});
