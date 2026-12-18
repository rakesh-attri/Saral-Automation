import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flattenResults, runTestCase } from '@saral/engine';
import { MemorySecretStore, type MetadataService } from '@saral/metadata';
import { TestCaseSchema, type PageObject } from '@saral/model';
import { saveFile } from '@saral/model/node';
import { builtinRegistry } from '../index';

/**
 * Our own markup shaped like a Lightning list view (datatable that loads more rows on scroll),
 * a record page related list shown as tiles, and non-Salesforce content for page objects:
 * a custom component with an open shadow root, a frame, and an HTML table with a pager.
 */
const people = Array.from({ length: 30 }, (_, i) => ({
  name: `Person ${i + 1}`,
  company: i % 2 ? 'Acme' : 'Globex',
  status: i === 27 ? 'Closed' : 'Open',
}));
const row = (p: (typeof people)[number], i: number) =>
  `<tr><td>${i + 1}</td><th scope="row" data-label="Name"><a href="#${p.name}">${p.name}</a></th>
    <td data-label="Company">${p.company}</td><td data-label="Lead Status">${p.status}</td>
    <td><lightning-button-menu><button aria-haspopup="true" onclick="showMenu(this, '${p.name}')">Show Actions</button></lightning-button-menu></td></tr>`;
const LIST = `
  <div class="oneContent active">
    <h1 class="slds-page-header__title">All Open Leads</h1>
    <lightning-datatable><div class="slds-scrollable_y" style="height:200px;overflow-y:auto">
      <table role="grid"><thead><tr><th aria-label="Row Number"></th><th aria-label="Name">Sort by:<br>Name</th>
        <th aria-label="Company">Company</th><th aria-label="Lead Status">Lead Status</th><th aria-label="Action"></th></tr></thead>
        <tbody>${people.slice(0, 10).map(row).join('')}</tbody></table></div></lightning-datatable>
    <div id="menu" role="menu" style="display:none"><a role="menuitem" onclick="done('Edit')">Edit</a><a role="menuitem" onclick="done('Delete')">Delete</a></div>
    <output id="picked"></output>
  </div>
  <script>
    const all = ${JSON.stringify(people)};
    const rowHtml = ${row.toString()};
    let shown = 10, menuFor = '';
    const sc = document.querySelector('.slds-scrollable_y');
    sc.addEventListener('scroll', () => {
      if (sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2 || shown >= all.length) return;
      setTimeout(() => { const tb = document.querySelector('tbody'); all.slice(shown, shown + 10).forEach((p, j) => tb.insertAdjacentHTML('beforeend', rowHtml(p, shown + j))); shown += 10; }, 100);
    });
    function showMenu(b, n) { menuFor = n; document.getElementById('menu').style.display = 'block'; }
    function done(a) { document.getElementById('picked').textContent = a + ' ' + menuFor; document.getElementById('menu').style.display = 'none'; }
  </script>`;

const tile = (n: string, title: string, email: string) => `
  <lst-related-preview-card>
    <lst-list-view-row-level-action><button onclick="document.getElementById('picked').textContent='menu ${n}'">Show Actions</button></lst-list-view-row-level-action>
    <article><h3 class="slds-tile__title"><a href="#${n}">${n}</a></h3>
      <dl><dt>Title:</dt><dd>${title}</dd><dt>Email:</dt><dd>${email}</dd></dl></article>
  </lst-related-preview-card>`;
const RELATED = `
  <div class="oneContent active">
    <lst-related-list-single-container><article>
      <h2><a href="/lightning/r/Account/001000000000001/related/Contacts/view">Contacts (2)</a></h2>
      ${tile('Ann Lee', 'CEO', 'ann@example.com')}${tile('Bob Ray', 'CTO', 'bob@example.com')}
    </article></lst-related-list-single-container>
    <output id="picked"></output>
  </div>`;

const EXTERNAL = `
  <h1>Invoices</h1>
  <saral-card id="card"></saral-card>
  <label for="ref">Reference</label><input id="ref">
  <select id="kind"><option>Standard</option><option>Rush</option></select>
  <input type="checkbox" id="paid"><span id="help" title="Shown when paid">?</span>
  <table id="inv"><thead><tr><th>Number</th><th>Amount</th></tr></thead><tbody></tbody></table>
  <button id="next" onclick="pageTo(page + 1)">Next</button>
  <iframe srcdoc="<label>Note <input id='note'></label>"></iframe>
  <script>
    customElements.define('saral-card', class extends HTMLElement {
      constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<div class=inner><input class=amount aria-label=Amount></div>'; }
    });
    let page = 0;
    function pageTo(p) { page = p; document.querySelector('#inv tbody').innerHTML = [1,2,3].map((i) => '<tr><td>INV-' + (p * 3 + i) + '</td><td>' + (p * 3 + i) * 10 + '</td></tr>').join(''); if (p >= 2) document.getElementById('next').disabled = true; }
    pageTo(0);
  </script>`;

const PO: PageObject = {
  name: 'Invoices',
  elements: [
    {
      name: 'amount',
      locators: [{ kind: 'shadowPath', value: ['saral-card', 'input.amount'] }],
      valueType: 'number',
      waits: { before: 'visible', after: 'auto' },
    },
    {
      name: 'reference',
      locators: [
        { kind: 'css', value: '#missing' },
        { kind: 'label', value: 'Reference' },
      ],
      valueType: 'text',
      waits: { before: 'auto', after: 'auto' },
    },
    {
      name: 'kind',
      locators: [{ kind: 'xpath', value: '//select[@id="kind"]' }],
      valueType: 'select',
      waits: { before: 'auto', after: 'auto' },
    },
    {
      name: 'paid',
      locators: [{ kind: 'js', value: 'return root.getElementById("paid");' }],
      valueType: 'checkbox',
      waits: { before: 'auto', after: 'auto' },
    },
    {
      name: 'help',
      locators: [{ kind: 'id', value: 'help' }],
      valueType: 'text',
      waits: { before: 'auto', after: 'auto' },
    },
  ],
  tables: [
    {
      name: 'invoices',
      locators: [{ kind: 'id', value: 'inv' }],
      row: 'tbody tr',
      header: 'thead th',
      cell: 'td, th',
      columns: [],
      next: '#next',
    },
  ],
};
const FRAME_PO: PageObject = {
  name: 'Note',
  frame: 'srcdoc',
  elements: [
    {
      name: 'note',
      locators: [{ kind: 'label', value: 'Note' }],
      valueType: 'text',
      waits: { before: 'auto', after: 'auto' },
    },
  ],
  tables: [],
};

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  page = await (await browser.newContext()).newPage();
});

async function run(pageKind: object, steps: unknown[]) {
  const root = await mkdtemp(join(tmpdir(), 'saral-rows-'));
  await saveFile(root, 'pageobjects/billing/Invoices.po.yaml', 'pageObject', PO);
  await saveFile(root, 'pageobjects/Note.po.yaml', 'pageObject', FRAME_PO);
  const test = TestCaseSchema.parse({
    id: 't_rows',
    name: 'Rows',
    steps: [{ id: 's_pc', type: 'ui.pageContext', connection: 'Fixture', page: pageKind, steps }],
  });
  return runTestCase(test, {
    registry: builtinRegistry(),
    projectRoot: root,
    secrets: new MemorySecretStore(),
    browser: { connection: 'Fixture', browser: { context: page.context(), page } },
    openMetadata: async () =>
      ({
        field: async () => null,
        layout: async () => ({ sections: [] }),
      }) as unknown as MetadataService,
    retryDelayMs: 1,
  });
}
const outputs = async (r: Awaited<ReturnType<typeof run>>) => {
  const all = flattenResults(r.steps).slice(1);
  for (const s of all)
    if (s.status !== 'passed') throw new Error(`${s.id}: ${JSON.stringify(s.error ?? s.status)}`);
  return all.map((s) => s.output);
};
const list = { kind: 'sfListView', object: 'Lead' };

describe('Row Scope', () => {
  it('finds list view rows by column values (scrolling for more), acts on cells and row actions', async () => {
    await page.setContent(LIST);
    const r = await run({ kind: 'pageObject' }, [
      {
        id: 's_1',
        type: 'ui.action',
        target: list,
        interaction: 'read',
        row: { where: [{ column: 'Name', value: 'Person 3' }], cell: 'Company' },
      },
      {
        id: 's_2',
        type: 'ui.action',
        target: list,
        interaction: 'assert',
        row: { where: [{ column: 'Lead Status', value: 'Closed' }], cell: 'Name' },
        assertion: { op: 'equals', expected: 'Person 28' },
      },
      {
        id: 's_3',
        type: 'ui.action',
        target: list,
        interaction: 'rowAction',
        menuItem: 'Delete',
        row: {
          where: [
            { column: 'Name', value: 'Person 2' },
            { column: 'Company', value: 'Acme' },
          ],
        },
      },
      {
        id: 's_4',
        type: 'ui.action',
        target: list,
        interaction: 'read',
        row: { index: '{1+1}', cell: 'Name' },
      },
      {
        id: 's_5',
        type: 'ui.action',
        target: list,
        interaction: 'assertTable',
        attribute: 'heading',
        assertion: { op: 'equals', expected: 'All Open Leads' },
      },
      {
        id: 's_6',
        type: 'ui.action',
        target: list,
        interaction: 'assertTable',
        attribute: 'columnVisible',
        column: 'Lead Status',
      },
    ]);
    expect(await outputs(r)).toEqual([
      'Globex',
      'Person 28',
      2,
      'Person 2',
      'All Open Leads',
      'true',
    ]);
    expect(await page.locator('#picked').textContent()).toBe('Delete Person 2');
  });

  it('fails with the rows it saw when no row matches and paging is off', async () => {
    await page.setContent(LIST);
    const r = await run({ kind: 'pageObject' }, [
      {
        id: 's_1',
        type: 'ui.action',
        target: list,
        interaction: 'read',
        row: { where: [{ column: 'Name', value: 'Person 28' }], paginate: false },
        waits: { timeoutMs: 4000 },
      },
    ]);
    const s = flattenResults(r.steps)[1];
    expect(s?.status).toBe('failed');
    expect(JSON.stringify(s?.error)).toMatch(
      /No row where Name equals .{1,3}Person 28.{1,3} in Lead list view \(10 rows: /,
    );
  });

  it('works on a related list shown as tiles', async () => {
    await page.setContent(RELATED);
    const target = { kind: 'sfRelatedList', object: 'Account', relationship: 'Contacts' };
    const r = await run({ kind: 'pageObject' }, [
      {
        id: 's_1',
        type: 'ui.action',
        target,
        interaction: 'read',
        row: { where: [{ column: 'Title', value: 'CTO' }], cell: 'Contact Name' },
      },
      {
        id: 's_2',
        type: 'ui.action',
        target,
        interaction: 'read',
        row: { where: [{ column: 'Name', value: 'Ann Lee' }], cell: 'Email' },
      },
      {
        id: 's_3',
        type: 'ui.action',
        target,
        interaction: 'rowAction',
        menuItem: 'x',
        row: { index: '2' },
        waits: { timeoutMs: 3000 },
        options: { continueOnFail: true },
      },
      {
        id: 's_4',
        type: 'ui.action',
        target,
        interaction: 'assertTable',
        attribute: 'column',
        column: 'Title',
        assertion: { op: 'equals', expected: 'CEO;CTO' },
      },
      {
        id: 's_5',
        type: 'ui.action',
        target,
        interaction: 'assertTable',
        attribute: 'rowCount',
        assertion: { op: 'equals', expected: '2' },
      },
    ]);
    const all = flattenResults(r.steps).slice(1);
    expect(all.map((s) => s.output).slice(0, 2)).toEqual(['Bob Ray', 'ann@example.com']);
    // The tile menu opened (our markup has no menu items, so the pick fails).
    expect(await page.locator('#picked').textContent()).toBe('menu Bob Ray');
    expect(all[2]?.status).toBe('failed');
    expect(all.slice(3).map((s) => s.status)).toEqual(['passed', 'passed']);
  });
});

describe('Page objects', () => {
  const po = (element: string) => ({
    kind: 'poField',
    pageObject: { path: 'pageobjects/billing/Invoices.po.yaml', element },
  });
  it('sets and reads elements by every locator kind, through shadow roots, and pages a table', async () => {
    await page.setContent(EXTERNAL);
    const r = await run(
      { kind: 'pageObject', pageObject: { path: 'pageobjects/billing/Invoices.po.yaml' } },
      [
        {
          id: 's_1',
          type: 'ui.action',
          target: po('amount'),
          interaction: 'set',
          value: { type: 'number', expr: '125' },
        },
        { id: 's_2', type: 'ui.action', target: po('amount'), interaction: 'read' },
        {
          id: 's_3',
          type: 'ui.action',
          target: po('reference'),
          interaction: 'set',
          value: { type: 'text', expr: 'R-1' },
        },
        {
          id: 's_4',
          type: 'ui.action',
          target: po('kind'),
          interaction: 'set',
          value: { type: 'text', expr: 'Rush' },
        },
        {
          id: 's_5',
          type: 'ui.action',
          target: po('paid'),
          interaction: 'set',
          value: { type: 'boolean', expr: 'true' },
        },
        {
          id: 's_6',
          type: 'ui.action',
          target: po('paid'),
          interaction: 'assert',
          assertion: { op: 'equals', expected: 'true' },
        },
        {
          id: 's_7',
          type: 'ui.action',
          target: po('help'),
          interaction: 'readAttribute',
          attribute: 'tooltip',
        },
        {
          id: 's_8',
          type: 'ui.action',
          target: po('invoices'),
          interaction: 'read',
          row: { where: [{ column: 'Number', value: 'INV-8' }], cell: 'Amount' },
        },
      ],
    );
    expect(await outputs(r)).toEqual([
      '125',
      '125',
      'R-1',
      'Rush',
      'true',
      'true',
      'Shown when paid',
      '80',
    ]);
    expect(await page.locator('#kind').inputValue()).toBe('Rush');
  });

  it('resolves an element inside the page object frame', async () => {
    await page.setContent(EXTERNAL);
    const target = {
      kind: 'poField',
      pageObject: { path: 'pageobjects/Note.po.yaml', element: 'note' },
    };
    const r = await run({ kind: 'pageObject', pageObject: { path: 'pageobjects/Note.po.yaml' } }, [
      {
        id: 's_1',
        type: 'ui.action',
        target,
        interaction: 'set',
        value: { type: 'text', expr: 'hello' },
      },
      { id: 's_2', type: 'ui.action', target, interaction: 'read' },
    ]);
    expect(await outputs(r)).toEqual(['hello', 'hello']);
  });

  it('names the locators it tried when none matches', async () => {
    await page.setContent('<p>empty</p>');
    const r = await run({ kind: 'pageObject' }, [
      {
        id: 's_1',
        type: 'ui.action',
        target: po('reference'),
        interaction: 'read',
        waits: { timeoutMs: 1500 },
      },
    ]);
    expect(JSON.stringify(flattenResults(r.steps)[1]?.error)).toMatch(
      /Invoices\.reference.*css: #missing → 0; 2\. label: Reference → 0/,
    );
  });
});
