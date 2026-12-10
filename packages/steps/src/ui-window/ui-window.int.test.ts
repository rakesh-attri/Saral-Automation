import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flattenResults } from '@saral/engine';
import {
  runInPage,
  startBrowser,
  startSite,
  type TestBrowser,
  type TestSite,
} from '../browser-test-util';
import { TOAST } from '../ui-page-message/execute';

let site: TestSite;
let b: TestBrowser;
beforeAll(async () => {
  [site, b] = await Promise.all([startSite(), startBrowser()]);
}, 120_000);
afterAll(async () => {
  await Promise.all([b?.browser.close(), site?.close()]);
}, 60_000);

describe('UI Window', () => {
  it('a link opens a new tab → newest, check it, close, main → the next step passes', async () => {
    site.bodies.set('/main', `<a id="go" href="/other" target="_blank">open</a>`);
    await b.page.goto(`${site.origin}/main`);
    // The link is clicked by a test-only step: ui.action needs Salesforce targets.
    const r = await runInPage(b.page, [
      { id: 's_1', type: 'ui.window', action: 'main' },
      { id: 's_2', type: 'sleep', ms: 1 },
    ]);
    expect(r.status).toBe('passed');
    const opened = b.context.waitForEvent('page');
    await b.page.click('#go');
    await opened;
    const r2 = await runInPage(b.page, [
      { id: 's_1', type: 'ui.window', action: 'newest' },
      { id: 's_2', type: 'ui.window', action: 'close' },
      { id: 's_3', type: 'ui.window', action: 'close' },
    ]);
    const all = flattenResults(r2.steps);
    expect(all[0]).toMatchObject({ status: 'passed', output: `${site.origin}/other` });
    expect(all[1]).toMatchObject({ status: 'passed', output: `${site.origin}/main` });
    // Only the main window is left: closing it is refused.
    expect(all[2]?.error?.message).toMatch(/only one/);
    expect(b.context.pages()).toHaveLength(1);
  });

  it('newest waits for a window a click is opening, and fails when none comes', async () => {
    site.bodies.set('/late', `<script>setTimeout(() => window.open('/popup'), 300)</script>`);
    await b.page.goto(`${site.origin}/late`);
    const r = await runInPage(b.page, [
      { id: 's_1', type: 'ui.window', action: 'newest' },
      { id: 's_2', type: 'ui.window', action: 'close' },
      { id: 's_3', type: 'ui.window', action: 'newest', waits: { timeoutMs: 1500 } },
    ]);
    const all = flattenResults(r.steps);
    expect(all[0]?.output).toBe(`${site.origin}/popup`);
    expect(all[2]?.error?.message).toMatch(/No new window opened/);
  });

  it('maximize sets the viewport to the screen size', async () => {
    await b.page.goto(`${site.origin}/main`);
    const r = await runInPage(b.page, [{ id: 's_1', type: 'ui.window', action: 'maximize' }]);
    expect(flattenResults(r.steps)[0]?.output).toMatch(/^\d+x\d+$/);
  });
});

describe('Page Message', () => {
  it('asserts the toast (appearing late) and the page error; fails with the text seen', async () => {
    site.bodies.set(
      '/msg',
      `<div class="pageLevelErrors">Review the errors on this page.</div>
       <script>setTimeout(() => { const t = document.createElement('div'); t.className = 'forceToastMessage';
         t.innerHTML = 'Lead "Ann" was created. <button title="Close" onclick="this.parentElement.remove()">x</button>';
         document.body.append(t); }, 400)</script>`,
    );
    await b.page.goto(`${site.origin}/msg`);
    const r = await runInPage(b.page, [
      { id: 's_1', type: 'ui.pageMessage', expected: 'was created', dismiss: true },
      {
        id: 's_2',
        type: 'ui.pageMessage',
        source: 'pageError',
        op: 'contains',
        expected: 'REVIEW',
        ignoreCase: true,
      },
      { id: 's_3', type: 'ui.pageMessage', op: 'notEmpty', waits: { timeoutMs: 1000 } },
    ]);
    const all = flattenResults(r.steps);
    expect(all[0]).toMatchObject({ status: 'passed' });
    expect(String(all[0]?.output)).toContain('was created');
    expect(all[1]).toMatchObject({ status: 'passed' });
    // Dismissed: no toast left.
    expect(await b.page.locator(TOAST).count()).toBe(0);
    expect(all[2]?.status).toBe('failed');
  });
});
