import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONTROLS_PAGE } from '../../locators/src/controls.html';
import {
  attachRecorder,
  interpret,
  quickOffer,
  recordViaMenu,
  type InterpreterMetadata,
  type RawCapture,
} from './index';

const ORIGIN = 'https://controls.lightning.test';
const md: InterpreterMetadata = {
  field: async () => null,
  layout: async () => ({ object: 'Lead', mode: 'Create', recordTypeId: '', sections: [] }) as never,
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
    r.fulfill({ contentType: 'text/html', body: CONTROLS_PAGE }),
  );
  captures = [];
  await attachRecorder(context, (c) => {
    captures.push(c);
  });
  page = await context.newPage();
  await page.goto(`${ORIGIN}/lightning/o/Lead/new`);
});

const next = async () => {
  await expect.poll(() => captures.length).toBeGreaterThan(0);
  const c = captures.shift();
  if (!c) throw new Error('no capture');
  return c;
};

describe('Salesforce controls in the Saral Recorder (M12a-5)', () => {
  it('Assert value… on the error dialog carries its text; Click on its close is a control in it', async () => {
    await recordViaMenu(page.getByText('We hit a snag.'), 'addAssertion');
    const a = await interpret(await next(), { metadata: md });
    // The dialog's error list (the check text), without its heading.
    expect(a.pageError).toBe('Review the following fields Company');
    await recordViaMenu(page.getByRole('button', { name: 'Close error dialog' }), 'addStep');
    const close = await interpret(await next(), { metadata: md });
    expect(close.target).toEqual({
      kind: 'sfControl',
      role: 'button',
      name: 'Close error dialog',
      within: { kind: 'errorDialog' },
    });
    expect(close.interaction).toBe('click');
    expect(quickOffer(close, 'q1')?.title).toBe('Error dialog · Close error dialog');
  });

  it('Save in a modal footer stays a button (the footer uses the record actions markup)', async () => {
    await recordViaMenu(page.getByRole('button', { name: 'Save', exact: true }), 'addStep');
    expect((await interpret(await next(), { metadata: md })).target).toEqual({
      kind: 'sfButton',
      object: 'Lead',
      name: 'SaveEdit',
    });
  });

  it("the modal's close button: a control in the dialog named by its title", async () => {
    await recordViaMenu(page.getByRole('button', { name: 'Cancel and close' }), 'addStep');
    expect((await interpret(await next(), { metadata: md })).target).toEqual({
      kind: 'sfControl',
      role: 'button',
      name: 'Cancel and close',
      within: { kind: 'modal', label: 'New Lead' },
    });
  });

  it('B13: Assert value… on text (a heading) offers the text it shows as the expected value', async () => {
    await page
      .locator('section[role="dialog"], div[role="dialog"]')
      .evaluateAll((els) => els.forEach((e) => e.remove()));
    await recordViaMenu(page.getByRole('heading', { name: 'Contacts' }), 'addAssertion');
    const c = await next();
    expect(c.value).toBe('Contacts');
    const d = await interpret(c, { metadata: md, page });
    expect(d.interaction).toBe('assert');
    expect(quickOffer(d, 'q9')).toMatchObject({ interaction: 'assert', current: 'Contacts' });
    await page.keyboard.press('Escape');
    // In a custom component (shadow root) too.
    await recordViaMenu(page.locator('c-task-board').getByRole('heading'), 'addAssertion');
    expect((await next()).value).toBe('Task Board');
  });

  it('card buttons and section inputs; an element of a custom component gets a Smart locator', async () => {
    await page
      .locator('section[role="dialog"], div[role="dialog"]')
      .evaluateAll((els) => els.forEach((e) => e.remove()));
    await recordViaMenu(
      page.locator('article', { hasText: 'Opportunities' }).getByRole('button', { name: 'New' }),
      'addStep',
    );
    expect((await interpret(await next(), { metadata: md })).target).toEqual({
      kind: 'sfControl',
      role: 'button',
      name: 'New',
      within: { kind: 'card', label: 'Opportunities' },
    });
    await recordViaMenu(page.locator('#city'), 'setValue');
    const city = await interpret(await next(), { metadata: md });
    expect(city.target).toEqual({
      kind: 'sfControl',
      role: 'textbox',
      name: 'City',
      within: { kind: 'section', label: 'Address Information' },
    });
    expect(city.interaction).toBe('set');
    expect(quickOffer(city, 'q2')).toMatchObject({
      interactions: ['set', 'assert', 'click'],
      interaction: 'set',
      input: 'text',
    });
    // Close the Quick add popover before the next right-click.
    await page.keyboard.press('Escape');
    await recordViaMenu(
      page.locator('c-task-board').getByRole('button', { name: 'Add' }),
      'addStep',
    );
    const custom = await next();
    expect(custom.customHost).toBe('c-task-board');
    // Tier 3: a Smart locator, each locator checked live for exactly one match.
    const smart = await interpret(custom, { metadata: md, page });
    expect(smart.target).toEqual({
      kind: 'smart',
      name: 'Task Board card · Add',
      locators: [
        { kind: 'role', role: 'button', name: 'Add' },
        { kind: 'text', value: 'Add' },
      ],
      within: { kind: 'card', label: 'Task Board' },
    });
    expect(smart.poName).toBe('addButton');
    expect(smart.poCandidates.length).toBeGreaterThan(0);
    expect(quickOffer(smart, 'q3')).toMatchObject({
      title: 'Task Board card · Add',
      interactions: ['click', 'assert'],
      interaction: 'click',
    });
  });
});
