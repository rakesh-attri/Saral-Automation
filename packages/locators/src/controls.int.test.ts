import type { PageContext } from '@saral/model';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONTROLS_PAGE } from './controls.html';
import { LocatorNotFoundError, resolve } from './index';

const pc: PageContext = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null };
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
  await page.setContent(CONTROLS_PAGE);
});
const win = <T>(key: string) => page.evaluate((k) => (window as never)[k] as T, key);

describe('Salesforce controls (M12a-5)', () => {
  it('the error dialog and toast close buttons, the modal close by its title', async () => {
    const err = await resolve(
      {
        kind: 'sfControl',
        role: 'button',
        name: 'Close error dialog',
        within: { kind: 'errorDialog' },
      },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    expect(err.strategy).toBe('controlRole');
    await err.locator.click();
    expect(await page.getByRole('dialog', { name: 'We hit a snag.' }).count()).toBe(0);

    const toast = await resolve(
      { kind: 'sfControl', role: 'button', name: 'Close', within: { kind: 'toast' } },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    await toast.locator.click();
    expect(await page.locator('.forceToastMessage').count()).toBe(0);

    const modal = await resolve(
      {
        kind: 'sfControl',
        role: 'button',
        name: 'Cancel and close',
        within: { kind: 'modal', label: 'New Lead' },
      },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    await modal.locator.click();
    expect(await win<boolean>('closedModal')).toBe(true);
  });

  it('the same button label in two cards: the card title tells them apart', async () => {
    // Close the modal first: it is the active scope while open.
    await page.locator('section[role="dialog"]').evaluate((e) => e.remove());
    const pick = (label: string) =>
      resolve(
        { kind: 'sfControl', role: 'button', name: 'New', within: { kind: 'card', label } },
        pc,
        page,
        { timeoutMs: 2000 },
      );
    await (await pick('Opportunities')).locator.click();
    expect(await win<string>('newIn')).toBe('Opportunities');
    // Without the card: two matches, never a guess.
    await expect(
      resolve({ kind: 'sfControl', role: 'button', name: 'New' }, pc, page, { timeoutMs: 600 }),
    ).rejects.toBeInstanceOf(LocatorNotFoundError);
  });

  it('an input in a form section by its label', async () => {
    await page.locator('section[role="dialog"]').evaluate((e) => e.remove());
    const city = await resolve(
      {
        kind: 'sfControl',
        role: 'textbox',
        name: 'City',
        within: { kind: 'section', label: 'Address Information' },
      },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    await city.locator.fill('Pune');
    expect(await page.locator('#city').inputValue()).toBe('Pune');
  });
});
