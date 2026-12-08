/** Canonical, locale-free date strings (same as the locator adapters): `yyyy-MM-dd`, `yyyy-MM-ddTHH:mm[:ss]`. */
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export interface DateValue {
  date: Date;
  hasTime: boolean;
}

export function toCanonical(d: Date, hasTime: boolean): string {
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return hasTime
    ? `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    : day;
}

export function parseCanonical(value: unknown): DateValue {
  if (value instanceof Date) return { date: value, hasTime: true };
  const s = String(value).trim();
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      s,
    );
  if (!m) throw new Error(`Not a date: "${s}" (expected yyyy-MM-dd or yyyy-MM-ddTHH:mm)`);
  if (m[7]) return { date: new Date(s), hasTime: true };
  const n = (i: number) => Number(m[i] ?? 0);
  return { date: new Date(n(1), n(2) - 1, n(3), n(4), n(5), n(6)), hasTime: m[4] !== undefined };
}

const TOKENS = /yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|m|ss|s|a|'[^']*'/g;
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

const month = (d: Date): string => MONTHS[d.getMonth()] ?? '';

/** Formats with a small Java/Unicode-style pattern subset. */
export function formatDate(d: Date, pattern: string): string {
  return pattern.replace(TOKENS, (t) => {
    const h12 = d.getHours() % 12 || 12;
    switch (t) {
      case 'yyyy':
        return String(d.getFullYear());
      case 'yy':
        return pad(d.getFullYear() % 100);
      case 'MMMM':
        return month(d);
      case 'MMM':
        return month(d).slice(0, 3);
      case 'MM':
        return pad(d.getMonth() + 1);
      case 'M':
        return String(d.getMonth() + 1);
      case 'dd':
        return pad(d.getDate());
      case 'd':
        return String(d.getDate());
      case 'HH':
        return pad(d.getHours());
      case 'H':
        return String(d.getHours());
      case 'hh':
        return pad(h12);
      case 'h':
        return String(h12);
      case 'mm':
        return pad(d.getMinutes());
      case 'm':
        return String(d.getMinutes());
      case 'ss':
        return pad(d.getSeconds());
      case 's':
        return String(d.getSeconds());
      case 'a':
        return d.getHours() < 12 ? 'AM' : 'PM';
      default:
        return t.slice(1, -1);
    }
  });
}

/** Parses `text` with the same pattern subset; returns a canonical string. */
export function parseDate(text: string, pattern: string): string {
  const fields: string[] = [];
  const re = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === "'" ? c : `\\${c}`))
    .replace(TOKENS, (t) => {
      if (t.startsWith("'")) return t.slice(1, -1);
      fields.push(t);
      if (t === 'MMMM' || t === 'MMM') return '([A-Za-z]+)';
      if (t === 'a') return '(AM|PM|am|pm)';
      return t.length === 1 ? '(\\d{1,2})' : t === 'yyyy' ? '(\\d{4})' : '(\\d{2})';
    });
  const m = new RegExp(`^${re}$`).exec(text.trim());
  if (!m) throw new Error(`"${text}" does not match date pattern "${pattern}"`);
  let y = 1970,
    mo = 0,
    d = 1,
    h = 0,
    mi = 0,
    s = 0,
    pm: boolean | null = null;
  let hasTime = false;
  fields.forEach((f, i) => {
    const v = m[i + 1] ?? '';
    const n = Number(v);
    if (f === 'yyyy') y = n;
    else if (f === 'yy') y = 2000 + n;
    else if (f === 'MMMM' || f === 'MMM')
      mo = MONTHS.findIndex((x) => x.toLowerCase().startsWith(v.toLowerCase().slice(0, 3)));
    else if (f.startsWith('M')) mo = n - 1;
    else if (f.startsWith('d')) d = n;
    else if (f.startsWith('H') || f.startsWith('h')) {
      h = n;
      hasTime = true;
    } else if (f.startsWith('m')) {
      mi = n;
      hasTime = true;
    } else if (f.startsWith('s')) s = n;
    else if (f === 'a') pm = v.toUpperCase() === 'PM';
  });
  if (pm !== null) h = (h % 12) + (pm ? 12 : 0);
  return toCanonical(new Date(y, mo, d, h, mi, s), hasTime);
}

export type DateUnit = 'days' | 'weeks' | 'months' | 'years' | 'hours' | 'minutes' | 'seconds';

export function addToDate(value: unknown, amount: number, unit: string = 'days'): string {
  const { date, hasTime } = parseCanonical(value);
  const d = new Date(date);
  const u = unit.toLowerCase().replace(/s$/, '');
  switch (u) {
    case 'day':
      d.setDate(d.getDate() + amount);
      break;
    case 'week':
      d.setDate(d.getDate() + amount * 7);
      break;
    case 'month': {
      const day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + amount);
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
      break;
    }
    case 'year':
      d.setFullYear(d.getFullYear() + amount);
      break;
    case 'hour':
      d.setHours(d.getHours() + amount);
      break;
    case 'minute':
      d.setMinutes(d.getMinutes() + amount);
      break;
    case 'second':
      d.setSeconds(d.getSeconds() + amount);
      break;
    default:
      throw new Error(`Unknown date unit "${unit}"`);
  }
  return toCanonical(d, hasTime || ['hour', 'minute', 'second'].includes(u));
}
