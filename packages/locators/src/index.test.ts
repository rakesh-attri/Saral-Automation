import type { FieldMeta, LayoutMeta, PageContext } from '@saral/model';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { page as fixturePage } from './fixture.html';
import {
  DEFAULT_LOCALE,
  activeScope,
  fieldHandle,
  formatNumber,
  formatPattern,
  normalizeNumber,
  parseIso,
  parsePattern,
  resolve,
  type MetadataSource,
} from './index';

const f = (apiName: string, label: string, dataType: string): FieldMeta => ({
  apiName,
  label,
  dataType,
  length: null,
  precision: null,
  scale: null,
  required: false,
  createable: true,
  updateable: true,
  calculated: false,
  custom: apiName.endsWith('__c'),
  nameField: false,
  referenceTo: dataType === 'Reference' ? ['Account'] : [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
});

const FIELDS = [
  f('Salutation', 'Salutation', 'Picklist'),
  f('FirstName', 'First Name', 'String'),
  f('LastName', 'Last Name', 'String'),
  f('Phone', 'Phone', 'Phone'),
  f('Status', 'Status', 'Picklist'),
  f('AnnualRevenue', 'Annual Revenue', 'Currency'),
  f('Start_Date__c', 'Start Date', 'Date'),
  f('Kickoff__c', 'Kickoff', 'DateTime'),
  f('Completed__c', 'Completed', 'Boolean'),
  f('Account__c', 'Account', 'Reference'),
  f('Regions__c', 'Regions', 'MultiPicklist'),
  f('Notes__c', 'Notes', 'TextArea'),
  f('Email', 'Email', 'Email'),
  f('Website', 'Website', 'Url'),
  f('Title', 'Title', 'String'),
];

const it_ = (label: string, ...fields: string[]) => ({
  label,
  fields,
  required: false,
  editable: true,
});
const LAYOUT: LayoutMeta = {
  object: 'Lead',
  recordTypeId: '012000000000000AAA',
  mode: 'Create',
  layoutId: null,
  sections: [
    {
      id: 's1',
      heading: 'Lead Information',
      showHeading: true,
      columns: 2,
      rows: [
        [it_('Name', 'Salutation', 'FirstName', 'LastName'), it_('Phone', 'Phone')],
        [it_('Lead Status', 'Status'), it_('Annual Revenue', 'AnnualRevenue')],
        [it_('Start Date', 'Start_Date__c'), it_('Kickoff', 'Kickoff__c')],
        [it_('Completed', 'Completed__c'), it_('Account', 'Account__c')],
        [it_('Regions', 'Regions__c'), it_('Notes', 'Notes__c')],
      ],
    },
  ],
};

const md: MetadataSource = {
  field: async (_o, name) => FIELDS.find((x) => x.apiName === name) ?? null,
  layout: async () => LAYOUT,
};

const ctx: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null };
const target = (field: string) => ({
  kind: 'sfField' as const,
  object: 'Lead',
  field,
  section: null,
});

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  page = await browser.newPage();
  await page.setContent(fixturePage(true));
});

const handle = (field: string) =>
  fieldHandle(target(field), ctx, page, { metadata: md, timeoutMs: 1500, locale: DEFAULT_LOCALE });

describe('scope', () => {
  it('prefers the open modal, then the active page; hidden cached tabs never win', async () => {
    expect((await activeScope(page)).kind).toBe('modal');
    await page.setContent(fixturePage(false));
    const s = await activeScope(page);
    expect(s.kind).toBe('page');
    expect(await s.locator.getAttribute('class')).toContain('active');
  });

  it('resolves inside the modal even though the page has the same field', async () => {
    const h = await handle('Phone');
    await h.set('555-0100');
    expect(await page.locator('.modal-container input[name=Phone]').inputValue()).toBe('555-0100');
    expect(await page.locator('.oneContent.active input[name=Phone]').inputValue()).toBe('');
  });
});

describe('strategy chain', () => {
  it.each([
    ['Email', 'selectionName'],
    ['Phone', 'fieldName'],
    ['Status', 'fieldName'],
    ['FirstName', 'fieldName'],
    ['Website', 'layoutLabel'],
    ['Title', 'accessibleName'],
  ])('%s resolves via %s', async (field, strategy) => {
    const r = await resolve(target(field), ctx, page, { metadata: md, timeoutMs: 1500 });
    expect(r.strategy).toBe(strategy);
    expect(r.tried).toEqual(
      ['selectionName', 'fieldName', 'layoutLabel', 'accessibleName'].slice(
        0,
        ['selectionName', 'fieldName', 'layoutLabel', 'accessibleName'].indexOf(strategy),
      ),
    );
  });

  it('falls back to a page object, and fails with the tried list when nothing matches', async () => {
    const r = await resolve(target('Mystery__c'), ctx, page, {
      metadata: md,
      timeoutMs: 500,
      pageObject: (scope) => scope.locator('input[aria-label="Site URL"]'),
    });
    expect(r.strategy).toBe('pageObject');
    await expect(
      resolve(target('Mystery__c'), ctx, page, { metadata: md, timeoutMs: 300 }),
    ).rejects.toThrow(
      /tried selectionName → fieldName → layoutLabel → accessibleName → pageObject/,
    );
  });

  it('resolves buttons by API name', async () => {
    const r = await resolve({ kind: 'sfButton', name: 'SaveEdit' }, ctx, page, { timeoutMs: 500 });
    expect(r.strategy).toBe('buttonName');
    expect(r.scope).toBe('modal');
  });
});

describe('type adapters (set, read, clear)', () => {
  it.each([
    ['Phone', 'text', '555-0199'],
    ['FirstName', 'text', 'Ada'],
    ['LastName', 'text', 'Lovelace'],
    ['Status', 'picklist', 'Working'],
    ['Salutation', 'picklist', 'Ms.'],
    ['AnnualRevenue', 'number', '1234.5'],
    ['Start_Date__c', 'date', '2026-12-08'],
    ['Kickoff__c', 'datetime', '2026-12-08T14:30'],
    ['Completed__c', 'checkbox', 'true'],
    ['Account__c', 'lookup', 'Globex'],
    ['Regions__c', 'multipicklist', 'North;East'],
    ['Notes__c', 'richtext', 'Hello rich'],
  ])(
    '%s (%s)',
    async (field, kind, value) => {
      const h = await handle(field);
      expect(h.adapter.kind).toBe(kind);
      await h.set(value);
      expect(await h.read()).toBe(value);
      await h.clear();
      expect(await h.read()).toBe(kind === 'checkbox' ? 'false' : '');
    },
    20_000,
  );

  it('formats dates in the user locale in the DOM', async () => {
    const h = await fieldHandle(target('Start_Date__c'), ctx, page, {
      metadata: md,
      timeoutMs: 1500,
      locale: { ...DEFAULT_LOCALE, dateFormat: 'dd.MM.yyyy' },
    });
    await h.set('2026-03-04');
    expect(await page.locator('.modal-container input[name=Start_Date__c]').inputValue()).toBe(
      '04.03.2026',
    );
    expect(await h.read()).toBe('2026-03-04');
  });

  it('picks picklist values by index (skipping --None--)', async () => {
    const h = await handle('Status');
    expect(await h.selectByPosition(2)).toBe('Closed');
    expect(await h.read()).toBe('Closed');
    await expect(h.selectByPosition(9)).rejects.toThrow(/out of range/);
  });
});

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
