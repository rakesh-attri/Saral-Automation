import { toText } from '@saral/engine';

/** jsforce save result (create / delete). */
export interface SaveResult {
  id?: string;
  success: boolean;
  errors?: ({ message?: string; statusCode?: string } | string)[];
}

export function errorText(r: SaveResult): string {
  return (r.errors ?? [])
    .map((e) => (typeof e === 'string' ? e : `${e.statusCode ?? ''} ${e.message ?? ''}`.trim()))
    .join('; ');
}

/** Drops jsforce's `attributes` from records (recursively, for parent/child relationships). */
export function plainRecords(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plainRecords);
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (Array.isArray(rec['records']) && 'totalSize' in rec) return plainRecords(rec['records']);
    return Object.fromEntries(
      Object.entries(rec)
        .filter(([k]) => k !== 'attributes')
        .map(([k, v]) => [k, plainRecords(v)]),
    );
  }
  return value;
}

/** One id, a list, or `;`/`,`/whitespace separated ids. */
export function idList(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value.map((v) =>
        v && typeof v === 'object' && 'Id' in v ? toText((v as { Id: unknown }).Id) : toText(v),
      )
    : toText(value).split(/[;,\s]+/);
  return raw.map((s) => s.trim()).filter(Boolean);
}
