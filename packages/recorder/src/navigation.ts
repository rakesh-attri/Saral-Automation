import { samePage, type NavigateTarget, type PageContext } from '@saral/model';
import { parseUrl } from './url';

/** Where the Builder browser is, as far as navigation recording is concerned. */
export interface NavState {
  page: PageContext;
  /** Record id from a `/lightning/r/…` URL. */
  recordId: string | null;
  /** Developer name of the current Lightning app, when known. */
  app: string | null;
  /** API name of the custom Lightning tab (`/lightning/n/…`) the page is, if any (B09). */
  tab?: string | null;
}

/**
 * Proposed step for a page change, shown in the side panel (accept / ignore):
 * - `navigate`: the user went there directly (address bar, nav bar, App Launcher) → replay navigates.
 * - `pageContext`: a recorded click / Add & Run led there → replay only checks the page.
 * Never carries a raw Salesforce URL: object, mode, list view, record-id variable or app name.
 */
export interface NavProposal {
  id: string;
  kind: 'navigate' | 'pageContext';
  /** Navigate target (also on Page Context proposals); absent when the page cannot be navigated to. */
  to?: NavigateTarget;
  page: PageContext;
  /** The record id did not match any variable, so the literal id is used. */
  hardCodedId?: boolean;
  label: string;
}

export interface ProposeOptions {
  prev: NavState | null;
  /** A recorded click or Add & Run happened just before the change. */
  causedByAction: boolean;
  /** Current Builder variables (record id → `{Var}` matching). */
  vars: Record<string, unknown>;
  /** Record types of the page's object (`recordTypeId` query parameter → name). */
  recordTypes?: { id: string; name: string }[];
  /** Current Lightning app read from the nav bar. */
  app?: { name: string; label: string } | null;
  /**
   * An app was opened (`/lightning/app/…`) since the last change: the page is the app's landing
   * page, so it is not proposed (Go To app replays to it). Only a switch to another app the user
   * made is proposed, as Go To app.
   */
  appOpened?: boolean;
  newId?: () => string;
}

const RECORD = /^\/lightning\/r\/(?:\w+\/)?([a-zA-Z0-9]{15,18})\/(?:view|edit|clone)/;
/** A custom Lightning tab (Lightning component, Visualforce or web tab) by its API name. */
const TAB = /^\/lightning\/n\/([A-Za-z][\w]*)\/?$/;

/**
 * A navigate URL that only names a custom tab (`/lightning/n/Saral_M10_LWC`): the one URL a
 * navigation proposal may carry, as it holds no org, record id or query (B09).
 */
export const isTabUrl = (url: string): boolean => TAB.test(url);
let seq = 0;

/** `{Var}` whose value is this record id (15/18-char tolerant), or null. */
export function recordIdVariable(id: string, vars: Record<string, unknown>): string | null {
  const same = (v: unknown) =>
    typeof v === 'string' && v.length >= 15 && v.slice(0, 15) === id.slice(0, 15);
  const names = Object.keys(vars).filter((k) => same(vars[k]));
  // User-named variables first, then LastRecordId; RecordId (set by the last Page Context) last.
  const rank = (n: string) => (n === 'RecordId' ? 2 : n === 'LastRecordId' ? 1 : 0);
  names.sort((a, b) => rank(a) - rank(b));
  return names[0] ?? null;
}

/** Human label for the panel card, e.g. "Navigate · Lead · New". */
export function describeProposal(p: Pick<NavProposal, 'kind' | 'to' | 'page'>): string {
  const head = p.kind === 'navigate' ? 'Navigate' : 'Page context';
  const t = p.kind === 'navigate' ? p.to : undefined;
  if (t?.kind === 'app') return `${head} · app ${t.app}`;
  const tab = t?.kind === 'url' ? TAB.exec(t.url)?.[1] : undefined;
  if (tab) return `${head} · tab ${tab}`;
  if (t?.kind === 'record') return `${head} · ${t.object} · ${cap(t.mode)} · ${t.recordId}`;
  if (t?.kind === 'list') return `${head} · ${t.object} · List${t.filter ? ` (${t.filter})` : ''}`;
  if (t?.kind === 'new')
    return `${head} · ${t.object} · New${t.recordType ? ` (${t.recordType})` : ''}`;
  const pg = p.page;
  const where =
    pg.kind === 'sfRecord'
      ? `${pg.object ?? ''} · ${cap(pg.mode ?? 'view')}`
      : pg.kind === 'sfList'
        ? `${pg.object ?? ''} · List`
        : pg.kind === 'sfHome'
          ? pg.object
            ? `${pg.object} · Home`
            : 'Home'
          : pg.kind === 'vf'
            ? `VF ${pg.page ?? ''}`
            : pg.kind;
  return `${head} · ${where}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Semantic navigate target for a URL (never a raw URL). */
function targetFor(
  page: PageContext,
  u: URL,
  recordId: string | null,
  opts: ProposeOptions,
): { to: NavigateTarget; hardCodedId?: boolean } | null {
  // A custom tab: its path names the tab, not a record or an org (B09).
  const tab = TAB.exec(u.pathname)?.[1];
  if (tab) return { to: { kind: 'url', url: `/lightning/n/${tab}` } };
  const object = page.object;
  if (!object) return null;
  if (page.kind === 'sfRecord' && page.mode === 'new') {
    const rtId = u.searchParams.get('recordTypeId');
    const rt = rtId
      ? opts.recordTypes?.find((r) => r.id.slice(0, 15) === rtId.slice(0, 15))
      : undefined;
    return { to: { kind: 'new', object, recordType: rt?.name ?? null } };
  }
  if (page.kind === 'sfRecord' && (page.mode === 'view' || page.mode === 'edit') && recordId) {
    const v = recordIdVariable(recordId, opts.vars);
    return {
      to: { kind: 'record', object, recordId: v ? `{${v}}` : recordId, mode: page.mode },
      ...(v ? {} : { hardCodedId: true }),
    };
  }
  if (page.kind === 'sfList') {
    const filter = u.searchParams.get('filterName');
    return { to: { kind: 'list', object, ...(filter ? { filter } : {}) } };
  }
  if (page.kind === 'sfHome') return { to: { kind: 'objectHome', object } };
  return null;
}

/**
 * URL change → proposal (or null when the page did not really change: query-string churn, a
 * sub-tab refocusing, a redirect to the same page). Returns the new navigation state either way.
 */
export function proposeNavigation(
  url: string,
  opts: ProposeOptions,
): { state: NavState; proposal: NavProposal | null } {
  const u = new URL(url);
  const page = parseUrl(url);
  const recordId = RECORD.exec(u.pathname)?.[1] ?? null;
  const tab = TAB.exec(u.pathname)?.[1] ?? null;
  const app = opts.app?.name ?? opts.prev?.app ?? null;
  const state: NavState = { page, recordId, app, tab };
  const id = opts.newId ?? (() => `nav_${(++seq).toString(36)}_${Date.now().toString(36)}`);
  const prev = opts.prev;

  const switched = !!opts.app && opts.app.name !== (prev?.app ?? null);
  // App switch (App Launcher): replay opens the app, which lands on its default page.
  if (!opts.causedByAction && switched && opts.app && (prev?.app || opts.appOpened)) {
    const to: NavigateTarget = { kind: 'app', app: opts.app.name };
    return {
      state,
      proposal: {
        id: id(),
        kind: 'navigate',
        to,
        page,
        label: describeProposal({ kind: 'navigate', to, page }),
      },
    };
  }
  // The landing page of an app just opened (by the user or a Go To app step): no page step until
  // the user acts on that page or goes on from it.
  if (opts.appOpened) return { state, proposal: null };
  if (
    prev &&
    samePage(prev.page, page) &&
    (prev.recordId ?? null) === recordId &&
    (prev.tab ?? null) === tab
  )
    return { state, proposal: null };
  if (page.kind === 'sfApp' && !tab) return { state, proposal: null };

  const t = targetFor(page, u, recordId, opts);
  const kind = opts.causedByAction || !t ? ('pageContext' as const) : ('navigate' as const);
  // `to` is kept for Page Context proposals too, so the panel can flip them to Navigate.
  const p = { kind, page, ...(t ? { to: t.to } : {}) };
  return {
    state,
    proposal: {
      id: id(),
      ...p,
      ...(t?.hardCodedId ? { hardCodedId: true } : {}),
      label: describeProposal(p),
    },
  };
}
