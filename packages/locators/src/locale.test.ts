import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  formatNumber,
  formatPattern,
  normalizeNumber,
  parseIso,
  parsePattern,
} from './index';

describe('locale helpers', () => {
  it('formats and parses Salesforce date/time patterns', () => {
    const p = parseIso('2026-01-05T09:07');
    expect(formatPattern(p, 'MMM d, yyyy')).toBe('Jan 5, 2026');
    expect(formatPattern(p, 'dd/MM/yyyy HH:mm')).toBe('05/01/2026 09:07');
    expect(formatPattern(p, 'h:mm a')).toBe('9:07 AM');
    expect(parsePattern('Jan 5, 2026', 'MMM d, yyyy')).toMatchObject({ y: 2026, mo: 1, d: 5 });
    expect(parsePattern('9:07 PM', 'h:mm a')).toMatchObject({ h: 21, mi: 7 });
    expect(parsePattern('12:15 AM', 'h:mm a')).toMatchObject({ h: 0 });
    expect(parsePattern('nope', 'MMM d, yyyy')).toBeNull();
  });

  it('formats and normalizes numbers', () => {
    const de = { ...DEFAULT_LOCALE, decimal: ',', grouping: '.' };
    expect(formatNumber('1234.5', de)).toBe('1234,5');
    expect(normalizeNumber('1.234,50 €', de)).toBe('1234.5');
    expect(normalizeNumber('$1,234.50', DEFAULT_LOCALE)).toBe('1234.5');
    expect(normalizeNumber('12.5%', DEFAULT_LOCALE)).toBe('12.5');
    expect(normalizeNumber('-7', DEFAULT_LOCALE)).toBe('-7');
    expect(() => formatNumber('abc', DEFAULT_LOCALE)).toThrow();
  });
});
