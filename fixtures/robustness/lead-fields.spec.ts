import { expect, test } from '@playwright/test';
import { connectionFromEnv } from '../../e2e/env';
import {
  fillAndVerify,
  logStrategies,
  newForm,
  openHarness,
  save,
  verifyRecord,
} from '../../e2e/sfForm';

/**
 * Layout-robustness suite (spec §10): sets core Lead fields by semantic reference only — no
 * selectors, no section names — saves, verifies via the API, deletes. Must keep passing after the
 * manual layout changes listed in README.md.
 */
const conn = connectionFromEnv();
const FIELDS = [
  'LastName',
  'Company',
  'Status',
  'Email',
  'Phone',
  'Rating',
  'Industry',
  'AnnualRevenue',
  'Description',
  'SICCode__c',
];

test('robustness: set core Lead fields on New Lead', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(240_000);

  const h = await openHarness(conn);
  let id: string | null = null;
  try {
    // Classic app: Lead uses the org-default page layout (the Sales app has a Dynamic Forms page).
    const ctx = await newForm(h, 'Lead', 'classic');
    const meta = await h.service.getObject('Lead');
    const fields = FIELDS.map((n) => {
      const f = meta.fields.find((x) => x.apiName === n);
      if (!f) throw new Error(`Lead.${n} missing from metadata`);
      return f;
    });
    const { rows } = await fillAndVerify(h, 'Lead', ctx, fields, { tag: 'Robust' });
    logStrategies('Robustness Lead', rows);
    expect(rows.map((r) => r.field)).toEqual(FIELDS);
    id = await save(h, ctx);
    await verifyRecord(h, 'Lead', id, rows);
  } finally {
    if (id) await h.api.sobject('Lead').destroy(id);
    await h.close();
  }
});
