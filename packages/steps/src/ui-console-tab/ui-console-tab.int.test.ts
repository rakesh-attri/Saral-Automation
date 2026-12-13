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
    ${tab('Acme | Account', true, true)}${tab('Ann | Contact', true)}</ul></div></div>`;

describe('Console Tab', () => {
  it('switches workspace tabs and sub-tabs by label and closes one', async () => {
    await b.page.setContent(CONSOLE);
    const r = await runInPage(b.page, [
      { id: 's_1', type: 'ui.consoleTab', connection: 'Local', action: 'switch', label: 'Other' },
      {
        id: 's_2',
        type: 'ui.consoleTab',
        connection: 'Local',
        action: 'switch',
        label: 'Ann',
        subtab: true,
      },
      {
        id: 's_3',
        type: 'ui.consoleTab',
        connection: 'Local',
        action: 'close',
        label: 'Ann',
        subtab: true,
      },
    ]);
    const all = flattenResults(r.steps);
    expect(all.map((s) => s.status)).toEqual(['passed', 'passed', 'passed']);
    expect(all.map((s) => s.output).slice(0, 2)).toEqual(['Other | Account', 'Ann | Contact']);
    expect(await b.page.locator('.slds-sub-tabs__item').count()).toBe(1);
  });
});
