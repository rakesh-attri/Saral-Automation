import type { LayoutMeta, PageContext } from '@saral/model';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RECORD_PAGE } from './recordPage.html';
import {
  LocatorNotFoundError,
  fieldHandle,
  readRegionValue,
  resolve,
  type MetadataSource,
} from './index';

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
        [{ label: 'Name', fields: ['Name'], required: false, editable: false }],
        [{ label: 'Company', fields: ['Company'], required: false, editable: false }],
        [{ label: 'Title', fields: ['Title'], required: false, editable: false }],
      ],
    },
  ],
};
const md: MetadataSource = {
  field: async () => null,
  layout: async () => compact,
  compactLayout: async () => compact,
};
const pc: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'view', recordType: null };

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});
beforeEach(async () => {
  if (page && !page.isClosed()) await page.close();
  page = await browser.newPage();
  await page.setContent(RECORD_PAGE);
});

describe('record page regions (M12a-5)', () => {
  it('Record header title and Highlights fields resolve by role and label, and read their values', async () => {
    const header = await resolve(
      { kind: 'sfField', object: 'Lead', field: 'Name', section: null, area: 'header' },
      pc,
      page,
      { metadata: md, timeoutMs: 2000 },
    );
    expect(header.strategy).toBe('recordHeader');
    expect(await readRegionValue(header.locator)).toBe('Ada Lovelace');

    const company = await resolve(
      { kind: 'sfField', object: 'Lead', field: 'Company', section: null, area: 'highlights' },
      pc,
      page,
      { metadata: md, timeoutMs: 2000 },
    );
    expect(company.strategy).toBe('highlightsLabel');
    expect(company.label).toBe('Company');
    // The value without the label that sits in the item's shadow root.
    expect(await readRegionValue(company.locator)).toBe('Analytical Engines');
  });

  it('B08: fieldHandle reads a text-field header title (Account Name) and highlights values', async () => {
    // As on an Account: the title is a lightning-formatted-text whose shadow root holds only text.
    // A fresh page: the custom elements of the first content stay defined in the old one.
    await page.close();
    page = await browser.newPage();
    await page.setContent(
      RECORD_PAGE.replace(
        '<lightning-formatted-name slot="primaryField" data-value="Ada Lovelace"></lightning-formatted-name>',
        '<lightning-formatted-text slot="primaryField"></lightning-formatted-text>',
      ).replace(
        '</script>',
        `customElements.define('lightning-formatted-text', class extends HTMLElement {
          connectedCallback() {
            if (!this.shadowRoot) this.attachShadow({ mode: 'open' }).textContent = 'Café Ünïcode 🚀';
          }
        });</script>`,
      ),
    );
    const header = await fieldHandle(
      { kind: 'sfField', object: 'Lead', field: 'Name', section: null, area: 'header' },
      pc,
      page,
      { metadata: md, timeoutMs: 2000, actionTimeoutMs: 2000 },
    );
    expect(await header.read()).toBe('Café Ünïcode 🚀');
    const company = await fieldHandle(
      { kind: 'sfField', object: 'Lead', field: 'Company', section: null, area: 'highlights' },
      pc,
      page,
      { metadata: md, timeoutMs: 2000, actionTimeoutMs: 2000 },
    );
    expect(await company.read()).toBe('Analytical Engines');
  });

  it('a highlights field missing from the panel fails with the strategies tried', async () => {
    await expect(
      resolve(
        { kind: 'sfField', object: 'Lead', field: 'Email', section: null, area: 'highlights' },
        pc,
        page,
        { metadata: md, timeoutMs: 600 },
      ),
    ).rejects.toBeInstanceOf(LocatorNotFoundError);
  });

  it('Path stage: the current stage, or a stage by name to click', async () => {
    const current = await resolve({ kind: 'sfPath', object: 'Lead' }, pc, page, {
      timeoutMs: 2000,
    });
    expect(current.strategy).toBe('pathStage');
    expect(await readRegionValue(current.locator)).toBe('Working');
    const closed = await resolve({ kind: 'sfPath', object: 'Lead', stage: 'Closed' }, pc, page, {
      timeoutMs: 2000,
    });
    await closed.locator.click();
    expect(await page.evaluate(() => (window as unknown as { stage?: string }).stage)).toBe(
      'Closed',
    );
  });

  it('record actions by API name, tabs by label, a related list by its relationship', async () => {
    const action = await resolve(
      { kind: 'sfAction', object: 'Lead', name: 'Global.NewCase' },
      pc,
      page,
      {
        timeoutMs: 2000,
      },
    );
    expect(await action.locator.innerText()).toBe('New Case');
    const tab = await resolve({ kind: 'sfTab', name: 'Details' }, pc, page, { timeoutMs: 2000 });
    await tab.locator.click();
    expect(await page.evaluate(() => (window as unknown as { tab?: string }).tab)).toBe('Details');
    const rl = await resolve(
      { kind: 'sfRelatedList', object: 'Lead', relationship: 'CampaignMembers' },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    expect(rl.strategy).toBe('relatedListHeader');
    expect(await readRegionValue(rl.locator)).toBe('Campaign History (0)');
  });
});
