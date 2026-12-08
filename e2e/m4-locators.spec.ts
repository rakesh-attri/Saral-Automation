import { expect, test } from '@playwright/test';
import type { PageContext } from '@saral/model';
import { fieldHandle, resolve } from '@saral/locators';
import { connectionFromEnv } from './env';
import {
  fillAndVerify,
  newForm,
  openApp,
  openRecord,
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

async function currentUserName(): Promise<string> {
  const id = (await h.api.identity()).user_id;
  return ((await h.api.sobject('User').retrieve(id)) as unknown as { Name: string }).Name;
}

test('Lead New: set and read back every field type on the layout', async () => {
  const ctx = await newForm(h, 'Lead');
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

  const ctx = await newForm(h, 'Project__c');
  const fields = await layoutFields(h.service, 'Project__c', 'Create');
  const { rows } = await fillAndVerify(h, 'Project__c', ctx, fields, {
    tag: 'M4',
    lookups: { Account: name, User: await currentUserName() },
  });
  logStrategies('Project__c New', rows);
  const kinds = new Set(rows.map((r) => r.adapter));
  for (const k of [
    'text',
    'picklist',
    'multipicklist',
    'date',
    'datetime',
    'lookup',
    'checkbox',
    'number',
    'richtext',
  ] as const)
    expect(kinds.has(k), `adapter ${k} exercised`).toBe(true);
  for (const t of ['Phone', 'Email', 'Url', 'Percent', 'Currency', 'Reference'])
    expect(
      rows.some((r) => r.type === t),
      `type ${t} exercised`,
    ).toBe(true);
  expect(rows.filter((r) => r.adapter === 'lookup').map((r) => r.field)).toEqual(
    expect.arrayContaining(['Account__c', 'Manager__c']),
  );
  const id = await save(h, ctx);
  created.push(['Project__c', id]);
  await verifyRecord(h, 'Project__c', id, rows);
});

test('Lead record: change Lead Owner to another active user', async () => {
  const me = (await h.api.identity()).user_id;
  // The second user is set up by hand in the org: newest active System Administrator other than
  // the logged-in user. The test never creates or modifies users.
  const others = await h.api.query<{ Id: string; Name: string }>(
    `SELECT Id, Name FROM User WHERE IsActive = true AND Profile.Name = 'System Administrator'
       AND Id != '${me}' ORDER BY CreatedDate DESC LIMIT 1`,
  );
  const other = others.records[0];
  test.skip(
    !other,
    'No other active System Administrator user in the org; add one by hand to run this test',
  );
  if (!other) return;

  const lead = await h.api.sobject('Lead').create({ LastName: 'M4 Owner', Company: 'M4 Co' });
  if (!lead.success) throw new Error('Lead create failed');
  created.push(['Lead', lead.id]);
  const page = h.browser.page;
  await openApp(h, 'devedapp__Developer_Edition');
  await openRecord(h, 'Lead', lead.id, 'button, [role="button"]');
  const view: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null };

  // Lead Owner is read-only on New/Edit; ownership changes through the Change Owner action,
  // which sits in the record page's overflow menu.
  const action = await resolve({ kind: 'sfButton', name: 'Change Owner' }, view, page, {
    timeoutMs: 30_000,
  });
  console.log(`Change Owner action: ${action.strategy}`);
  await action.locator.click();

  // The owner picker is not a record field, so its control comes from a page-object fallback.
  const owner = await fieldHandle(
    { kind: 'sfField', object: 'Lead', field: 'OwnerId', section: null },
    view,
    page,
    {
      metadata: h.service,
      timeoutMs: 20_000,
      // Container of the "Select New Owner" picker (label + input, later label + pill).
      pageObject: (scope, pg) =>
        scope
          .locator('.slds-form-element, .uiInput')
          .filter({ has: pg.getByText('Select New Owner', { exact: true }) })
          .last(),
    },
  );
  expect(owner.adapter.kind).toBe('lookup');
  await owner.set(other.Name);
  expect(await owner.read()).toBe(other.Name);
  logStrategies('Lead Owner', [
    {
      object: 'Lead',
      field: 'OwnerId',
      type: 'Reference',
      adapter: owner.adapter.kind,
      strategy: owner.resolved.strategy,
      value: other.Name,
      read: other.Name,
    },
  ]);
  const submit = await resolve({ kind: 'sfButton', name: 'Submit' }, view, page, {
    timeoutMs: 10_000,
  });
  await submit.locator.click();
  await expect
    .poll(
      async () =>
        ((await h.api.sobject('Lead').retrieve(lead.id)) as unknown as { OwnerId: string }).OwnerId,
      { timeout: 30_000 },
    )
    .toBe(other.Id);
});

test('Dynamic Forms Lead page (Sales app): set and read back fields', async () => {
  const pages = (await h.service.components('flexipage')).filter(
    (c) => c.subtype === 'RecordPage' && c.name === 'Lead_Dynamic_Forms',
  );
  test.skip(
    pages.length === 0,
    'Lead_Dynamic_Forms is not deployed — run `sf project deploy start -d force-app` in fixtures/sf-dev-org',
  );

  const lead = await h.api.sobject('Lead').create({ LastName: 'M4 Dynamic', Company: 'M4 Co' });
  if (!lead.success) throw new Error('Lead create failed');
  created.push(['Lead', lead.id]);
  const page = h.browser.page;
  // The page is the Sales app default only, so open the record inside that app.
  await openApp(h, 'standard__LightningSales');
  await openRecord(
    h,
    'Lead',
    lead.id,
    '[data-target-selection-name="sfdc:RecordField.Lead.Industry"]',
  );
  // Dynamic Forms: a field's pencil puts every field section into inline edit.
  await page.locator('button[title="Edit Phone"]').first().click();
  const ctx: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'edit', recordType: null };
  const meta = await h.service.getObject('Lead');
  const fields = [
    'Title',
    'Status',
    'Phone',
    'Email',
    'Website',
    'Rating',
    'Industry',
    'AnnualRevenue',
    'LeadSource',
    'Description',
  ].flatMap((n) => meta.fields.filter((f) => f.apiName === n));
  const { rows } = await fillAndVerify(h, 'Lead', ctx, fields, { tag: 'M4 DF' });
  logStrategies('Lead Dynamic Forms', rows);
  expect(rows.some((r) => r.strategy === 'selectionName')).toBe(true);
  const save = await resolve({ kind: 'sfButton', name: 'SaveEdit' }, ctx, page, {
    timeoutMs: 10_000,
  });
  await save.locator.click();
  await save.locator.waitFor({ state: 'detached', timeout: 30_000 });
  await verifyRecord(h, 'Lead', lead.id, rows);
});
