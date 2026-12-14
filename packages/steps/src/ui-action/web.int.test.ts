import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flattenResults, runTestCase } from '@saral/engine';
import { MemorySecretStore } from '@saral/metadata';
import { TestCaseSchema } from '@saral/model';
import { saveFile } from '@saral/model/node';
import { startSite, type TestSite } from '../browser-test-util';
import { builtinRegistry } from '../index';

let site: TestSite;
beforeAll(async () => {
  site = await startSite();
  site.bodies.set(
    '/portal',
    `<label for="q">Search</label><input id="q"><button onclick="document.getElementById('out').textContent='Found ' + document.getElementById('q').value">Go</button><p id="out"></p>`,
  );
});
afterAll(async () => {
  await site?.close();
});

describe('Web connection', () => {
  it('opens a non-Salesforce site with no sign-in and runs page-object steps on it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-web-'));
    await saveFile(root, 'connections/Portal.yaml', 'connection', {
      name: 'Portal',
      auth: 'web',
      url: `${site.origin}/portal`,
    });
    const path = 'pageobjects/portal/Search.po.yaml';
    await saveFile(root, path, 'pageObject', {
      name: 'Search',
      url: '^/portal$',
      elements: [
        // Ranked locators: the first matches nothing, the next one is used.
        {
          name: 'query',
          locators: [
            { kind: 'css', value: '#gone' },
            { kind: 'label', value: 'Search' },
          ],
        },
        { name: 'go', locators: [{ kind: 'text', value: 'Go' }], valueType: 'button' },
        { name: 'result', locators: [{ kind: 'id', value: 'out' }] },
      ],
    });
    const el = (element: string) => ({ kind: 'poField', pageObject: { path, element } });
    const test = TestCaseSchema.parse({
      id: 't_web',
      name: 'Web',
      steps: [
        { id: 's_1', type: 'ui.connect', connection: 'Portal' },
        {
          id: 's_2',
          type: 'ui.pageContext',
          connection: 'Portal',
          page: { kind: 'pageObject', pageObject: { path } },
          steps: [
            {
              id: 's_3',
              type: 'ui.action',
              target: el('query'),
              interaction: 'set',
              value: { type: 'text', expr: 'saral' },
            },
            { id: 's_4', type: 'ui.action', target: el('go'), interaction: 'click' },
            {
              id: 's_5',
              type: 'ui.action',
              target: el('result'),
              interaction: 'assert',
              assertion: { op: 'equals', expected: 'Found saral' },
            },
          ],
        },
      ],
    });
    const r = await runTestCase(test, {
      registry: builtinRegistry(),
      projectRoot: root,
      secrets: new MemorySecretStore(),
      headless: true,
      retryDelayMs: 1,
    });
    const all = flattenResults(r.steps);
    expect(
      all.filter((s) => s.status !== 'passed').map((s) => `${s.id}: ${JSON.stringify(s.error)}`),
    ).toEqual([]);
    expect(site.hits.get('/portal')).toBe(1);
  }, 120_000);
});
