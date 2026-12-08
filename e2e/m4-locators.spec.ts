import { expect, test } from '@playwright/test';
import type { PageContext } from '@saral/model';
import { connectionFromEnv } from './env';
import {
  fillAndVerify,
  layoutFields,
  logStrategies,
  openHarness,
  save,
  verifyRecord,
  type Harness,
} from './sfForm';

/**
 * M4: resolve every field on New Lead / New Project__c through the locator engine, set and read it
 * back with the type adapters, save, verify through the API, delete. Logs the winning strategy.
 */
const conn = connectionFromEnv();
test.describe.configure({ mode: 'serial', timeout: 300_000 });

let h: Harness;
const created: [string, string][] = [];
test.beforeAll(async () => {
  if (typeof conn === 'string') return;
  h = await openHarness(conn);
});
test.afterAll(async () => {
  if (!h) return;
  for (const [obj, id] of created.reverse())
    await h.api
      .sobject(obj)
      .destroy(id)
      .catch((e: unknown) => console.warn(`cleanup ${obj} ${id}: ${String(e)}`));
  await h.close();
});
test.beforeEach(() => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
});

async function newForm(object: string): Promise<PageContext> {
  await h.browser.page.goto(new URL(`/lightning/o/${object}/new`, h.browser.page.url()).toString());
  await h.browser.page.locator('.uiModal.open input').first().waitFor({ timeout: 60_000 });
  return { kind: 'sfRecord', object, mode: 'new', recordType: null };
}

test('Lead New: set and read back every field type on the layout', async () => {
  const ctx = await newForm('Lead');
  const fields = await layoutFields(h.service, 'Lead', 'Create');
  const { rows } = await fillAndVerify(h, 'Lead', ctx, fields, { tag: 'M4' });
  logStrategies('Lead New', rows);
  expect(new Set(rows.map((r) => r.adapter))).toEqual(new Set(['text', 'picklist', 'number']));
  const id = await save(h, ctx);
  created.push(['Lead', id]);
  await verifyRecord(h, 'Lead', id, rows);
});

test('Project__c New: set and read back every field type on the layout', async () => {
  const acc = await h.api.sobject('Account').create({ Name: `M4 Lookup Target ${Date.now()}` });
  if (!acc.success) throw new Error('Account create failed');
  created.push(['Account', acc.id]);
  const name = ((await h.api.sobject('Account').retrieve(acc.id)) as unknown as { Name: string })
    .Name;

  const ctx = await newForm('Project__c');
  const fields = await layoutFields(h.service, 'Project__c', 'Create');
  const { rows } = await fillAndVerify(h, 'Project__c', ctx, fields, {
    tag: 'M4',
    lookupName: name,
  });
  logStrategies('Project__c New', rows);
  expect(new Set(rows.map((r) => r.adapter))).toEqual(
    new Set(['text', 'picklist', 'date', 'lookup', 'checkbox']),
  );
  const id = await save(h, ctx);
  created.push(['Project__c', id]);
  await verifyRecord(h, 'Project__c', id, rows);
});

test('Dynamic Forms Lead page: set and read back fields', async () => {
  const pages = (await h.service.components('flexipage')).filter(
    (c) => c.subtype === 'RecordPage' && (c.object === 'Lead' || /lead/i.test(c.name)),
  );
  test.skip(
    pages.length === 0,
    'No Lead Lightning record page (Dynamic Forms) in the org — activate one to run this leg',
  );

  const lead = await h.api.sobject('Lead').create({ LastName: 'M4 Dynamic', Company: 'M4 Co' });
  if (!lead.success) throw new Error('Lead create failed');
  created.push(['Lead', lead.id]);
  const page = h.browser.page;
  await page.goto(new URL(`/lightning/r/Lead/${lead.id}/view`, page.url()).toString());
  // Dynamic Forms renders field sections on the record page; inline-edit puts every field in edit mode.
  await page
    .locator('[data-target-selection-name^="sfdc:RecordField.Lead."]')
    .first()
    .waitFor({ timeout: 60_000 });
  await page.locator('button[title^="Edit "]').first().click();
  const ctx: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'edit', recordType: null };
  const fields = (await layoutFields(h.service, 'Lead', 'Edit')).filter((f) =>
    [
      'Phone',
      'Title',
      'Email',
      'Website',
      'Rating',
      'Industry',
      'AnnualRevenue',
      'Description',
    ].includes(f.apiName),
  );
  const { rows } = await fillAndVerify(h, 'Lead', ctx, fields, { tag: 'M4 DF' });
  logStrategies('Lead Dynamic Forms', rows);
  await page
    .locator('button[name="inlineEditSaveButton"], button:has-text("Save")')
    .first()
    .click();
  await page.waitForTimeout(3000);
  await verifyRecord(h, 'Lead', lead.id, rows);
});
