import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { flattenResults, runTestCase } from '@saral/engine';
import { MemorySecretStore, type MetadataService } from '@saral/metadata';
import { TestCaseSchema, type LayoutMeta } from '@saral/model';
import { builtinRegistry } from '../index';

// A fake Lightning New Lead form with two sections, built from `order`.
const item = (field: string, label: string, required = false, readOnly = false) =>
  `<records-record-layout-item field-label="${label}"><div data-target-selection-name="sfdc:RecordField.Lead.${field}">
    <label>${required ? '<abbr class="slds-required">*</abbr>' : ''}${label}</label>${readOnly ? '<span>Ann</span>' : '<input>'}</div></records-record-layout-item>`;
let body = '';
const page1 = () => `
  <records-record-layout-section><h3>Lead Information</h3>
    ${item('OwnerId', 'Lead Owner', false, true)}${item('Phone', 'Phone')}
    ${item('Name', 'Name', true)}${item('Company', 'Company', true)}
  </records-record-layout-section>
  <records-record-layout-section><h3>Additional Information</h3>${item('SICCode__c', 'SIC Code')}</records-record-layout-section>`;
const page2 = () => `
  <records-record-layout-section><h3>Lead Information</h3>
    ${item('OwnerId', 'Lead Owner', false, true)}${item('Name', 'Name', true)}${item('Company', 'Company', true)}
  </records-record-layout-section>
  <records-record-layout-section><h3>Additional Information</h3>${item('Phone', 'Phone')}${item('SICCode__c', 'SIC Code')}</records-record-layout-section>`;

const L = (label: string, fields: string[], required = false, editable = true) => ({
  label,
  fields,
  required,
  editable,
});
const LAYOUT: LayoutMeta = {
  object: 'Lead',
  recordTypeId: '012000000000000AAA',
  mode: 'Create',
  layoutId: null,
  sections: [
    {
      id: 'a',
      heading: 'Lead Information',
      showHeading: true,
      columns: 2,
      rows: [
        [L('Lead Owner', ['OwnerId'], false, false), L('Phone', ['Phone'])],
        [L('Name', ['Salutation', 'FirstName', 'LastName'], true), L('Company', ['Company'], true)],
        [L('', [], false, false)],
      ],
    },
    {
      id: 'b',
      heading: 'Additional Information',
      showHeading: true,
      columns: 1,
      rows: [[L('SIC Code', ['SICCode__c'])]],
    },
  ],
};
const md = {
  getObject: async () => ({ fields: [], recordTypes: [] }),
  layout: async () => LAYOUT,
  field: async () => null,
};

let browser: Browser;
let context: BrowserContext;
let page: Page;
let root: string;
beforeAll(async () => {
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
}, 60_000);
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.route('https://sf.test/**', (r) =>
    r.fulfill({
      body: `<html><body><div class="oneContent active">${body}</div></body></html>`,
      contentType: 'text/html',
    }),
  );
  root = await mkdtemp(join(tmpdir(), 'saral-layout-'));
});
afterEach(async () => {
  await context?.close();
});

async function run(steps: unknown[]) {
  await page.goto('https://sf.test/lightning/o/Lead/new');
  const test = TestCaseSchema.parse({
    id: 't_l',
    name: 'Layout',
    steps: [
      {
        id: 's_pc',
        type: 'ui.pageContext',
        connection: 'Fixture',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps,
      },
    ],
  });
  const r = await runTestCase(test, {
    registry: builtinRegistry(),
    projectRoot: root,
    secrets: new MemorySecretStore(),
    browser: { connection: 'Fixture', browser: { context, page } },
    openMetadata: async () => md as unknown as MetadataService,
    retryDelayMs: 1,
  });
  return flattenResults(r.steps).slice(1);
}

const fast = { before: 'none', after: 'none', timeoutMs: 5000 };

describe('Check / Capture Page Layout', () => {
  it('passes against the page layout in the Metadata Cache (compound Name matches by label)', async () => {
    body = page1();
    const [r] = await run([{ id: 's_1', type: 'ui.checkLayout', waits: fast }]);
    expect(r?.error?.message).toBeUndefined();
    expect(r?.status).toBe('passed');
  });

  it('capture writes a baseline; after a field moves the file check lists the move and the order', async () => {
    body = page1();
    const [c] = await run([
      {
        id: 's_1',
        type: 'ui.captureLayout',
        file: 'layouts/Lead.layout.yaml',
        waits: fast,
        options: { saveTo: 'LeadLayout' },
      },
      {
        id: 's_2',
        type: 'ui.checkLayout',
        source: 'variable',
        variable: '{LeadLayout}',
        waits: fast,
      },
    ]);
    expect(c?.status).toBe('passed');
    const text = await readFile(join(root, 'layouts/Lead.layout.yaml'), 'utf8');
    expect(text).toContain('heading: Lead Information');
    expect(text).toContain('field: SICCode__c');

    body = page2();
    const [r] = await run([
      {
        id: 's_1',
        type: 'ui.checkLayout',
        source: 'file',
        file: 'layouts/Lead.layout.yaml',
        waits: fast,
      },
    ]);
    expect(r?.status).toBe('failed');
    expect(r?.error?.message).toContain(
      'Field Phone is in section "Additional Information", expected "Lead Information"',
    );
    expect(r?.error?.message).toContain('differs from layouts/Lead.layout.yaml (1)');
  });

  it('ignoreFields and checks narrow the comparison', async () => {
    body = page2();
    await mkdir(join(root, 'layouts'), { recursive: true });
    const [r] = await run([
      { id: 's_1', type: 'ui.checkLayout', ignoreFields: ['Phone'], waits: fast },
      { id: 's_2', type: 'ui.checkLayout', checks: ['required', 'readOnly'], waits: fast },
    ]);
    expect(r?.status).toBe('passed');
  });

  it('a missing baseline file fails with a hint', async () => {
    body = page1();
    await writeFile(join(root, 'x.txt'), '');
    const [r] = await run([
      {
        id: 's_1',
        type: 'ui.checkLayout',
        source: 'file',
        file: 'layouts/None.layout.yaml',
        waits: fast,
      },
    ]);
    expect(r?.error?.message).toMatch(/not found \(run Capture Page Layout first\)/);
  });
});
