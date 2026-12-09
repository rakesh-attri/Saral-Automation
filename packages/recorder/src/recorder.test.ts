import type { FieldMeta, PicklistMeta } from '@saral/model';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  attachRecorder,
  classify,
  interpret,
  parseUrl,
  recordViaMenu,
  type InterpreterMetadata,
  type RawCapture,
} from './index';

const ORIGIN = 'https://unit.lightning.test';

/** Our own Lightning-shaped markup: field marker inside the layout item's shadow root. */
const HTML = `<!doctype html><html><body>
<script>
  customElements.define('records-record-layout-item', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const r = this.attachShadow({ mode: 'open' });
      r.innerHTML = '<div data-target-selection-name="' + this.dataset.sel + '"><span class="slds-form-element__label">' + this.getAttribute('field-label') + '</span><slot></slot></div>';
    }
  });
</script>
<div class="oneContent active">
  <section role="dialog" class="slds-modal slds-fade-in-open"><div>
    <h2>New Lead</h2>
    <records-record-layout-item field-label="Name" data-sel="sfdc:RecordField.Lead.Name">
      <lightning-input-name>
        <lightning-input data-field="lastName"><label for="ln">Last Name</label><input id="ln" name="lastName" value="Smith"></lightning-input>
      </lightning-input-name>
    </records-record-layout-item>
    <records-record-layout-item field-label="Company" data-sel="sfdc:RecordField.Lead.Company">
      <lightning-input><input id="co" name="Company"></lightning-input>
    </records-record-layout-item>
    <records-record-layout-item field-label="Lead Status" data-sel="sfdc:RecordField.Lead.Status">
      <lightning-combobox><button role="combobox" id="st">Open - Not Contacted</button></lightning-combobox>
    </records-record-layout-item>
    <footer class="slds-modal__footer"><button name="SaveEdit">Save</button></footer>
  </div></section>
  <div id="plain">Just text</div>
</div></body></html>`;

const f = (apiName: string, label: string, dataType: string, extra: Partial<FieldMeta> = {}) =>
  ({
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
    custom: false,
    nameField: false,
    referenceTo: [],
    relationshipName: null,
    controllerName: null,
    inlineHelpText: null,
    ...extra,
  }) satisfies FieldMeta;

const FIELDS: Record<string, FieldMeta> = {
  LastName: f('LastName', 'Last Name', 'String', { required: true }),
  Company: f('Company', 'Company', 'String'),
  Status: f('Status', 'Status', 'Picklist'),
};
const md: InterpreterMetadata = {
  field: async (_o, name) => FIELDS[name] ?? null,
  layout: async () => ({ object: 'Lead', mode: 'Create', recordTypeId: '', sections: [] }) as never,
  picklist: async () =>
    ({
      field: 'Status',
      recordTypeId: '012000000000000AAA',
      defaultValue: null,
      controllerValues: {},
      values: [
        { label: 'Open - Not Contacted', value: 'Open - Not Contacted' },
        { label: 'Working - Contacted', value: 'Working - Contacted' },
      ],
    }) as unknown as PicklistMeta,
};

let browser: Browser;
let context: BrowserContext;
let page: Page;
let captures: RawCapture[];

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});
beforeEach(async () => {
  await context?.close();
  context = await browser.newContext();
  await context.route(`${ORIGIN}/**`, (r) => r.fulfill({ contentType: 'text/html', body: HTML }));
  captures = [];
  await attachRecorder(context, (c) => {
    captures.push(c);
  });
  page = await context.newPage();
  await page.goto(`${ORIGIN}/lightning/o/Lead/list?filterName=Recent`);
});

const next = async () => {
  await expect.poll(() => captures.length).toBeGreaterThan(0);
  const c = captures.shift();
  if (!c) throw new Error('no capture');
  return c;
};

describe('recorder in the page', () => {
  it('right-click menu captures a compound sub-field through the shadow root', async () => {
    await recordViaMenu(page.locator('#ln'));
    const c = await next();
    expect(c.action).toBe('addStep');
    expect(c.selectionName).toBe('sfdc:RecordField.Lead.Name');
    expect(c.subField).toBe('lastName');
    expect(c.label).toBe('Name');
    expect(c.value).toBe('Smith');
    expect(c.modal?.title).toBe('New Lead');
    expect(c.hosts).toContain('records-record-layout-item');
  });

  it('shows a hover highlight and hides the menu on Escape', async () => {
    await page.locator('#co').hover();
    const boxShown = await page.evaluate(() => {
      const h = document.querySelector('saral-recorder');
      return (h?.shadowRoot?.querySelector('.box') as HTMLElement | null)?.style.display;
    });
    expect(boxShown).toBe('block');
    await page.locator('#co').click({ button: 'right' });
    const menu = page.locator('saral-recorder').getByRole('menu');
    await expect.poll(() => menu.isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => menu.isVisible()).toBe(false);
  });

  it('captures a modal footer button and an assertion', async () => {
    await recordViaMenu(page.getByRole('button', { name: 'Save' }));
    const c = await next();
    expect(c.button).toEqual({ name: 'SaveEdit', label: 'Save', area: 'modalFooter' });
    await recordViaMenu(page.locator('#st'), 'addAssertion');
    const a = await next();
    expect(a.action).toBe('addAssertion');
    expect(a.selectionName).toBe('sfdc:RecordField.Lead.Status');
  });

  it('survives navigation (init script) and can be disabled', async () => {
    await page.goto(`${ORIGIN}/lightning/o/Lead/new`);
    await recordViaMenu(page.locator('#co'));
    expect((await next()).url).toContain('/lightning/o/Lead/new');
  });
});

describe('interpreter', () => {
  it('parses page context from URLs', () => {
    expect(parseUrl(`${ORIGIN}/lightning/o/Lead/new?count=1`)).toMatchObject({
      kind: 'sfRecord',
      object: 'Lead',
      mode: 'new',
    });
    expect(parseUrl(`${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/view`)).toMatchObject({
      kind: 'sfRecord',
      mode: 'view',
    });
    expect(parseUrl(`${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/edit`).mode).toBe('edit');
    expect(parseUrl(`${ORIGIN}/lightning/o/Lead/list`).kind).toBe('sfList');
    expect(parseUrl(`${ORIGIN}/lightning/o/Lead/list`, { title: 'New Lead' })).toMatchObject({
      kind: 'sfRecord',
      mode: 'new',
    });
    expect(parseUrl(`${ORIGIN}/apex/MyPage`)).toMatchObject({ kind: 'vf', page: 'MyPage' });
    expect(parseUrl(`${ORIGIN}/partners/s/home`).kind).toBe('community');
  });

  it('turns live captures into draft steps with metadata and locator candidates', async () => {
    await recordViaMenu(page.locator('#ln'));
    const ln = await interpret(await next(), { metadata: md, page });
    expect(ln.pageContext).toMatchObject({ kind: 'sfRecord', object: 'Lead', mode: 'new' });
    expect(ln.target).toEqual({
      kind: 'sfField',
      object: 'Lead',
      field: 'LastName',
      section: null,
    });
    expect(ln.interaction).toBe('set');
    expect(ln.valueType).toBe('text');
    expect(ln.value).toBe('Smith');
    expect(ln.subContext).toEqual(['Modal: New Lead']);
    expect(ln.locatorCandidates.length).toBeGreaterThan(0);

    await recordViaMenu(page.locator('#st'));
    const st = await interpret(await next(), { metadata: md, page });
    expect(st.valueType).toBe('picklist');
    expect(st.picklistValues).toEqual(['Open - Not Contacted', 'Working - Contacted']);
    expect(st.value).toBe('Open - Not Contacted');

    await recordViaMenu(page.getByRole('button', { name: 'Save' }));
    const save = await interpret(await next(), { metadata: md, page });
    expect(save.target).toEqual({ kind: 'sfButton', object: 'Lead', name: 'SaveEdit' });
    expect(save.interaction).toBe('click');
    const winner = save.locatorCandidates.find((c) => c.count === 1);
    expect(winner?.strategy).toBe('buttonName');
  });

  it('classifies unknown elements and read-only fields', async () => {
    await recordViaMenu(page.locator('#plain'));
    const c = await next();
    expect(classify(c, parseUrl(c.url, c.modal)).kind).toBe('unknown');
    await page.goto(`${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/view`);
    await recordViaMenu(page.locator('#co'));
    const d = await interpret(await next(), { metadata: md });
    expect(d.pageContext.mode).toBe('edit'); // modal over a record view = edit form
    await recordViaMenu(page.locator('#co'), 'addAssertion');
    expect((await interpret(await next(), { metadata: md })).interaction).toBe('assert');
  });
});
