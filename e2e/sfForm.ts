import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchLoggedIn, type LoggedInBrowser } from '@saral/engine';
import {
  fieldHandle,
  normalizeNumber,
  resolve,
  DEFAULT_LOCALE,
  type AdapterKind,
  type StrategyName,
} from '@saral/locators';
import {
  MemorySecretStore,
  connect,
  openMetadataService,
  type Connected,
  type MetadataService,
} from '@saral/metadata';
import type { Connection, FieldMeta, PageContext } from '@saral/model';

/** Shared plumbing for locator e2e tests: metadata, a logged-in browser, an API connection. */
export interface Harness {
  service: MetadataService;
  api: Connected['conn'];
  browser: LoggedInBrowser;
  close(): Promise<void>;
}

export async function openHarness(conn: Connection): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'saral-m4-'));
  const secrets = new MemorySecretStore();
  const { service } = await openMetadataService(conn, secrets, { projectRoot: root });
  const { session, conn: api } = await connect(conn, secrets, { projectRoot: root });
  const browser = await launchLoggedIn(session, {
    userDataDir: join(root, 'profile'),
    headless: process.env['SARAL_E2E_HEADED'] !== '1',
  });
  browser.page.setDefaultTimeout(30_000);
  return {
    service,
    api,
    browser,
    async close() {
      await browser.context.close();
      service.cache.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export interface FieldRow {
  object: string;
  field: string;
  type: string;
  adapter: AdapterKind;
  strategy: StrategyName;
  value: string;
  read: string;
}

/** Fields we don't drive from the form, with the reason (logged). */
/** Record names to pick in lookups, keyed by target object (`Account`, `User`). */
export interface SampleContext {
  tag: string;
  lookups?: Record<string, string>;
  /** Field API names not to skip even if listed in SKIP. */
  include?: string[];
}

export const SKIP: Record<string, string> = {
  OwnerId: 'defaults to the running user (Aura owner lookup)',
};

/** Field API names on the layout for `mode`, in layout order. */
export async function layoutFields(
  service: MetadataService,
  object: string,
  mode: 'Create' | 'Edit',
): Promise<FieldMeta[]> {
  const meta = await service.getObject(object);
  const layout = await service.layout(object, mode);
  const names = layout.sections.flatMap((s) => s.rows.flat().flatMap((i) => i.fields));
  const fields = names
    .map((n) => meta.fields.find((f) => f.apiName === n))
    .filter((f): f is FieldMeta => !!f && (mode === 'Create' ? f.createable : f.updateable));
  // Controllers first so dependent picklists (StateCode) see their controller's value.
  return fields.sort((a, b) => Number(!!a.controllerName) - Number(!!b.controllerName));
}

/** A valid sample value per type (canonical form understood by the adapters). */
export async function sampleValue(
  service: MetadataService,
  object: string,
  f: FieldMeta,
  ctx: SampleContext,
): Promise<string | null> {
  const cap = (s: string) => (f.length ? s.slice(0, f.length) : s);
  switch (f.dataType) {
    case 'String':
      return cap(`${ctx.tag} ${f.apiName}`);
    case 'TextArea':
      return cap(`${ctx.tag} ${f.label}`);
    case 'Email':
      return 'm4.locators@example.com';
    case 'Phone':
      return '555-0142';
    case 'Url':
      return 'https://example.com/m4';
    case 'Currency':
    case 'Double':
    case 'Percent':
      return f.scale === 0 ? '42' : '12.5';
    case 'Int':
    case 'Long':
      return '42';
    case 'Date':
      return '2026-12-08';
    case 'DateTime':
      return '2026-12-08T14:30';
    case 'Boolean':
      return 'true';
    case 'Reference':
      return f.referenceTo.map((o) => ctx.lookups?.[o]).find(Boolean) ?? null;
    case 'Picklist':
    case 'MultiPicklist': {
      if (f.apiName === 'CountryCode' || f.apiName.endsWith('CountryCode')) return 'United States';
      if (f.apiName === 'StateCode' || f.apiName.endsWith('StateCode')) return 'California';
      const pl = await service.picklist(object, f.apiName);
      const labels = pl?.values.map((v) => v.label) ?? [];
      if (f.dataType === 'MultiPicklist') return labels.slice(0, 2).join(';') || null;
      return labels[1] ?? labels[0] ?? null;
    }
    default:
      return null;
  }
}

const same = (adapter: AdapterKind, a: string, b: string) =>
  adapter === 'number'
    ? Number(normalizeNumber(a, DEFAULT_LOCALE)) === Number(normalizeNumber(b, DEFAULT_LOCALE))
    : a === b;

/**
 * Sets every field through the locator engine and reads it back. For each adapter type the first
 * field of that type also goes through clear → read-empty → set again; picklists also by index.
 */
export async function fillAndVerify(
  h: Harness,
  object: string,
  pageContext: PageContext,
  fields: FieldMeta[],
  ctx: SampleContext,
): Promise<{ rows: FieldRow[]; values: Map<string, string> }> {
  const page = h.browser.page;
  const rows: FieldRow[] = [];
  const values = new Map<string, string>();
  const clearedKinds = new Set<AdapterKind>();
  for (const f of fields) {
    if (SKIP[f.apiName] && !ctx.include?.includes(f.apiName)) {
      console.log(`skip ${object}.${f.apiName}: ${SKIP[f.apiName]}`);
      continue;
    }
    const value = await sampleValue(h.service, object, f, ctx);
    if (value === null) {
      console.log(`skip ${object}.${f.apiName}: no sample for ${f.dataType}`);
      continue;
    }
    if (process.env['SARAL_E2E_TRACE']) console.log(`... ${object}.${f.apiName} = ${value}`);
    const handle = await fieldHandle(
      { kind: 'sfField', object, field: f.apiName, section: null },
      pageContext,
      page,
      { metadata: h.service, timeoutMs: 20_000 },
    );
    if (
      handle.adapter.kind === 'picklist' &&
      !f.controllerName &&
      !/CountryCode$/.test(f.apiName)
    ) {
      const picked = await handle.selectByPosition(0).catch((e: unknown) => {
        throw new Error(`${object}.${f.apiName}: ${String(e)}`);
      });
      expect(await handle.read(), `${f.apiName} by index`).toBe(picked);
    }
    if (!clearedKinds.has(handle.adapter.kind)) {
      clearedKinds.add(handle.adapter.kind);
      await handle.set(value);
      await handle.clear();
      expect(await handle.read(), `${f.apiName} after clear`).toBe(
        handle.adapter.kind === 'checkbox' ? 'false' : '',
      );
    }
    await handle.set(value);
    const read = await handle.read();
    expect(same(handle.adapter.kind, read, value), `${object}.${f.apiName}: read "${read}"`).toBe(
      true,
    );
    values.set(f.apiName, value);
    rows.push({
      object,
      field: f.apiName,
      type: f.dataType,
      adapter: handle.adapter.kind,
      strategy: handle.resolved.strategy,
      value,
      read,
    });
  }
  return { rows, values };
}

/** Clicks Save (resolved by API name) and returns the new record id from the URL. */
export async function save(h: Harness, pageContext: PageContext): Promise<string> {
  const page = h.browser.page;
  const btn = await resolve({ kind: 'sfButton', name: 'SaveEdit' }, pageContext, page, {
    timeoutMs: 10_000,
  });
  await btn.locator.click();
  const re = /\/lightning\/r\/(?:\w+\/)?([a-zA-Z0-9]{15,18})\/view/;
  await page.waitForURL(re, { timeout: 30_000 });
  const id = re.exec(page.url())?.[1];
  if (!id) throw new Error(`No record id in ${page.url()}`);
  return id;
}

/** Compares the saved record with what was set (picklists by label → value, numbers numerically). */
export async function verifyRecord(
  h: Harness,
  object: string,
  id: string,
  rows: FieldRow[],
): Promise<void> {
  const rec = (await h.api.sobject(object).retrieve(id)) as unknown as Record<string, unknown>;
  for (const r of rows) {
    const actual = rec[r.field];
    if (r.adapter === 'lookup') {
      expect(typeof actual === 'string' && actual.length >= 15, `${r.field} id`).toBe(true);
      continue;
    }
    if (r.adapter === 'picklist' || r.adapter === 'multipicklist') {
      const pl = await h.service.picklist(object, r.field);
      const toValue = (label: string) => pl?.values.find((v) => v.label === label)?.value ?? label;
      const want = r.value.split(';').map(toValue).join(';');
      // Country/State codes come back as ISO codes.
      if (/(Country|State)Code$/.test(r.field)) expect(actual, r.field).toBeTruthy();
      else expect(actual, r.field).toBe(want);
      continue;
    }
    if (r.adapter === 'checkbox') expect(actual, r.field).toBe(r.value === 'true');
    else if (r.adapter === 'number') expect(Number(actual), r.field).toBe(Number(r.value));
    else if (r.adapter === 'richtext')
      expect(
        String(actual ?? '')
          .replace(/<[^>]+>/g, '')
          .trim(),
        r.field,
      ).toBe(r.value);
    else if (r.adapter === 'datetime')
      expect(String(actual), r.field).toContain(r.value.slice(0, 10));
    else expect(String(actual ?? '').replace(/\r\n/g, '\n'), r.field).toBe(r.value);
  }
}

export function logStrategies(title: string, rows: FieldRow[]): void {
  const lines = rows.map(
    (r) =>
      `${`${r.object}.${r.field}`.padEnd(34)} ${r.type.padEnd(13)} ${r.adapter.padEnd(13)} ${r.strategy}`,
  );
  const text = [
    `${title}`,
    `${'field'.padEnd(34)} ${'type'.padEnd(13)} ${'adapter'.padEnd(13)} strategy`,
    ...lines,
  ].join('\n');
  console.log(text);
  void test.info().attach(`${title} strategies`, { body: text, contentType: 'text/plain' });
}

/** Switches the Lightning app (standard or console navigation) and waits until it has rendered. */
export async function openApp(h: Harness, appName: string): Promise<void> {
  const page = h.browser.page;
  await page.goto(new URL(`/lightning/app/${appName}`, page.url()).toString());
  // /lightning/app/<name> redirects to the app's landing page once the app switch is saved.
  await page.waitForURL(
    (u) => u.pathname.startsWith('/lightning/') && !u.pathname.startsWith('/lightning/app/'),
    { timeout: 60_000 },
  );
  await page
    .locator('one-app-nav-bar, .navexConsoleTabBar, .appName')
    .filter({ visible: true })
    .first()
    .waitFor({ timeout: 60_000 });
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

/** Opens a record and waits for `ready` to be visible; reloads once if Lightning stalls. */
export async function openRecord(
  h: Harness,
  object: string,
  id: string,
  ready: string,
): Promise<void> {
  const page = h.browser.page;
  await page.goto(new URL(`/lightning/r/${object}/${id}/view`, page.url()).toString());
  const marker = page.locator(ready).filter({ visible: true }).first();
  try {
    await marker.waitFor({ timeout: 45_000 });
  } catch {
    await page.reload();
    await marker.waitFor({ timeout: 60_000 });
  }
}

/**
 * Opens the New form. `classic` first switches to the Developer Edition app, which has no Lead page
 * override, so Lead uses the org-default page layout; the Sales app uses Lead_Dynamic_Forms.
 */
export async function newForm(
  h: Harness,
  object: string,
  app: 'classic' | 'sales' = 'classic',
): Promise<PageContext> {
  const appName = app === 'classic' ? 'devedapp__Developer_Edition' : 'standard__LightningSales';
  await openApp(h, appName);
  await h.browser.page.goto(new URL(`/lightning/o/${object}/new`, h.browser.page.url()).toString());
  const page = h.browser.page;
  // A second available record type shows the chooser first; keep the default and continue.
  const first = page.locator('.uiModal.open input').filter({ visible: true }).first();
  await first.waitFor({ timeout: 60_000 });
  const chooser = page.getByRole('button', { name: 'Next', exact: true }).filter({ visible: true });
  if ((await page.getByText('Select a record type').filter({ visible: true }).count()) > 0) {
    await chooser.first().click();
    await page
      .locator('.uiModal.open input:not([type="radio"])')
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 60_000 });
  }
  return { kind: 'sfRecord', object, mode: 'new', recordType: null };
}
