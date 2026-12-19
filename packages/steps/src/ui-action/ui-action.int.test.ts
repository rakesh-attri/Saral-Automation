import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flattenResults, runTestCase } from '@saral/engine';
import type { MetadataSource } from '@saral/locators';
import { MemorySecretStore, type MetadataService } from '@saral/metadata';
import { TestCaseSchema, type FieldMeta, type LayoutMeta } from '@saral/model';
// Lightning-shaped fixture from the locator package (our own markup).
import { page as fixturePage } from '../../../locators/src/fixture.html';
import { builtinRegistry } from '../index';
import { stateOf } from './execute';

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
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
});
const FIELDS = [
  f('FirstName', 'First Name', 'String'),
  f('LastName', 'Last Name', 'String'),
  f('Phone', 'Phone', 'Phone'),
  f('Status', 'Status', 'Picklist'),
  f('Regions__c', 'Regions', 'MultiPicklist'),
  f('Completed__c', 'Completed', 'Boolean'),
];
const item = (label: string, ...fields: string[]) => ({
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
        [item('Name', 'Salutation', 'FirstName', 'LastName'), item('Phone', 'Phone')],
        [item('Lead Status', 'Status'), item('Regions', 'Regions__c')],
        [item('Completed', 'Completed__c')],
      ],
    },
  ],
};
const md: MetadataSource = {
  field: async (_o, name) => FIELDS.find((x) => x.apiName === name) ?? null,
  layout: async () => LAYOUT,
};

let browser: Browser;
let context: BrowserContext;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.route('https://sf.test/**', (r) =>
    r.fulfill({ body: fixturePage(true), contentType: 'text/html' }),
  );
  await page.goto('https://sf.test/lightning/o/Lead/new');
});

const field = (name: string) => ({ kind: 'sfField', object: 'Lead', field: name });
const fast = { before: 'auto', after: 'none', timeoutMs: 10_000 };

async function run(steps: unknown[]) {
  const test = TestCaseSchema.parse({
    id: 't_ui',
    name: 'UI action',
    steps: [
      {
        id: 's_os',
        type: 'ui.pageContext',
        connection: 'Fixture',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps,
      },
    ],
  });
  return runTestCase(test, {
    registry: builtinRegistry(),
    projectRoot: await mkdtemp(join(tmpdir(), 'saral-steps-')),
    secrets: new MemorySecretStore(),
    browser: { connection: 'Fixture', browser: { context, page } },
    openMetadata: async () => md as unknown as MetadataService,
    variables: { env: { last: 'Lovelace' } },
    retryDelayMs: 1,
  });
}

describe('ui.action on fields', () => {
  it('sets, reads and asserts through the type adapters, inside the modal', async () => {
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: field('LastName'),
        interaction: 'set',
        value: { type: 'text', expr: 'Ada {last}' },
        waits: fast,
      },
      {
        id: 's_2',
        type: 'ui.action',
        target: field('Status'),
        interaction: 'set',
        value: { type: 'picklist', expr: 'Working' },
        waits: fast,
      },
      {
        id: 's_3',
        type: 'ui.action',
        target: field('LastName'),
        interaction: 'read',
        options: { saveTo: 'ln' },
        waits: fast,
      },
      {
        id: 's_4',
        type: 'ui.action',
        target: field('Status'),
        interaction: 'assert',
        assertion: { op: 'equals', expected: 'Working', saveTo: 'st' },
        waits: fast,
      },
      {
        id: 's_5',
        type: 'ui.action',
        target: field('Status'),
        interaction: 'selectByPosition',
        value: { type: 'index', expr: '0' },
        waits: fast,
      },
      {
        id: 's_6',
        type: 'ui.action',
        target: field('Phone'),
        interaction: 'set',
        value: { type: 'text', expr: '555' },
        flags: { typeSlowly: true, leaveField: true },
        waits: fast,
      },
      { id: 's_7', type: 'ui.action', target: field('Phone'), interaction: 'clear', waits: fast },
      {
        id: 's_8',
        type: 'ui.action',
        target: field('Regions__c'),
        interaction: 'select',
        value: { type: 'list', expr: 'North;East' },
        waits: fast,
      },
      {
        id: 's_9',
        type: 'ui.action',
        target: field('Regions__c'),
        interaction: 'deselect',
        value: { type: 'list', expr: 'North' },
        waits: fast,
      },
      {
        id: 's_a',
        type: 'ui.action',
        target: field('Phone'),
        interaction: 'assertState',
        attribute: 'enabled',
        waits: fast,
      },
    ]);
    const steps = flattenResults(r.steps);
    expect(
      steps.filter((s) => s.status !== 'passed').map((s) => `${s.id}: ${s.error?.message}`),
    ).toEqual([]);
    expect(r.variables).toMatchObject({ ln: 'Ada Lovelace', st: 'Working' });
    expect(steps.find((s) => s.id === 's_5')?.output).toBe('Open');
    expect(steps.find((s) => s.id === 's_9')?.output).toEqual(['East']);
    const modal = page.locator('.uiModal.open');
    expect(await modal.locator('input[name="lastName"]').inputValue()).toBe('Ada Lovelace');
    expect(await modal.locator('input[name="Phone"]').inputValue()).toBe('');
    // The visible page form behind the modal is untouched.
    expect(await page.locator('.oneContent.active input[name="lastName"]').inputValue()).toBe('');
  });

  it('fails a wrong assertion with a clear message and a failure screenshot', async () => {
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: field('Status'),
        interaction: 'assert',
        assertion: { op: 'equals', expected: 'Closed' },
        waits: { ...fast, timeoutMs: 1000 },
      },
    ]);
    const s = flattenResults(r.steps).find((x) => x.id === 's_1');
    expect(s?.status).toBe('failed');
    expect(s?.error?.message).toBe('Lead.Status: expected "" to equal "Closed"');
    expect(s?.screenshots).toHaveLength(1);
    expect(r.status).toBe('failed');
  });

  it('fails when the field does not exist', async () => {
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: field('Nope__c'),
        interaction: 'read',
        waits: { ...fast, timeoutMs: 800 },
      },
    ]);
    expect(flattenResults(r.steps).find((x) => x.id === 's_1')?.error?.message).toMatch(/Nope__c/);
  });
});

describe('ui.action on elements', () => {
  it('clicks, hovers and reads buttons; reads attributes', async () => {
    await page.evaluate(() => {
      document
        .querySelectorAll('button[name="SaveEdit"]')
        .forEach((b) => b.setAttribute('onclick', "this.dataset.clicked='yes'"));
    });
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'hover',
        waits: fast,
      },
      {
        id: 's_2',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'doubleClick',
        waits: fast,
      },
      {
        id: 's_3',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'read',
        waits: fast,
      },
      {
        id: 's_4',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'readAttribute',
        attribute: 'data-clicked',
        waits: fast,
      },
      {
        id: 's_5',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'assertState',
        attribute: 'visible',
        waits: fast,
      },
    ]);
    const steps = flattenResults(r.steps);
    expect(steps.filter((s) => s.status !== 'passed').map((s) => s.error?.message)).toEqual([]);
    expect(steps.find((s) => s.id === 's_3')?.output).toBe('Save');
    expect(steps.find((s) => s.id === 's_4')?.output).toBe('yes');
  });

  it('click and cancel / confirm answer native dialogs', async () => {
    await page.evaluate(() => {
      document
        .querySelectorAll('button[name="SaveEdit"]')
        .forEach((b) =>
          b.setAttribute('onclick', "this.dataset.answer = String(confirm('Sure?'))"),
        );
    });
    const btn = { kind: 'sfButton', name: 'SaveEdit' };
    const r = await run([
      { id: 's_1', type: 'ui.action', target: btn, interaction: 'clickAndCancel', waits: fast },
      {
        id: 's_2',
        type: 'ui.action',
        target: btn,
        interaction: 'readAttribute',
        attribute: 'data-answer',
        waits: fast,
      },
      { id: 's_3', type: 'ui.action', target: btn, interaction: 'clickAndConfirm', waits: fast },
      {
        id: 's_4',
        type: 'ui.action',
        target: btn,
        interaction: 'readAttribute',
        attribute: 'data-answer',
        waits: fast,
      },
    ]);
    const steps = flattenResults(r.steps);
    expect(steps.map((s) => s.error?.message ?? 'ok')).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(steps.find((s) => s.id === 's_2')?.output).toBe('false');
    expect(steps.find((s) => s.id === 's_4')?.output).toBe('true');
  });

  it('Save on a new record waits for the record page and stores its id', async () => {
    await page.evaluate(() => {
      document
        .querySelectorAll('button[name="SaveEdit"]')
        .forEach((b) =>
          b.setAttribute(
            'onclick',
            "setTimeout(() => { document.querySelector('.uiModal')?.remove(); history.pushState({}, '', '/lightning/r/Lead/00Q000000000001AAA/view'); }, 200)",
          ),
        );
    });
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'click',
        options: { saveTo: 'leadId' },
        waits: fast,
      },
    ]);
    expect(r.status).toBe('passed');
    expect(r.variables).toMatchObject({
      leadId: '00Q000000000001AAA',
      LastRecordId: '00Q000000000001AAA',
    });
  });

  it('Save surfaces form errors', async () => {
    await page.evaluate(() => {
      document
        .querySelectorAll('button[name="SaveEdit"]')
        .forEach((b) =>
          b.setAttribute(
            'onclick',
            "this.insertAdjacentHTML('afterend', '<records-record-edit-error>Review the errors on this page.</records-record-edit-error>')",
          ),
        );
    });
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'click',
        waits: { ...fast, timeoutMs: 5000 },
      },
    ]);
    expect(flattenResults(r.steps)[1]?.error?.message).toBe(
      'Save failed: Review the errors on this page.',
    );
  });

  it('stateOf reports required / readOnly', async () => {
    await page.setContent(
      '<div id="a"><abbr class="slds-required">*</abbr><input readonly></div><div id="b"><span>text</span></div>',
    );
    expect(await stateOf(page.locator('#a'), 'required')).toBe('true');
    expect(await stateOf(page.locator('#a'), 'readOnly')).toBe('true');
    expect(await stateOf(page.locator('#b'), 'readOnly')).toBe('true');
    expect(await stateOf(page.locator('#b'), 'required')).toBe('false');
  });
});

describe('Salesforce errors (M12a-5)', () => {
  /** Save opens our stand-in for the "We hit a snag" dialog; its list is in a shadow root. */
  const snagOnSave = () =>
    page.evaluate(() => {
      customElements.define(
        'records-record-edit-error',
        class extends HTMLElement {
          connectedCallback() {
            if (this.shadowRoot) return;
            this.attachShadow({ mode: 'open' }).innerHTML =
              '<div><strong>Review the following fields</strong><ul><li><a>Company</a></li></ul></div>';
          }
        },
      );
      document
        .querySelectorAll('button[name="SaveEdit"]')
        .forEach((b) =>
          b.setAttribute(
            'onclick',
            `document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="We hit a snag."><button title="Close error dialog" onclick="this.parentElement.remove()"><span class="slds-assistive-text">Close error dialog</span></button><h2>We hit a snag.</h2><records-record-edit-error></records-record-edit-error></div>')`,
          ),
        );
    });

  it('Expect save error passes on the error dialog; Check Salesforce message checks, reads and closes it', async () => {
    await snagOnSave();
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'click',
        flags: { expectSaveError: true },
        waits: { ...fast, timeoutMs: 6000 },
      },
      {
        id: 's_2',
        type: 'ui.pageMessage',
        source: 'pageError',
        op: 'contains',
        expected: 'Review the following fields Company',
      },
      {
        id: 's_3',
        type: 'ui.pageMessage',
        source: 'pageError',
        action: 'read',
        options: { saveTo: 'errors' },
      },
      {
        id: 's_4',
        type: 'ui.action',
        target: {
          kind: 'sfControl',
          role: 'button',
          name: 'Close error dialog',
          within: { kind: 'errorDialog' },
        },
        interaction: 'click',
        waits: fast,
      },
      {
        id: 's_5',
        type: 'ui.pageMessage',
        source: 'pageError',
        action: 'close',
        waits: { timeoutMs: 1200 },
      },
    ]);
    const all = flattenResults(r.steps);
    const by = (id: string) => all.find((s) => s.id === id);
    expect(by('s_1')).toMatchObject({ status: 'passed' });
    expect(String(by('s_1')?.output)).toContain('Company');
    expect(by('s_2')?.status).toBe('passed');
    expect(String(r.variables['errors'])).toContain('Review the following fields Company');
    expect(by('s_4')?.status).toBe('passed');
    expect(await page.getByRole('dialog', { name: 'We hit a snag.' }).count()).toBe(0);
    // Nothing left to close.
    expect(by('s_5')?.error?.message).toBe('No Salesforce error to close');
  });

  it('Expect save error fails when the record saves', async () => {
    await page.evaluate(() => {
      document
        .querySelectorAll('button[name="SaveEdit"]')
        .forEach((b) =>
          b.setAttribute(
            'onclick',
            "setTimeout(() => { document.querySelector('.uiModal')?.remove(); history.pushState({}, '', '/lightning/r/Lead/00Q000000000002AAA/view'); }, 200)",
          ),
        );
    });
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: { kind: 'sfButton', name: 'SaveEdit' },
        interaction: 'click',
        flags: { expectSaveError: true },
        waits: fast,
      },
    ]);
    expect(flattenResults(r.steps)[1]?.error?.message).toBe(
      'Saved record 00Q000000000002AAA, but this step expects Salesforce to show an error',
    );
  });
});

describe('Smart locators (M12a-5)', () => {
  it('sets and clicks through a fallback when the primary fails; the result says it healed', async () => {
    await page.evaluate(() => {
      document.querySelector('.uiModal')?.remove();
      const box = document.createElement('div');
      box.innerHTML =
        '<article class="slds-card"><h2 class="slds-card__header-title">Saral Tasks</h2>' +
        '<input aria-label="Task note" class="note"><button onclick="this.textContent=\'Added \' + this.previousElementSibling.value">Add task</button></article>';
      (document.querySelector('.oneContent.active') ?? document.body).append(box);
    });
    const within = { kind: 'card', label: 'Saral Tasks' };
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: {
          kind: 'smart',
          name: 'Saral Tasks card · Task note',
          locators: [{ kind: 'role', role: 'textbox', name: 'Task note' }],
          within,
        },
        interaction: 'set',
        value: { type: 'text', expr: 'Call back' },
        waits: fast,
      },
      {
        id: 's_2',
        type: 'ui.action',
        target: {
          kind: 'smart',
          name: 'Saral Tasks card · Add task',
          locators: [
            { kind: 'attr', name: 'data-id', value: 'addTask' },
            { kind: 'role', role: 'button', name: 'Add task' },
          ],
          within,
        },
        interaction: 'click',
        waits: fast,
      },
    ]);
    const all = flattenResults(r.steps);
    const by = (id: string) => all.find((s) => s.id === id);
    expect(r.status).toBe('passed');
    expect(by('s_1')?.locator).toEqual({
      strategy: 'smartLocator',
      matchedIndex: 0,
      healed: false,
      matched: 'role textbox "Task note"',
    });
    expect(by('s_2')?.locator).toMatchObject({ matchedIndex: 1, healed: true });
    expect(await page.getByRole('button', { name: 'Added Call back' }).count()).toBe(1);
  });
});

describe('Clicks that close their element (M12a-5)', () => {
  it('a close button counts as done at once, even while the page still shows a spinner', async () => {
    await page.evaluate(() => {
      document.querySelector('.uiModal')?.remove();
      const panel = document.createElement('div');
      panel.innerHTML =
        '<div class="slds-spinner" role="status">Loading</div>' +
        '<button onclick="this.remove()">Close panel</button>';
      (document.querySelector('.oneContent.active') ?? document.body).append(panel);
    });
    const r = await run([
      {
        id: 's_1',
        type: 'ui.action',
        target: { kind: 'sfControl', role: 'button', name: 'Close panel' },
        interaction: 'click',
        waits: { before: 'none', after: 'auto', timeoutMs: 20_000 },
      },
    ]);
    const s1 = flattenResults(r.steps).find((s) => s.id === 's_1');
    expect(s1?.status).toBe('passed');
    // Lightning idle would wait for the spinner up to 15 s; the button is gone at once.
    expect(s1?.durationMs).toBeLessThan(3000);
    expect(await page.getByRole('button', { name: 'Close panel' }).count()).toBe(0);
  });
});
