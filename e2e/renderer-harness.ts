import { createReadStream, existsSync } from 'node:fs';
import { cp, mkdtemp } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { BrowserContext } from '@playwright/test';
import type { MetadataService } from '@saral/metadata';
import type { FieldMeta, ObjectMeta, ObjectSummary, PicklistMeta } from '@saral/model';
import { bridgeChannels, type IpcHandlers } from '../apps/studio/shared/ipc';
import { createHandlers } from '../apps/studio/main/handlers';

/**
 * The built Studio renderer in plain Chromium, without Electron (M12a-2 layout checks, M12a-3
 * visual baselines): a static server for `apps/studio/out/renderer`, and a preload bridge whose
 * calls go to the real main-process handlers in this Node process, on a copy of the sample
 * project, with a fixed Metadata Cache instead of an org. Events can be sent with `emit`.
 */
export const RENDERER = resolve('apps/studio/out/renderer');
export const rendererBuilt = () => existsSync(join(RENDERER, 'index.html'));

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/** Serves the built renderer on 127.0.0.1 (random port). */
export async function serveRenderer(): Promise<{ base: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = resolve(RENDERER, `.${path === '/' ? '/index.html' : path}`);
    if (!file.startsWith(RENDERER) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  return {
    base: `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

export const field = (
  apiName: string,
  label: string,
  dataType: string,
  required = false,
): FieldMeta => ({
  apiName,
  label,
  dataType,
  length: null,
  precision: null,
  scale: null,
  required,
  createable: true,
  updateable: true,
  calculated: false,
  custom: false,
  nameField: false,
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
});

export const LEAD_FIELDS: FieldMeta[] = [
  field('LastName', 'Last Name', 'string', true),
  field('FirstName', 'First Name', 'string'),
  field('Company', 'Company', 'string', true),
  field('Status', 'Lead Status', 'picklist', true),
  field('Rating', 'Rating', 'picklist'),
  field('AnnualRevenue', 'Annual Revenue', 'currency'),
  field('Email', 'Email', 'email'),
  field('Phone', 'Phone', 'phone'),
  field('Description', 'Description', 'textarea'),
  field(
    'Partner_Program_Enrollment_Date_With_A_Long_Name__c',
    'Partner programme enrolment date (with a long label)',
    'date',
  ),
];

const summary = (apiName: string, label: string, custom = false): ObjectSummary => ({
  apiName,
  label,
  labelPlural: `${label}s`,
  keyPrefix: null,
  custom,
  layoutable: true,
  queryable: true,
});
const OBJECTS: ObjectSummary[] = [
  summary('Account', 'Account'),
  summary('Contact', 'Contact'),
  summary('Lead', 'Lead'),
  summary('Opportunity', 'Opportunity'),
  summary(
    'Partner_Programme_Enrolment_Application__c',
    'Partner Programme Enrolment Application',
    true,
  ),
];
const objectMeta = (apiName: string): ObjectMeta => ({
  apiName,
  label: OBJECTS.find((o) => o.apiName === apiName)?.label ?? apiName,
  labelPlural: `${apiName}s`,
  keyPrefix: null,
  custom: apiName.endsWith('__c'),
  createable: true,
  updateable: true,
  nameFields: ['LastName'],
  defaultRecordTypeId: null,
  fields: apiName === 'Lead' ? LEAD_FIELDS : LEAD_FIELDS.slice(0, 4),
  recordTypes: [],
  eTag: null,
});
const PICKLISTS: PicklistMeta[] = [
  {
    field: 'Status',
    recordTypeId: '012000000000000AAA',
    defaultValue: 'Open - Not Contacted',
    controllerValues: {},
    values: ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted'].map((v) => ({
      value: v,
      label: v,
      validFor: [],
    })),
  },
];

/** Metadata Cache stand-in: fixed objects and Lead fields; anything else answers empty. */
function fakeMetadata(): MetadataService {
  const known: Record<string, unknown> = {
    listObjects: async () => OBJECTS,
    getObject: async (o: string) => objectMeta(o),
    field: async (o: string, f: string) =>
      objectMeta(o).fields.find((x) => x.apiName === f) ?? null,
    picklists: async () => PICKLISTS,
    picklist: async (_o: string, f: string) => PICKLISTS.find((p) => p.field === f) ?? null,
    searchFields: async () => [],
    actions: async () => [],
    components: async () => [],
    apps: async () => [],
    warmUp: async () => undefined,
    cache: {
      cachedObjectNames: () => ['Lead', 'Account'],
      getMeta: (k: string) => (k === 'lastSync' ? '2026-12-18T09:00:00.000Z' : null),
    },
  };
  return new Proxy(known, {
    get: (t, k) => (String(k) === 'then' ? undefined : (t[String(k)] ?? (async () => []))),
  }) as unknown as MetadataService;
}

/** Real handlers on a temp copy of the sample project (`root`). */
export async function studioHandlers(): Promise<{ root: string; handlers: IpcHandlers }> {
  const root = await mkdtemp(join(tmpdir(), 'saral-visual-'));
  await cp(resolve('fixtures/sample-project'), root, { recursive: true });
  const handlers = createHandlers({
    getAppInfo: () => ({
      name: 'SaralAutomation Studio',
      version: '0.0.0',
      platform: 'test',
      versions: { electron: '0', chrome: '0', node: '0' },
    }),
    recent: { list: async () => [root], add: async () => undefined },
    metadata: {
      secrets: {
        get: async () => null,
        set: async () => undefined,
        delete: async () => undefined,
      } as never,
      open: async () => ({
        service: fakeMetadata(),
        org: {
          orgName: 'Saral Dev',
          orgId: '00D000000000001',
          username: 'admin@saral.dev',
          apiVersion: '62.0',
          instanceUrl: 'https://saral-dev.my.salesforce.com',
        },
      }),
    },
  });
  return { root, handlers };
}

/**
 * Installs `window.saral` in every page of `ctx`: bridge methods call `handlers` (or `overrides`
 * first, by method name); `on*` subscriptions are kept so the test can send events with
 * `window.__emit(method, payload)`.
 */
export async function installBridge(
  ctx: BrowserContext,
  handlers: Partial<IpcHandlers>,
  overrides: Record<string, (...args: unknown[]) => unknown> = {},
): Promise<void> {
  await ctx.exposeBinding('__saralInvoke', async (_src, method: string, args: unknown[]) => {
    const own = overrides[method];
    if (own) return own(...args);
    const channel = (bridgeChannels as Record<string, string>)[method];
    const h = channel ? (handlers as Record<string, (...a: unknown[]) => unknown>)[channel] : null;
    if (!h) return null;
    return h(...args);
  });
  await ctx.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const subs: Record<string, ((p: unknown) => void)[]> = {};
    w['__emit'] = (method: string, payload: unknown) => {
      for (const cb of subs[method] ?? []) cb(payload);
    };
    const invoke = w['__saralInvoke'] as (m: string, a: unknown[]) => Promise<unknown>;
    w['saral'] = new Proxy(
      {},
      {
        get: (_t, k) => {
          const m = String(k);
          if (/^on[A-Z]/.test(m))
            return (cb: (p: unknown) => void) => {
              (subs[m] ??= []).push(cb);
              return () => {
                subs[m] = (subs[m] ?? []).filter((x) => x !== cb);
              };
            };
          return (...args: unknown[]) => invoke(m, args);
        },
      },
    );
  });
}

/**
 * Layout problems on the page as it is now (empty list = fine), for `page.evaluate`:
 * sideways scrolling, a scroll area inside another, controls outside their clipping box or on
 * top of each other, text cut with an ellipsis and no tooltip, and `required` controls
 * (`[data-layout-required]` selectors) off screen.
 */
export function layoutProblems(required: [selector: string, label: string][] = []): string[] {
  const out: string[] = [];
  const name = (el: Element) => {
    const label = el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 30);
    const cls =
      el.className && typeof el.className === 'string'
        ? `.${el.className.trim().split(/\s+/).join('.')}`
        : '';
    return `${el.tagName.toLowerCase()}${cls}${label ? ` "${label}"` : ''}`;
  };
  const visible = (el: Element) => {
    // Inside a closed <details> or otherwise not rendered.
    if (!el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }))
      return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1)
    out.push(`the window scrolls sideways (${root.scrollWidth} > ${innerWidth})`);
  const all = [...document.querySelectorAll('body *')].filter(visible);
  // Text boxes and code editors scroll by nature: not a scroll area inside another.
  const scrollsY = (el: Element) =>
    !el.matches('textarea, input, select, .cm-scroller') &&
    /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
    el.scrollHeight > el.clientHeight + 1;
  const vertical = all.filter(scrollsY);
  for (const el of vertical)
    for (let p = el.parentElement; p; p = p.parentElement)
      if (vertical.includes(p)) {
        out.push(`scroll area ${name(el)} inside ${name(p)}`);
        break;
      }
  for (const el of all) {
    const s = getComputedStyle(el);
    if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1)
      out.push(`${name(el)} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
    if (
      s.textOverflow === 'ellipsis' &&
      el.scrollWidth > el.clientWidth + 1 &&
      !el.closest('[title]')
    )
      out.push(`${name(el)} is cut off with no tooltip`);
  }
  // Controls: inside the box that clips them (unless that box scrolls), not on top of another.
  const controls = all.filter((el) =>
    el.matches('button, input:not([type="hidden"]), select, textarea, [role="tab"], a[href]'),
  );
  const clipOf = (el: Element): Element | null => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') return p;
    }
    return null;
  };
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    const c0 = clipOf(el);
    if (
      c0 &&
      scrollsY(c0) &&
      (r.bottom < c0.getBoundingClientRect().top || r.top > c0.getBoundingClientRect().bottom)
    )
      continue;
    if (r.right > innerWidth + 1 || r.left < -1)
      out.push(`${name(el)} is off screen (${Math.round(r.left)}–${Math.round(r.right)})`);
    const c = clipOf(el);
    if (!c || scrollsY(c) || c.scrollWidth > c.clientWidth + 1) continue;
    const b = c.getBoundingClientRect();
    if (r.right > b.right + 1 || r.left < b.left - 1)
      out.push(`${name(el)} is clipped by ${name(c)}`);
  }
  // What is visible of a control: its box cut by every ancestor that clips (scrolled out = none).
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    let { left, top, right, bottom } = r;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const b = p.getBoundingClientRect();
      left = Math.max(left, b.left);
      top = Math.max(top, b.top);
      right = Math.min(right, b.right);
      bottom = Math.min(bottom, b.bottom);
    }
    return { left, top, right, bottom };
  };
  const rects = controls
    .map((el) => ({ el, r: shown(el) }))
    .filter((x) => x.r.right - x.r.left > 0 && x.r.bottom - x.r.top > 0);
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      if (!a || !b || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2) out.push(`${name(a.el)} overlaps ${name(b.el)}`);
    }
  for (const [sel, label] of required) {
    const el = document.querySelector(sel);
    if (!el) {
      out.push(`${label} missing`);
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.width === 0)
      out.push(
        `${label} is off screen (${Math.round(r.left)}–${Math.round(r.right)} of ${innerWidth})`,
      );
  }
  return [...new Set(out)];
}
