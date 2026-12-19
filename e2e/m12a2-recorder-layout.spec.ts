import { createReadStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { TestCaseSchema, type FieldMeta } from '@saral/model';
import { attachRecorder, recordViaMenu, type DraftStep } from '@saral/recorder';

/**
 * M12a-2 Docked Recorder layout, without an org: the built Studio renderer at `#recorder` with a
 * stubbed preload bridge, in Chromium at docked widths 360 / 480 / 800 px and device scale
 * factors 1 / 1.25 / 1.5 (what Windows display scaling changes). Every state (empty, a Set step,
 * an Assert step) must have no sideways scrolling, no scroll area inside another, and the
 * header and footer actions in view. Also the in-browser Quick add popover with markers.
 * Screenshots go to test-results/m12a2 (and to docs/screenshots/m12a-2 with
 * SARAL_UPDATE_SCREENSHOTS=1).
 */
const RENDERER = resolve('apps/studio/out/renderer');
const SHOTS = process.env['SARAL_UPDATE_SCREENSHOTS']
  ? resolve('docs/screenshots/m12a-2')
  : resolve('test-results/m12a2');
const WIDTHS = [360, 480, 800];
const SCALES = [1, 1.25, 1.5];

const field = (apiName: string, label: string, dataType: string, required = false): FieldMeta => ({
  apiName,
  label,
  dataType,
  length: null,
  precision: null,
  scale: null,
  required,
  createable: true,
  updateable: true,
  calculated: false,
  custom: false,
  nameField: false,
  referenceTo: [],
  relationshipName: null,
  controllerName: null,
  inlineHelpText: null,
});
const FIELDS = [
  field('LastName', 'Last Name', 'string', true),
  field('Company', 'Company', 'string', true),
  field('Status', 'Lead Status', 'picklist', true),
  field('AnnualRevenue', 'Annual Revenue', 'currency'),
];
const page = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
const TEST = TestCaseSchema.parse({
  id: 't_lead',
  name: 'New Lead',
  steps: [
    { id: 's_c', type: 'ui.connect', connection: 'AdminDev' },
    {
      id: 's_n',
      type: 'ui.navigate',
      connection: 'AdminDev',
      to: { kind: 'app', app: 'standard__LightningSales' },
    },
    {
      id: 's_p',
      type: 'ui.pageContext',
      connection: 'AdminDev',
      page,
      steps: [
        {
          id: 's_ln',
          type: 'ui.action',
          target: { kind: 'sfField', object: 'Lead', field: 'LastName' },
          interaction: 'set',
          value: { type: 'text', expr: 'Sharma' },
        },
        {
          id: 's_co',
          type: 'ui.action',
          target: { kind: 'sfField', object: 'Lead', field: 'Company' },
          interaction: 'set',
          value: { type: 'text', expr: 'Acme with a rather long company name that must wrap' },
        },
      ],
    },
  ],
});
const draft = (over: Partial<DraftStep>): DraftStep => ({
  action: 'addStep',
  pageContext: page,
  subContext: ['Modal: New Lead'],
  frame: null,
  target: { kind: 'sfField', object: 'Lead', field: 'Status', section: null },
  field: FIELDS[2] ?? null,
  picklistValues: ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted'],
  valueType: 'picklist',
  interaction: 'set',
  value: 'Working - Contacted',
  locatorCandidates: [
    {
      strategy: 'selectionName',
      query: 'records-record-layout-item[field-label="Lead Status"]',
      count: 1,
    },
  ],
  row: null,
  poCandidates: [],
  poName: '',
  ...over,
});
const SET = draft({});
/** A Lightning app navigation item opened in the step card: not a field (M12a-3 user note). */
const PO_ELEMENT = draft({
  action: 'addStep',
  pageContext: { kind: 'sfHome', recordType: null },
  subContext: [],
  target: { kind: 'unknown', description: 'span "Leads"' },
  field: null,
  picklistValues: [],
  valueType: 'text',
  interaction: 'click',
  value: null,
  locatorCandidates: [],
  poCandidates: [
    { kind: 'text', value: 'Leads' },
    { kind: 'css', value: 'one-app-nav-bar-item-root a[title="Leads"] span.slds-truncate' },
    {
      kind: 'xpath',
      value: `//span[normalize-space()='Lead "rakesh" was created with a long text']`,
    },
  ],
  poName: 'leads',
});
const ASSERT = draft({
  action: 'addAssertion',
  target: { kind: 'sfField', object: 'Lead', field: 'AnnualRevenue', section: null },
  field: FIELDS[3] ?? null,
  picklistValues: [],
  valueType: 'number',
  interaction: 'assert',
  value: '2500000',
});

/** The preload bridge, stubbed: every call answers; events come from `__emitBuilder`. */
function stubBridge(data: { relPath: string; test: unknown; fields: unknown }) {
  const w = window as unknown as Record<string, unknown>;
  const fns: Record<string, unknown> = {
    builderState: async () => ({
      root: '/p',
      connection: 'AdminDev',
      relPath: data.relPath,
      url: 'https://x/lightning/o/Lead/new',
      recordClicks: false,
      autoNav: true,
      docked: true,
    }),
    docOpen: async () => ({
      ok: true,
      state: {
        root: '/p',
        relPath: data.relPath,
        test: data.test,
        dirty: false,
        canUndo: false,
        canRedo: false,
      },
    }),
    metadataObject: async () => ({ apiName: 'Lead', fields: data.fields }),
    metadataPicklists: async () => [],
    builderVariables: async () => ({ variables: [], lastOutput: null }),
    builderReadValue: async () => '2500000',
    listPageObjects: async () => [],
    builderTestPoLocators: async () => ({ counts: [2, 1, 0], errors: [null, null, null] }),
    onBuilderEvent: (cb: unknown) => {
      w['__emitBuilder'] = cb;
      return () => undefined;
    },
  };
  w['saral'] = new Proxy(
    {},
    {
      get: (_t, k) =>
        fns[String(k)] ??
        (String(k).startsWith('on') ? () => () => undefined : async () => undefined),
    },
  );
}

/** Layout problems in the Docked Recorder as it is now (empty list = fine). */
function layoutProblems(): string[] {
  const out: string[] = [];
  const name = (el: Element) =>
    `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1)
    out.push(`the window scrolls sideways (${root.scrollWidth} > ${innerWidth})`);
  const all = [...document.querySelectorAll('main *')];
  const vertical = all.filter((el) => {
    const s = getComputedStyle(el);
    return /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
  });
  for (const el of vertical)
    for (let p = el.parentElement; p; p = p.parentElement)
      if (vertical.includes(p)) out.push(`scroll area ${name(el)} inside ${name(p)}`);
  for (const el of all) {
    const s = getComputedStyle(el);
    if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1)
      out.push(`${name(el)} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
  }
  const inView = (sel: string, label: string) => {
    const el = document.querySelector(sel);
    if (!el) return out.push(`${label} missing`);
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.width === 0)
      out.push(
        `${label} is off screen (${Math.round(r.left)}–${Math.round(r.right)} of ${innerWidth})`,
      );
  };
  inView('.recorder-window-header button.primary', 'Run test');
  inView('.recorder-window-header [aria-label="More"]', 'More');
  if (document.querySelector('.step-card')) {
    inView('.builder-footer button[type="submit"]', 'Save & Run');
    inView('.builder-footer button:last-child', 'Cancel');
  }
  return out;
}

let server: Server;
let base = '';
let browser: Browser;
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

test.skip(
  !existsSync(join(RENDERER, 'index.html')),
  'Build Studio first: pnpm -C apps/studio build',
);

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = resolve(RENDERER, `.${path === '/' ? '/index.html' : path}`);
    if (!file.startsWith(RENDERER) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  browser = await chromium.launch();
  await mkdir(SHOTS, { recursive: true });
});
test.afterAll(async () => {
  await browser?.close();
  await new Promise((r) => server?.close(r));
});

async function openRecorder(scale: number, width: number): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width, height: 860 },
    deviceScaleFactor: scale,
  });
  await ctx.addInitScript(stubBridge, {
    relPath: 'tests/lead/NewLead.test.yaml',
    test: TEST,
    fields: FIELDS,
  });
  const p = await ctx.newPage();
  await p.goto(`${base}/index.html#recorder`);
  await p.getByRole('button', { name: 'Run test' }).waitFor();
  await p
    .getByRole('tree', { name: 'Steps' })
    .getByText(/Sharma/)
    .waitFor();
  return p;
}
const showDraft = (p: Page, d: DraftStep) =>
  p.evaluate((x) => {
    const emit = (window as unknown as { __emitBuilder: (e: unknown) => void }).__emitBuilder;
    emit({ kind: 'draft', draft: x });
  }, d);

for (const scale of SCALES)
  test(`M12A2-LAY docked widths ${WIDTHS.join(' / ')} px at ${scale * 100}% scaling`, async () => {
    for (const width of WIDTHS) {
      const p = await openRecorder(scale, width);
      const shot = async (state: string) => {
        expect(
          await p.evaluate(layoutProblems),
          `${state} at ${width} px, ${scale * 100}%`,
        ).toEqual([]);
        await p.screenshot({ path: join(SHOTS, `recorder-${state}-${width}-${scale * 100}.png`) });
      };
      // Empty: the hint, no step card.
      await expect(p.getByText('Record a step')).toBeVisible();
      await shot('empty');

      // A Set step: field title, action buttons, the picklist value up front.
      await showDraft(p, SET);
      const form = p.getByRole('form', { name: 'New step' });
      await expect(form.getByRole('heading', { name: 'Lead · Lead Status' })).toBeVisible();
      await expect(form.getByRole('radio', { name: 'Set', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(form.getByRole('combobox', { name: 'Value' })).toHaveValue(
        'Working - Contacted',
      );
      await expect(form.getByRole('button', { name: 'Save & Run' })).toBeInViewport();
      await shot('set');
      // Advanced open: still one scroll area.
      await form.locator('details.advanced > summary').click();
      await expect(form.getByTestId('recorder-section-location')).toBeVisible();
      expect(await p.evaluate(layoutProblems), `advanced at ${width} px`).toEqual([]);

      // An Assert step: check, expected value, Use current value.
      await showDraft(p, ASSERT);
      await expect(form.getByRole('radio', { name: 'Assert', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(form.getByLabel('Expected', { exact: true })).toHaveValue('2500000');
      await expect(form.getByRole('button', { name: 'Use current value' })).toBeVisible();
      await shot('assert');

      // Not a field (a nav item): the page-object element form fits the width (M12a-3).
      await showDraft(p, PO_ELEMENT);
      const po = p.getByRole('group', { name: 'New page-object element' });
      await expect(po.getByRole('button', { name: 'Save to page object' })).toBeVisible();
      await shot('po-element');
      await po.locator('details.advanced > summary').click();
      await expect(po.getByLabel('Locator 3 value')).toBeVisible();
      expect(await p.evaluate(layoutProblems), `po locators at ${width} px`).toEqual([]);

      // The More menu fits in view.
      await p.getByRole('button', { name: 'More' }).click();
      const menu = p.getByRole('menu', { name: 'More' });
      await expect(menu.getByRole('menuitem', { name: 'Close Saral Recorder' })).toBeInViewport();
      await p.keyboard.press('Escape');
      await p.context().close();
    }
  });

test('M12A2-POP in-browser Quick add popover, capture badge and Recording markers', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  await ctx.route('https://unit.lightning.test/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body style="font:14px system-ui;margin:24px;max-width:420px">
        <h2>New Lead</h2>
        <records-record-layout-item field-label="Last Name"><label>* Last Name<br><input id="ln" value="Sharma" style="width:100%"></label></records-record-layout-item><br><br>
        <records-record-layout-item field-label="Company"><label>* Company<br><input id="co" value="Acme" style="width:100%"></label></records-record-layout-item><br><br>
        <records-record-layout-item field-label="Lead Status"><label>Lead Status<br><select id="st" style="width:100%"><option>--None--</option><option>Working - Contacted</option></select></label></records-record-layout-item>
      </body></html>`,
    }),
  );
  let rec: Awaited<ReturnType<typeof attachRecorder>> | null = null;
  rec = await attachRecorder(
    ctx,
    async (_c, frame) => {
      await rec?.badge(frame, 'Lead Status · Set');
      await rec?.offerQuickAdd(frame, {
        id: 'q1',
        title: 'Lead Status',
        interactions: ['set', 'assert', 'click'],
        interaction: 'set',
        input: 'picklist',
        options: ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted'],
        value: 'Working - Contacted',
        current: '',
      });
    },
    undefined,
    undefined,
    async () => ({ ok: true, message: 'Done' }),
  );
  const p = await ctx.newPage();
  await p.goto('https://unit.lightning.test/lightning/o/Lead/new');
  await rec.mark(p.locator('#ln'), { n: 1, title: 'set Last Name' });
  await rec.mark(p.locator('#co'), { n: 2, title: 'set Company', flash: 'ok' });
  await recordViaMenu(p.locator('#st'), 'setValue');
  const pop = p.locator('saral-recorder').getByRole('dialog', { name: 'Quick add' });
  await expect(pop.getByLabel('Value')).toHaveValue('Working - Contacted');
  await expect(pop.getByRole('button', { name: 'Save & Run' })).toBeVisible();
  await p.screenshot({ path: join(SHOTS, 'browser-quick-add.png') });
  await ctx.close();
});
