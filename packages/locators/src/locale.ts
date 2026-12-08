import type { Page } from 'playwright';

/**
 * The user's Salesforce locale formats (from `$A.get('$Locale')`), with en_US defaults.
 * Date/time are the *short* formats: what lightning-datepicker / timepicker display and accept.
 */
export interface LocaleInfo {
  dateFormat: string;
  timeFormat: string;
  decimal: string;
  grouping: string;
}

export const DEFAULT_LOCALE: LocaleInfo = {
  dateFormat: 'M/d/yyyy',
  timeFormat: 'h:mm a',
  decimal: '.',
  grouping: ',',
};

const cache = new WeakMap<Page, LocaleInfo>();

/** Reads the running user's locale from the Lightning runtime; cached per page. */
export async function pageLocale(page: Page): Promise<LocaleInfo> {
  const hit = cache.get(page);
  if (hit) return hit;
  const raw = await page
    .evaluate(() => {
      const a = (window as unknown as { $A?: { get(k: string): unknown } }).$A;
      const l = a?.get('$Locale') as Record<string, unknown> | undefined;
      if (!l) return null;
      return {
        dateFormat: l['shortDateFormat'],
        timeFormat: l['shortTimeFormat'],
        decimal: l['decimal'],
        grouping: l['grouping'],
      };
    })
    .catch(() => null);
  const str = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);
  const info: LocaleInfo = raw
    ? {
        dateFormat: str(raw.dateFormat, DEFAULT_LOCALE.dateFormat),
        timeFormat: str(raw.timeFormat, DEFAULT_LOCALE.timeFormat),
        decimal: str(raw.decimal, DEFAULT_LOCALE.decimal),
        grouping: str(raw.grouping, DEFAULT_LOCALE.grouping),
      }
    : DEFAULT_LOCALE;
  cache.set(page, info);
  return info;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const TOKEN = /yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|ss|a|'[^']*'/g;
const pad = (n: number) => String(n).padStart(2, '0');

export interface DateParts {
  y: number;
  mo: number; // 1-12
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** Formats parts with a Java/Salesforce-style pattern (`MMM d, yyyy`, `dd.MM.yyyy`, `h:mm a`). */
export function formatPattern(p: DateParts, pattern: string): string {
  return pattern.replace(TOKEN, (t) => {
    switch (t) {
      case 'yyyy':
        return String(p.y);
      case 'yy':
        return pad(p.y % 100);
      case 'MMMM':
        return MONTHS[p.mo - 1] ?? '';
      case 'MMM':
        return (MONTHS[p.mo - 1] ?? '').slice(0, 3);
      case 'MM':
        return pad(p.mo);
      case 'M':
        return String(p.mo);
      case 'dd':
        return pad(p.d);
      case 'd':
        return String(p.d);
      case 'HH':
        return pad(p.h);
      case 'H':
        return String(p.h);
      case 'hh':
        return pad(p.h % 12 || 12);
      case 'h':
        return String(p.h % 12 || 12);
      case 'mm':
        return pad(p.mi);
      case 'ss':
        return pad(p.s);
      case 'a':
        return p.h < 12 ? 'AM' : 'PM';
      default:
        return t.slice(1, -1);
    }
  });
}

/** Parses text produced by `formatPattern` (lenient on padding). Returns null on mismatch. */
export function parsePattern(text: string, pattern: string): Partial<DateParts> | null {
  const groups: string[] = [];
  let re = '';
  let last = 0;
  for (const m of pattern.matchAll(TOKEN)) {
    re += escape(pattern.slice(last, m.index));
    last = m.index + m[0].length;
    const t = m[0];
    if (t.startsWith("'")) {
      re += escape(t.slice(1, -1));
      continue;
    }
    groups.push(t);
    re +=
      t === 'MMMM' || t === 'MMM' ? '([A-Za-z]+)\\.?' : t === 'a' ? '([AaPp][Mm])' : '(\\d{1,4})';
  }
  re += escape(pattern.slice(last));
  const m = new RegExp(`^\\s*${re}\\s*$`).exec(text);
  if (!m) return null;
  const out: Partial<DateParts> = {};
  let pm: boolean | null = null;
  groups.forEach((t, i) => {
    const v = m[i + 1] ?? '';
    const n = Number(v);
    if (t === 'yyyy') out.y = n;
    else if (t === 'yy') out.y = 2000 + n;
    else if (t === 'MMMM' || t === 'MMM')
      out.mo = MONTHS.findIndex((x) => x.toLowerCase().startsWith(v.toLowerCase().slice(0, 3))) + 1;
    else if (t === 'MM' || t === 'M') out.mo = n;
    else if (t === 'dd' || t === 'd') out.d = n;
    else if (t.startsWith('H') || t.startsWith('h')) out.h = n;
    else if (t === 'mm') out.mi = n;
    else if (t === 'ss') out.s = n;
    else if (t === 'a') pm = v.toLowerCase() === 'pm';
  });
  if (pm !== null && out.h !== undefined) out.h = (out.h % 12) + (pm ? 12 : 0);
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');

/** `2026-12-08` or `2026-12-08T14:30` → parts. */
export function parseIso(value: string): DateParts {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value.trim());
  if (!m) throw new Error(`Expected an ISO date (yyyy-MM-dd[THH:mm]), got "${value}"`);
  return {
    y: Number(m[1]),
    mo: Number(m[2]),
    d: Number(m[3]),
    h: Number(m[4] ?? 0),
    mi: Number(m[5] ?? 0),
    s: Number(m[6] ?? 0),
  };
}

export function isoDate(p: Partial<DateParts>): string {
  return `${p.y ?? 0}-${pad(p.mo ?? 0)}-${pad(p.d ?? 0)}`;
}
export function isoTime(p: Partial<DateParts>): string {
  return `${pad(p.h ?? 0)}:${pad(p.mi ?? 0)}`;
}

/** Plain number → text in the user's locale (no grouping, locale decimal separator). */
export function formatNumber(value: string, locale: LocaleInfo): string {
  const n = Number(value.trim());
  if (!Number.isFinite(n)) throw new Error(`Expected a number, got "${value}"`);
  return String(n).replace('.', locale.decimal);
}

/** Locale text (`$1,234.50`, `12.5%`, `1.234,5`) → canonical number string (`1234.5`). */
export function normalizeNumber(text: string, locale: LocaleInfo): string {
  const t = text.trim();
  if (!t) return '';
  const neg = /^\(.*\)$|-/.test(t);
  const kept = t
    .split(locale.grouping)
    .join('')
    .replace(new RegExp(`[^0-9${escapeClass(locale.decimal)}]`, 'g'), '')
    .replace(locale.decimal, '.');
  if (!kept) return '';
  const n = Number(kept);
  return Number.isFinite(n) ? String(neg ? -n : n) : t;
}
const escapeClass = (s: string) => s.replace(/[\]\\^-]/g, '\\$&');
