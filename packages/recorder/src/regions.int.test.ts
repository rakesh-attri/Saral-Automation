import type { FieldMeta, LayoutMeta } from '@saral/model';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RECORD_PAGE } from '../../locators/src/recordPage.html';
import {
  attachRecorder,
  interpret,
  quickOffer,
  recordViaMenu,
  type InterpreterMetadata,
  type RawCapture,
} from './index';

const ORIGIN = 'https://regions.lightning.test';
const URL = `${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/view`;

const f = (apiName: string, label: string): FieldMeta => ({
  apiName,
  label,
  dataType: 'String',
  length: null,
  precision: null,
  scale: null,
  required: false,
  createable: true,
  updateable: true,
  calculated: false,
  custom: false,
  nameField: apiName === 'Name',
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
});
const FIELDS: Record<string, FieldMeta> = {
  Name: f('Name', 'Full Name'),
  Company: f('Company', 'Company'),
  Title: f('Title', 'Title'),
};
const compact: LayoutMeta = {
  object: 'Lead',
  recordTypeId: '012000000000000AAA',
  mode: 'View',
  layoutId: null,
  sections: [
    {
      id: 'c',
      heading: '',
      showHeading: false,
      columns: 1,
      rows: [
        // As the UI API sends it: the compound Name item lists its parts.
        [
          {
            label: 'Name',
            fields: ['Salutation', 'FirstName', 'LastName'],
            required: false,
            editable: false,
          },
        ],
        [{ label: 'Company', fields: ['Company'], required: false, editable: false }],
        [{ label: 'Title', fields: ['Title'], required: false, editable: false }],
      ],
    },
  ],
};
const md: InterpreterMetadata = {
  field: async (_o, name) => FIELDS[name] ?? null,
  layout: async () => compact,
  compactLayout: async () => compact,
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
  await context.route(`${ORIGIN}/**`, (r) =>
    r.fulfill({ contentType: 'text/html', body: RECORD_PAGE }),
  );
  captures = [];
  await attachRecorder(context, (c) => {
    captures.push(c);
  });
  page = await context.newPage();
  await page.goto(URL);
});

const next = async () => {
  await expect.poll(() => captures.length).toBeGreaterThan(0);
  const c = captures.shift();
  if (!c) throw new Error('no capture');
  return c;
};

describe('record page regions in the Saral Recorder (M12a-5)', () => {
  it('Assert value… on the header title: the compact layout title field, current value, Quick add', async () => {
    await recordViaMenu(page.getByText('Ada Lovelace'), 'addAssertion');
    const c = await next();
    expect(c.region).toEqual({ kind: 'header', label: null, value: 'Ada Lovelace' });
    const d = await interpret(c, { metadata: md });
    expect(d.target).toEqual({
      kind: 'sfField',
      object: 'Lead',
      field: 'Name',
      section: null,
      area: 'header',
    });
    expect(d.interaction).toBe('assert');
    expect(d.value).toBe('Ada Lovelace');
    const offer = quickOffer(d, 'q1');
    expect(offer).toMatchObject({
      title: 'Lead header · Full Name',
      interactions: ['assert', 'click'],
      interaction: 'assert',
      current: 'Ada Lovelace',
    });
  });

  it('a Highlights field by its label, with its current value', async () => {
    await recordViaMenu(page.locator('#hcompany'), 'addAssertion');
    const d = await interpret(await next(), { metadata: md });
    expect(d.target).toMatchObject({ kind: 'sfField', field: 'Company', area: 'highlights' });
    expect(d.interaction).toBe('assert');
    expect(d.value).toBe('Analytical Engines');
  });

  it('Path: Click a stage, Assert value… the current stage', async () => {
    await recordViaMenu(page.getByRole('option', { name: 'Closed' }), 'clickElement');
    const click = await interpret(await next(), { metadata: md });
    expect(click.target).toEqual({ kind: 'sfPath', object: 'Lead', stage: 'Closed' });
    expect(click.interaction).toBe('click');
    await recordViaMenu(page.getByRole('option', { name: 'New' }), 'addAssertion');
    const check = await interpret(await next(), { metadata: md });
    expect(check.target).toEqual({ kind: 'sfPath', object: 'Lead' });
    expect(check.value).toBe('Working');
    expect(quickOffer(check, 'q2')?.title).toBe('Lead path · current stage');
  });

  // Open in Recorder: no Quick add popover in the way of the next element.
  it('record actions by API name, record tabs, related list headers', async () => {
    await recordViaMenu(page.getByRole('button', { name: 'New Case' }), 'addStep');
    expect((await interpret(await next(), { metadata: md })).target).toEqual({
      kind: 'sfAction',
      object: 'Lead',
      name: 'Global.NewCase',
    });
    await recordViaMenu(page.getByRole('button', { name: 'Submit for Approval' }), 'addStep');
    expect((await interpret(await next(), { metadata: md })).target).toMatchObject({
      kind: 'sfAction',
      name: 'Submit',
    });
    await recordViaMenu(page.getByRole('tab', { name: 'Details' }), 'addStep');
    expect((await interpret(await next(), { metadata: md })).target).toEqual({
      kind: 'sfTab',
      name: 'Details',
    });
    await recordViaMenu(page.getByText('Campaign History', { exact: true }), 'addStep');
    const rl = await interpret(await next(), { metadata: md });
    expect(rl.target).toEqual({
      kind: 'sfRelatedList',
      object: 'Lead',
      relationship: 'CampaignMembers',
    });
    expect(rl.row).toBeNull();
  });
});
