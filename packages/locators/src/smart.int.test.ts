import type { PageContext } from '@saral/model';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONTROLS_PAGE } from './controls.html';
import { LocatorNotFoundError, countSmart, resolve } from './index';

const pc: PageContext = { kind: 'sfList', object: 'Lead', recordType: null };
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
  // The record modal and dialogs are not part of these checks.
  await page
    .locator('section[role="dialog"], div[role="dialog"]')
    .evaluateAll((els) => els.forEach((e) => e.remove()));
});

describe('Smart locators (M12a-5)', () => {
  it('the primary locator finds the element inside its custom component', async () => {
    const r = await resolve(
      {
        kind: 'smart',
        name: 'Task Board card · Add',
        locators: [{ kind: 'role', role: 'button', name: 'Add' }],
        within: { kind: 'component', label: 'c-task-board' },
      },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    expect(r).toMatchObject({ strategy: 'smartLocator', matchedIndex: 0 });
    await r.locator.click();
    expect(await page.evaluate(() => (window as unknown as { added?: number }).added)).toBe(1);
  });

  it('when the primary fails, a fallback heals the step and is reported', async () => {
    const r = await resolve(
      {
        kind: 'smart',
        name: 'Task Board card · Note',
        locators: [
          { kind: 'attr', name: 'data-id', value: 'gone' },
          { kind: 'label', value: 'Note' },
        ],
        within: { kind: 'card', label: 'Task Board' },
      },
      pc,
      page,
      { timeoutMs: 2000 },
    );
    expect(r).toMatchObject({ matchedIndex: 1, matched: 'label "Note"' });
    await r.locator.fill('Call back');
    expect(await r.locator.inputValue()).toBe('Call back');
  });

  it('counts matches per locator (uniqueness check) and fails with them', async () => {
    const counts = await countSmart(page, undefined, [
      { kind: 'role', role: 'button', name: 'New' },
      { kind: 'text', value: 'Contacts' },
    ]);
    expect(counts).toEqual([2, 1]);
    await expect(
      resolve(
        { kind: 'smart', name: 'New', locators: [{ kind: 'role', role: 'button', name: 'New' }] },
        pc,
        page,
        { timeoutMs: 500 },
      ),
    ).rejects.toThrow(/role button "New": 2 matches/);
    await expect(
      resolve({ kind: 'smart', name: 'x', locators: [{ kind: 'text', value: 'Nope' }] }, pc, page, {
        timeoutMs: 300,
      }),
    ).rejects.toBeInstanceOf(LocatorNotFoundError);
  });
});
