import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { flattenResults, runTestCase } from '@saral/engine';
import { MemorySecretStore, type MetadataService } from '@saral/metadata';
import { TestCaseSchema, type LayoutMeta, type LightningPageMeta } from '@saral/model';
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
// A fake Dynamic Forms page (Lightning record page) and its metadata.
const dfItem = (field: string, label: string, required = false) =>
  `<record_flexipage-record-field><div data-target-selection-name="sfdc:RecordField.Lead.${field}">
    <label>${required ? '<abbr class="slds-required">*</abbr>' : ''}${label}</label><input></div></record_flexipage-record-field>`;
const dynamicForms = (order: string[]) => `
  <forcegenerated-flexipage_lead_df_lead__create_js___lmt___1>
    <flexipage-field-section2><h3>Lead Details</h3>
      ${order.map((f) => dfItem(f, f, f === 'Company')).join('')}
    </flexipage-field-section2>
  </forcegenerated-flexipage_lead_df_lead__create_js___lmt___1>`;
const LEAD_DF: LightningPageMeta = {
  name: 'Lead_DF',
  object: 'Lead',
  lastModified: null,
  sections: [
    {
      heading: 'Lead Details',
      conditional: false,
      fields: [
        { field: 'Company', behavior: 'required', conditional: false },
        { field: 'Phone', behavior: 'none', conditional: false },
      ],
    },
  ],
};
const md = {
  getObject: async () => ({ apiName: 'Lead', fields: [], recordTypes: [] }),
  layout: async () => LAYOUT,
  field: async () => null,
  components: async () => [
    {
      kind: 'flexipage',
      id: '0M0a',
      name: 'Lead_DF',
      label: 'Lead DF',
      object: 'Lead',
      subtype: 'RecordPage',
      lastModified: null,
    },
    {
      kind: 'flexipage',
      id: '0M0b',
      name: 'Lead_Other',
      label: 'Lead',
      object: 'Lead',
      subtype: 'RecordPage',
      lastModified: null,
    },
  ],
  lightningPage: async (name: string) => {
    if (name !== 'Lead_DF') throw new Error(`No Lightning page "${name}" in the org`);
    return LEAD_DF;
  },
  selectedApp: async () => null,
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

  it('Dynamic Forms: compares with the Lightning page the page renders', async () => {
    body = dynamicForms(['Company', 'Phone']);
    const [ok] = await run([{ id: 's_1', type: 'ui.checkLayout', waits: fast }]);
    expect(ok?.error?.message).toBeUndefined();
    expect(ok?.logs.join('\n')).toContain(
      'Comparing with the Lightning page Lead_DF (from the page)',
    );

    body = dynamicForms(['Phone', 'Company']);
    const [bad] = await run([{ id: 's_1', type: 'ui.checkLayout', waits: fast }]);
    expect(bad?.status).toBe('failed');
    expect(bad?.error?.message).toContain('differs from the Lightning page Lead_DF');
    expect(bad?.error?.message).toContain('Field order in section "Lead Details"');
  });

  it('Dynamic Forms: the step can name the page; no match and no app assignment explains', async () => {
    body = dynamicForms(['Company', 'Phone']);
    const [named] = await run([
      { id: 's_1', type: 'ui.checkLayout', lightningPage: 'Lead_Other', waits: fast },
    ]);
    expect(named?.error?.message).toContain('No Lightning page "Lead_Other"');

    body = dynamicForms(['Company', 'Phone']).replace(/lead_df_lead/g, 'lead_unknown_lead');
    const [none] = await run([{ id: 's_1', type: 'ui.checkLayout', waits: fast }]);
    expect(none?.error?.message).toMatch(/could not tell which one: set "Lightning page"/);
  });
});
