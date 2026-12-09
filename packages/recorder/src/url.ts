import type { PageContext } from '@saral/model';

// Pure URL helpers: no Playwright, safe for the Studio renderer (`@saral/recorder/navigation`).

const OBJ = '([A-Za-z][\\w]*)';
const ID = '([a-zA-Z0-9]{15,18})';

/** URL → page context (spec §6.2). Unknown pages fall back to `sfApp`. */
export function parseUrl(url: string, modal?: { title: string } | null): PageContext {
  const u = new URL(url);
  const path = u.pathname;
  const base = { recordType: null } as const;
  const match = (re: RegExp): string[] | null => {
    const r = re.exec(path);
    return r ? r.slice(1).map((x) => x ?? '') : null;
  };
  let g: string[] | null;
  if ((g = match(new RegExp(`^/lightning/o/${OBJ}/new`))))
    return { ...base, kind: 'sfRecord', object: g[0] ?? '', mode: 'new' };
  if ((g = match(new RegExp(`^/lightning/r/${OBJ}/${ID}/(view|edit|clone)`)))) {
    const mode = g[2] as 'view' | 'edit' | 'clone';
    // An edit modal over a record view is the edit form.
    const m = modal && mode === 'view' ? 'edit' : mode;
    return { ...base, kind: 'sfRecord', object: g[0] ?? '', mode: m };
  }
  if ((g = match(new RegExp(`^/lightning/o/${OBJ}/(list|home)`)))) {
    // "New Lead" modal over a list view → record form in mode new.
    if (modal && /^new\b/i.test(modal.title))
      return { ...base, kind: 'sfRecord', object: g[0] ?? '', mode: 'new' };
    return { ...base, kind: g[1] === 'list' ? 'sfList' : 'sfHome', object: g[0] ?? '' };
  }
  if (/^\/lightning\/page\/home/.test(path)) return { ...base, kind: 'sfHome' };
  if ((g = match(/^\/apex\/(\w+)/))) return { ...base, kind: 'vf', page: g[0] ?? '' };
  if (/\/s\//.test(path)) return { ...base, kind: 'community' };
  return { ...base, kind: 'sfApp' };
}
