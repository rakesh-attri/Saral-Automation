import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flattenResults } from '@saral/engine';
import { runInPage, startBrowser, type TestBrowser } from '../browser-test-util';

let b: TestBrowser;
beforeAll(async () => {
  b = await startBrowser();
}, 120_000);
afterAll(async () => {
  await b?.browser.close();
}, 60_000);

/** Our own console-shaped markup: two workspace tabs, the active one with two sub-tabs. */
const tab = (title: string, sub = false, selected = false) =>
  `<li class="oneConsoleTabItem ${sub ? 'slds-sub-tabs__item' : ''}"><a class="tabHeader" role="tab" title="${title}" aria-selected="${selected}"
    onclick="this.closest('ul').querySelectorAll('a').forEach(a => a.setAttribute('aria-selected', a === this))">${title}</a>
    <button title="Close ${title}" onclick="this.closest('li').remove()">x</button></li>`;
const CONSOLE = `
  <div class="tabsetHeader"><ul>${tab('Acme | Account', false, true)}${tab('Other | Account')}</ul></div>
  <div class="oneWorkspace active"><div class="slds-sub-tabs"><ul>
    ${tab('Acme | Account', true, true)}${tab('Ann | Contact', true)}${tab('Bob | Contact', true)}
  </ul></div></div>`;

describe('Close Console Tabs', () => {
  it('closes the sub-tabs but the workspace record, then every workspace tab', async () => {
    await b.page.setContent(CONSOLE);
    const r = await runInPage(b.page, [
      { id: 's_1', type: 'ui.closeTabs', connection: 'Local', scope: 'subtabs' },
      { id: 's_2', type: 'ui.closeTabs', connection: 'Local' },
      { id: 's_3', type: 'ui.closeTabs', connection: 'Local' },
    ]);
    const all = flattenResults(r.steps);
    expect(all.map((s) => s.output)).toEqual([2, 2, 0]);
    expect(await b.page.locator('.slds-sub-tabs__item').count()).toBe(1);
    expect(await b.page.locator('.tabsetHeader li').count()).toBe(0);
  });
});
