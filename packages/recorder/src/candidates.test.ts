import { describe, expect, it } from 'vitest';
import { RawCaptureSchema } from './capture';
import { poCandidates, poElementName, rowDraft, xpathLiteral } from './candidates';

const cap = (over: Record<string, unknown>) =>
  RawCaptureSchema.parse({
    action: 'addStep',
    url: 'https://x.my.salesforce.com/apex/Invoices',
    frameUrl: 'https://x.my.salesforce.com/apex/Invoices',
    tag: 'input',
    attrs: {},
    text: '',
    path: [],
    hosts: [],
    selectionName: null,
    fieldName: null,
    label: null,
    subField: null,
    value: null,
    button: null,
    relatedList: null,
    modal: null,
    inTableRow: false,
    ...over,
  });

describe('page-object candidates', () => {
  it('ranks id, label, CSS, XPath, JS and skips generated ids', () => {
    const c = cap({ attrs: { id: 'invRef', name: 'ref' }, label: 'Reference' });
    expect(poCandidates(c)).toEqual([
      { kind: 'id', value: 'invRef' },
      { kind: 'label', value: 'Reference' },
      { kind: 'css', value: 'input#invRef' },
      { kind: 'xpath', value: '//input[@id="invRef"]' },
      { kind: 'js', value: 'return root.querySelector("input#invRef");' },
    ]);
    expect(poCandidates(cap({ attrs: { id: 'input-123', name: 'ref' } }))[0]).toEqual({
      kind: 'css',
      value: 'input[name="ref"]',
    });
    expect(poElementName(c)).toBe('reference');
  });

  it('reaches into a custom component with a shadow path', () => {
    const c = cap({
      attrs: { 'aria-label': 'Amount' },
      path: [
        { tag: 'input', attrs: { 'aria-label': 'Amount' } },
        { tag: 'div', attrs: {} },
        { tag: 'c-saral-card', attrs: { 'data-id': 'card' } },
        { tag: 'lightning-card', attrs: {} },
      ],
      hosts: ['c-saral-card', 'lightning-card'],
    });
    expect(poCandidates(c).slice(0, 2)).toEqual([
      { kind: 'shadowPath', value: ['c-saral-card[data-id="card"]', 'input[aria-label="Amount"]'] },
      { kind: 'css', value: 'input[aria-label="Amount"]' },
    ]);
  });
});

describe('Row Scope drafts', () => {
  const row = {
    columns: ['Row Number', '', 'Name', 'Company', 'Action'],
    cells: ['1', '', 'Ann Lee', 'Acme', 'Show Actions'],
    column: 3,
    tiles: false,
  };
  it('list view rows: where on the name column, cell = clicked column', () => {
    const c = cap({
      url: 'https://x.lightning.force.com/lightning/o/Lead/list?filterName=AllOpenLeads',
      row,
    });
    expect(rowDraft(c, { kind: 'sfList', object: 'Lead' }, c.url)).toEqual({
      target: { kind: 'sfListView', object: 'Lead' },
      row: {
        where: [{ column: 'Name', op: 'equals', value: 'Ann Lee' }],
        paginate: true,
        cell: 'Company',
      },
    });
  });
  it('related lists by relationship, on the record page or View All', () => {
    const c = cap({
      url: 'https://x/lightning/r/Account/001000000000001AAA/view',
      relatedList: { title: 'Contacts', relationship: 'Contacts' },
      row: { ...row, column: 4 },
    });
    expect(rowDraft(c, { kind: 'sfRecord', object: 'Account' }, c.url)?.target).toEqual({
      kind: 'sfRelatedList',
      object: 'Account',
      relationship: 'Contacts',
    });
    expect(rowDraft(c, { kind: 'sfRecord', object: 'Account' }, c.url)?.row.cell).toBeUndefined();
    const all = 'https://x/lightning/r/Account/001000000000001AAA/related/Contacts/view';
    expect(rowDraft(cap({ url: all, row }), { kind: 'sfApp' }, all)?.target).toEqual({
      kind: 'sfRelatedList',
      object: 'Account',
      relationship: 'Contacts',
    });
    expect(rowDraft(cap({ row: null }), { kind: 'sfList', object: 'Lead' }, all)).toBeNull();
  });
});

describe('xpathLiteral (M12a-3)', () => {
  it('quotes text with no, double, single and mixed quotes as valid XPath', () => {
    expect(xpathLiteral('Leads')).toBe('"Leads"');
    expect(xpathLiteral('Lead "rakesh" was created.')).toBe(`'Lead "rakesh" was created.'`);
    expect(xpathLiteral("it's")).toBe(`"it's"`);
    expect(xpathLiteral(`a "b" it's`)).toBe(`concat("a ", '"', "b", '"', " it's")`);
  });
  it('a toast text with double quotes gives an XPath the browser accepts', () => {
    const c = poCandidates(
      cap({ tag: 'span', text: 'Lead "rakesh" was created.', path: [{ tag: 'span', attrs: {} }] }),
    );
    const x = c.find((l) => l.kind === 'xpath');
    expect(x?.value).toBe(`//span[normalize-space()='Lead "rakesh" was created.']`);
  });
});

describe('navObject (M12a-3)', () => {
  it('reads the object of an app navigation bar link', async () => {
    const { navObject } = await import('./interpret');
    expect(navObject('/lightning/o/Lead/home')).toBe('Lead');
    expect(
      navObject('https://x.lightning.force.com/lightning/o/Invoice__c/list?filterName=Recent'),
    ).toBe('Invoice__c');
    expect(navObject('/lightning/page/home')).toBeNull();
  });
});
