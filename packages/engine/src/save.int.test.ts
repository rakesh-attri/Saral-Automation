import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saveBaseline, waitForSaveOutcome } from './save';
import { trackToasts } from './toasts';

// Fake Lightning pages on a routed origin. Each page's script plays one save outcome after the
// Save button is clicked.
const ID = '00Q000000000001AAA';
const PAGES: Record<string, string> = {
  // Toast first, redirect much later: detection must not wait for the redirect.
  '/lightning/o/Lead/new': `<button id="save">Save</button><script>
    save.onclick = () => {
      setTimeout(() => { document.body.insertAdjacentHTML('beforeend',
        '<div class="slds-notify slds-notify_toast slds-theme_success"><span>Lead "Ann" was created.</span><a href="/lightning/r/Lead/${ID}/view">Ann</a></div>'); }, 200);
    };</script>`,
  // Console-like: header appears in place, URL changes only later (never, here).
  '/lightning/o/Contact/new': `<button id="save">Save</button><script>
    save.onclick = () => setTimeout(() => {
      document.body.innerHTML = '<records-highlights2><h1>Ann</h1></records-highlights2>';
    }, 200);</script>`,
  // Field error that stays.
  '/lightning/o/Account/new': `<div class="slds-form-element"><label class="slds-form-element__label">Account Name</label>
    <input><div class="slds-has-error"><div class="slds-form-element__help" hidden id="h">Complete this field.</div></div></div>
    <button id="save">Save</button><script>save.onclick = () => setTimeout(() => { h.hidden = false; }, 100);</script>`,
  // Page-level error box.
  '/lightning/o/Case/new': `<button id="save">Save</button><div class="pageLevelErrors" hidden id="e">We hit a snag. Review the errors on this page.</div>
    <script>save.onclick = () => setTimeout(() => { e.hidden = false; }, 100);</script>`,
  // Plain redirect.
  '/lightning/o/Task/new': `<button id="save">Save</button><script>
    save.onclick = () => setTimeout(() => { location.href = '/lightning/r/Task/${ID}/view'; }, 200);</script>`,
  [`/lightning/r/Task/${ID}/view`]: `<records-highlights2>Task</records-highlights2>`,
};

let browser: Browser;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
}, 60_000);
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.route('https://sf.test/**', (route) =>
    route.fulfill({
      body: `<html><body>${PAGES[new URL(route.request().url()).pathname] ?? ''}</body></html>`,
      contentType: 'text/html',
    }),
  );
  trackToasts(page);
});
afterEach(async () => {
  await context?.close();
});

async function saveOn(path: string, timeoutMs = 5000) {
  await page.goto(`https://sf.test${path}`);
  const base = await saveBaseline(page);
  await page.click('#save');
  return waitForSaveOutcome(page, base, { mode: 'new', timeoutMs, errorGraceMs: 500 });
}

describe('waitForSaveOutcome', () => {
  it('counts a success toast with its record link, before any redirect', async () => {
    const t0 = Date.now();
    const out = await saveOn('/lightning/o/Lead/new');
    expect(out).toMatchObject({ ok: true, via: 'toast', recordId: ID, object: 'Lead' });
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('counts a record header that appears with no URL change', async () => {
    const out = await saveOn('/lightning/o/Contact/new');
    expect(out).toMatchObject({ ok: true, via: 'header', recordId: null });
  });

  it('counts the record id in the URL', async () => {
    const out = await saveOn('/lightning/o/Task/new');
    expect(out).toMatchObject({ ok: true, via: 'url', recordId: ID, object: 'Task' });
  });

  it('fails with a field error, prefixed by the field label', async () => {
    const out = await saveOn('/lightning/o/Account/new');
    expect(out).toEqual({ ok: false, errors: ['Account Name: Complete this field.'] });
  });

  it('fails with the page-level error box', async () => {
    const out = await saveOn('/lightning/o/Case/new');
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors[0]).toContain('We hit a snag');
  });

  it('times out when nothing happens', async () => {
    await page.goto('https://sf.test/lightning/o/Lead/new');
    const base = await saveBaseline(page);
    const out = await waitForSaveOutcome(page, base, { mode: 'new', timeoutMs: 600 });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors[0]).toMatch(/not saved within 600 ms/);
  });
});
