import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBrowser, type TestBrowser } from '../browser-test-util';
import { stateOf } from './execute';

let b: TestBrowser;
beforeAll(async () => {
  b = await startBrowser();
}, 120_000);
afterAll(async () => {
  await b?.browser.close();
}, 60_000);

describe('Assert state: focused, inView, validationMessage', () => {
  it('reads each state from the page', async () => {
    await b.page.setViewportSize({ width: 800, height: 600 });
    await b.page.setContent(`
      <div id="ln" class="slds-form-element slds-has-error">
        <label>Last Name</label><input id="i">
        <div class="slds-form-element__help">Complete this field.</div>
      </div>
      <div id="co"><label>Company</label><input id="c"></div>
      <div id="shadow-host"></div>
      <div style="height:3000px"></div>
      <div id="far">far away</div>
      <script>
        const r = document.getElementById('shadow-host').attachShadow({ mode: 'open' });
        r.innerHTML = '<input id="deep">';
      </script>`);
    const ln = b.page.locator('#ln');
    expect(await stateOf(ln, 'validationMessage')).toBe('Complete this field.');
    expect(await stateOf(b.page.locator('#co'), 'validationMessage')).toBe('');
    await b.page.focus('#i');
    expect(await stateOf(ln, 'focused')).toBe('true');
    expect(await stateOf(b.page.locator('#co'), 'focused')).toBe('false');
    await b.page.locator('#shadow-host').locator('#deep').focus();
    expect(await stateOf(b.page.locator('#shadow-host'), 'focused')).toBe('true');
    expect(await stateOf(ln, 'inView')).toBe('true');
    expect(await stateOf(b.page.locator('#far'), 'inView')).toBe('false');
    await b.page.locator('#far').scrollIntoViewIfNeeded();
    expect(await stateOf(b.page.locator('#far'), 'inView')).toBe('true');
  });
});
