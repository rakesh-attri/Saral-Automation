import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  _electron,
  chromium,
  expect,
  test,
  type Browser,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { activeScope } from '@saral/locators';
import { MemorySecretStore, connect } from '@saral/metadata';
import { connectionFromEnv } from '../../e2e/env';

/**
 * Records the Quick start walkthrough: Studio (Playwright video of every Studio window) and the
 * Saral Recorder's browser (frames from its screencast, with wall-clock timestamps). Writes the raw
 * videos, the frames and `timeline.json` (captions, chapters, which windows to show) to
 * SARAL_VIDEO_OUT (default: <temp>/saral-video). `compose.mjs` turns them into the final mp4s.
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const OUT = process.env['SARAL_VIDEO_OUT'] ?? join(tmpdir(), 'saral-video');
const DEBUG_PORT = 9341;
/** Studio main window content size (also the Playwright video size). */
const MAIN = { width: 1280, height: 760 } as const;
/** Human speed: pause between actions. */
const PAUSE = 1500;
const tag = Date.now().toString(36).slice(-5);
const LAST_NAME = `QuickStart ${tag}`;
const COMPANY = 'Saral Demo Co';
const STATUS = 'Working - Contacted';

test.skip(typeof conn === 'string' || !alias, 'The video needs SARAL_SF_CLI_ALIAS');

// ---- Timeline -----------------------------------------------------------------------------------

type View = 'studio' | 'docked' | 'run' | 'report';
interface Mark {
  t: number;
  kind: 'chapter' | 'caption' | 'view' | 'clip' | 'wait';
  text: string;
}
const marks: Mark[] = [];
const mark = (kind: Mark['kind'], text: string) => marks.push({ t: Date.now(), kind, text });
const chapter = (title: string) => mark('chapter', title);
const say = (text: string) => mark('caption', text);
const view = (v: View) => mark('view', v);
/** A long wait: the video keeps its start and end and cuts the middle. */
async function long<T>(fn: () => Promise<T>): Promise<T> {
  mark('wait', 'start');
  try {
    return await fn();
  } finally {
    mark('wait', 'end');
  }
}

// ---- Pointer and highlight ----------------------------------------------------------------------

/** Moves a visible pointer to the element and outlines it (an overlay; it takes no clicks). */
async function point(target: Locator): Promise<void> {
  const page = target.page();
  await target.scrollIntoViewIfNeeded().catch(() => undefined);
  const box = await target.boundingBox();
  if (!box) return;
  await page
    .evaluate((b) => {
      const d = document;
      const style = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) =>
        Object.assign(el.style, s);
      let c = d.getElementById('saral-demo-pointer');
      if (!c) {
        c = d.createElement('div');
        c.id = 'saral-demo-pointer';
        style(c, {
          position: 'fixed',
          left: '0',
          top: '0',
          width: '26px',
          height: '26px',
          borderRadius: '50%',
          background: 'rgba(232, 140, 30, 0.45)',
          border: '3px solid rgb(200, 100, 0)',
          boxSizing: 'border-box',
          zIndex: '2147483647',
          pointerEvents: 'none',
          transition: 'transform 0.8s ease-in-out',
          transform: `translate(${innerWidth / 2}px, ${innerHeight / 2}px)`,
        });
        d.documentElement.appendChild(c);
      }
      let h = d.getElementById('saral-demo-outline');
      if (!h) {
        h = d.createElement('div');
        h.id = 'saral-demo-outline';
        style(h, {
          position: 'fixed',
          border: '3px solid rgb(232, 140, 30)',
          borderRadius: '6px',
          boxShadow: '0 0 0 4px rgba(232, 140, 30, 0.25)',
          zIndex: '2147483646',
          pointerEvents: 'none',
          transition: 'opacity 0.3s',
        });
        d.documentElement.appendChild(h);
      }
      style(h, {
        left: `${b.x - 5}px`,
        top: `${b.y - 5}px`,
        width: `${b.width + 10}px`,
        height: `${b.height + 10}px`,
        opacity: '1',
      });
      const pointer = c;
      requestAnimationFrame(() => {
        pointer.style.transform = `translate(${b.x + b.width / 2 - 13}px, ${b.y + b.height / 2 - 13}px)`;
      });
    }, box)
    .catch(() => undefined);
  await page.waitForTimeout(1000);
}

async function unpoint(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const h = document.getElementById('saral-demo-outline');
      if (h) h.style.opacity = '0';
    })
    .catch(() => undefined);
}

async function click(target: Locator, opts: { pause?: number } = {}): Promise<void> {
  await point(target);
  await target.click();
  await target.page().waitForTimeout(300);
  await unpoint(target.page());
  await target.page().waitForTimeout(opts.pause ?? PAUSE);
}

async function type(target: Locator, text: string): Promise<void> {
  await point(target);
  await target.click();
  await target.fill('');
  await target.pressSequentially(text, { delay: 70 });
  await unpoint(target.page());
  await target.page().waitForTimeout(PAUSE);
}

async function choose(target: Locator, option: { label: string } | string): Promise<void> {
  await point(target);
  await target.selectOption(option);
  await unpoint(target.page());
  await target.page().waitForTimeout(PAUSE);
}

// ---- Studio and the Saral Recorder's browser ----------------------------------------------------

let app: ElectronApplication;
let w: Page;
let rw: Page;
let sf: Browser | undefined;
let p: Page;
let projectDir = '';
const studioPages: { page: Page; role: string; start: number }[] = [];
const frameDir = join(OUT, 'frames');
/** Frames of the browser that Run test opens (its own window, beside the Recorder's). */
const runFrameDir = join(OUT, 'frames-run');
/** Window sizes for the composer: Studio windows (content, DIP), the browser viewport, scale. */
let layout: Record<string, unknown> = {};
const setRole = (page: Page, role: string) => {
  const s = studioPages.find((x) => x.page === page);
  if (s) s.role = role;
};

async function screencast(page: Page, dir = frameDir): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Page.screencastFrame', (f) => {
    const ts = f.metadata.timestamp ?? Date.now() / 1000;
    void writeFile(join(dir, `${ts.toFixed(3)}.jpg`), Buffer.from(f.data, 'base64'));
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1 });
}

const recorder = () => rw.getByRole('complementary', { name: 'Saral Recorder' });
const steps = () => rw.getByRole('tree', { name: 'Steps' });
const stepActions = () => rw.getByRole('toolbar', { name: 'Step actions' });
const scope = async () => (await activeScope(p)).locator;
/** A step row by its own text (a Page context row's text includes its children's). */
const row = (name: RegExp) => steps().getByText(name).first();

type MenuItem = 'Set value…' | 'Assert value…' | 'Click' | 'Open in Recorder';

/** Right-click → an item of the Saral Recorder's in-page menu, shown at human speed. */
async function rightClick(target: Locator, item: MenuItem): Promise<Locator> {
  await target.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  const handle = await target.elementHandle();
  const frame = (await handle?.ownerFrame()) ?? p;
  await handle?.dispose();
  const ui = frame.locator('saral-recorder');
  for (let attempt = 1; ; attempt++) {
    await point(target);
    await target.click({ button: 'right' });
    const entry = ui.getByRole('menuitem', { name: item, exact: true });
    const refused = ui.getByRole('alert');
    await entry.or(refused).first().waitFor({ timeout: 15_000 });
    await p.waitForTimeout(700);
    if (await entry.isVisible()) {
      await point(entry);
      await entry.click();
      await unpoint(p);
      if (!(await refused.isVisible())) break;
    }
    if (attempt >= 3) throw new Error(`The Saral Recorder refused the right-click on ${item}`);
    await p.waitForTimeout(1000);
  }
  return ui;
}

/** Set value… / Assert value… → the Quick add popover next to the field. */
async function quickAdd(target: Locator, item: 'Set value…' | 'Assert value…') {
  const ui = await rightClick(target, item);
  const pop = ui.getByRole('dialog', { name: 'Quick add' });
  await pop.getByRole('button', { name: 'Save & Run' }).waitFor({ timeout: 30_000 });
  await p.waitForTimeout(PAUSE);
  return { ui, pop };
}

/** Save & Run in the popover, then the ✓ result chip. */
async function saveAndRun(ui: Locator, pop: Locator): Promise<void> {
  await click(pop.getByRole('button', { name: 'Save & Run' }), { pause: 0 });
  await ui
    .getByRole('status', { name: 'Step result' })
    .filter({ hasText: /^✓/ })
    .waitFor({ timeout: 120_000 });
  await p.waitForTimeout(PAUSE);
}

/** Right-click → Open in Recorder: the step card in the Saral Recorder. */
async function openInRecorder(target: Locator): Promise<Locator> {
  await rightClick(target, 'Open in Recorder');
  const form = recorder().getByRole('form', { name: 'New step' });
  await expect(form).toBeVisible({ timeout: 30_000 });
  await rw.waitForTimeout(PAUSE);
  return form;
}

/** Turns Auto page steps off while the walkthrough moves the browser itself. */
const autoNav = (on: boolean) =>
  w.evaluate(
    (v) =>
      (
        window as unknown as { saral: { builderSetAutoNav(on: boolean): Promise<unknown> } }
      ).saral.builderSetAutoNav(v),
    on,
  );

test.beforeAll(async () => {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(frameDir, { recursive: true });
  await mkdir(runFrameDir, { recursive: true });
  projectDir = await mkdtemp(join(tmpdir(), 'saral-quickstart-'));
  const userData = await mkdtemp(join(tmpdir(), 'saral-studio-'));
  const launched = Date.now();
  app = await _electron.launch({
    args: [resolve('apps/studio'), `--user-data-dir=${userData}`],
    env: { ...process.env, ELECTRON_RENDERER_URL: '', SARAL_DEBUG_PORT: String(DEBUG_PORT) },
    recordVideo: { dir: join(OUT, 'studio'), size: MAIN },
  });
  // A window's video starts when its page is created: the 'window' event is the closest time.
  app.on('window', (page) => {
    if (!studioPages.some((x) => x.page === page))
      studioPages.push({ page, role: 'other', start: Date.now() });
  });
  w = await app.firstWindow();
  if (!studioPages.some((x) => x.page === w))
    studioPages.unshift({ page: w, role: 'studio', start: launched });
  setRole(w, 'studio');
  await w.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.setContentSize(size.width, size.height);
    win?.setPosition(0, 0);
  }, MAIN);
  // Open HTML report: in real use the OS opens it; here a Studio window shows it, so it is filmed.
  await app.evaluate(({ BrowserWindow, shell }, size) => {
    shell.openPath = async (file: string) => {
      const r = new BrowserWindow({
        ...size,
        x: 0,
        y: 0,
        useContentSize: true,
        title: 'Run report',
      });
      await r.loadFile(file);
      return '';
    };
  }, MAIN);
});

test.afterAll(async () => {
  await sf?.close().catch(() => undefined);
  await app
    ?.evaluate(({ BrowserWindow }) => {
      for (const x of BrowserWindow.getAllWindows()) x.destroy();
    })
    .catch(() => undefined);
  await app?.close().catch(() => undefined);
  const videos = [];
  for (const s of studioPages) {
    const path = await s.page
      .video()
      ?.path()
      .catch(() => undefined);
    if (path) videos.push({ role: s.role, path, start: s.start });
  }
  await writeFile(
    join(OUT, 'timeline.json'),
    JSON.stringify({ lastName: LAST_NAME, main: MAIN, layout, videos, marks }, null, 2),
  );
  // Clean up the Leads the recording made (recorded save + the run).
  if (typeof conn !== 'string') {
    const { conn: api } = await connect({ ...conn, name: 'Cleanup' }, new MemorySecretStore());
    const r = await api.query<{ Id: string }>(
      `SELECT Id FROM Lead WHERE LastName LIKE 'QuickStart %'`,
    );
    for (const l of r.records)
      await api
        .sobject('Lead')
        .destroy(l.Id)
        .catch(() => undefined);
    console.log(`Deleted ${r.records.length} Lead(s) named QuickStart …`);
  }
});

test('Quick start walkthrough', async () => {
  view('studio');
  await w.waitForTimeout(2000);
  const guide = w.getByRole('dialog', { name: 'Setup guide' });

  // 1. Setup guide
  chapter('The Setup guide');
  say('On the first start, the Setup guide opens. It takes about five minutes.');
  await expect(guide).toBeVisible({ timeout: 30_000 });
  await w.waitForTimeout(2500);
  await click(guide.getByRole('button', { name: 'Get started' }));

  chapter('Create a project');
  say('A project is a folder of plain files: tests, connections and settings. Keep it in Git.');
  await type(guide.getByRole('textbox', { name: 'New project name' }), 'Quick Start');
  await app.evaluate(({ dialog }, d) => {
    const orig = dialog.showOpenDialog;
    dialog.showOpenDialog = (async () => {
      dialog.showOpenDialog = orig;
      return { canceled: false, filePaths: [d] };
    }) as typeof dialog.showOpenDialog;
  }, projectDir);
  await click(guide.getByRole('button', { name: 'Create project…' }));
  await expect(guide.getByRole('status')).toContainText('Quick Start', { timeout: 30_000 });
  await click(guide.getByRole('button', { name: 'Next' }));

  chapter('Connect to Salesforce');
  say('Browser login signs in through the Salesforce CLI. Here the CLI is already logged in:');
  await point(guide.getByRole('radio', { name: /Browser login/ }));
  await w.waitForTimeout(PAUSE);
  say('pick Salesforce CLI alias and the alias of the org.');
  await click(guide.getByRole('radio', { name: /Salesforce CLI alias/ }));
  const aliasPick = guide.getByRole('combobox', { name: 'Salesforce CLI alias' });
  await expect(aliasPick.locator(`option[value="${alias}"]`)).toBeAttached({ timeout: 60_000 });
  await choose(aliasPick, alias ?? '');
  await type(guide.getByRole('textbox', { name: 'Connection name' }), 'SaralDev');
  await click(guide.getByRole('button', { name: 'Save connection' }));

  chapter('Test the connection');
  say('Test connection signs in and shows the org, the user and the API version.');
  await long(() =>
    expect(guide.getByLabel('Org')).toContainText('API version', { timeout: 90_000 }),
  );
  await w.waitForTimeout(2500);
  await click(guide.getByRole('button', { name: 'Next' }));

  chapter('Sync Metadata');
  say('Sync Metadata copies objects, fields, layouts and apps to this computer.');
  await long(() => expect(guide.getByText(/^Done: 5 objects/)).toBeVisible({ timeout: 300_000 }));
  say('Steps name fields by object and API name; Studio finds them on the page when it runs.');
  await w.waitForTimeout(2500);
  await click(guide.getByRole('button', { name: 'Next' }));

  // 2. First test
  chapter('Record your first test');
  say('Record your first test opens New Test, filled in: the Sales app and a new Lead.');
  await w.waitForTimeout(PAUSE);
  await click(guide.getByRole('button', { name: 'Record your first test' }));
  const f = w.getByRole('form', { name: 'New test' });
  await long(() =>
    expect(f.getByRole('combobox', { name: 'App' })).toHaveValue(/LightningSales$/, {
      timeout: 120_000,
    }),
  );
  await point(f.getByRole('combobox', { name: 'App' }));
  await point(f.getByRole('combobox', { name: 'Start page object' }));
  await unpoint(w);
  await expect(f.getByRole('checkbox', { name: /Docked Recorder/ })).toBeChecked();

  chapter('Launch the Saral Recorder');
  say('Create saves the test and opens the browser, with the Saral Recorder docked beside it.');
  const docked = app.waitForEvent('window', {
    predicate: (pg) => pg.url().includes('#recorder'),
    timeout: 180_000,
  });
  await click(f.getByRole('button', { name: 'Create' }), { pause: 0 });
  rw = await docked;
  setRole(rw, 'docked');
  sf = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`);
  await expect
    .poll(() => sf?.contexts()[0]?.pages().length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  const ctx = sf.contexts()[0];
  const first = ctx?.pages()[0];
  if (!ctx || !first) throw new Error('no Saral Recorder page');
  p = first;
  await screencast(p);
  ctx.on('page', (np) => void screencast(np).catch(() => undefined));
  view('docked');
  await expect(recorder().getByText(/Saral Recorder is running on/)).toBeVisible({
    timeout: 180_000,
  });
  say('The browser signs in and opens New Lead in the Sales app. The first steps are recorded.');
  await long(async () => {
    await expect
      .poll(() => p.evaluate(() => location.pathname), { timeout: 120_000 })
      .toMatch(/\/lightning\/o\/Lead\/new/);
    await (await scope()).getByLabel('Last Name').waitFor({ timeout: 90_000 });
  });
  await expect(steps().getByRole('treeitem')).toHaveCount(3, { timeout: 30_000 });
  // Widen the Docked Recorder (the Recorder split): the browser follows and stays >= 768 px wide.
  await app.evaluate(({ BrowserWindow }) => {
    const r = BrowserWindow.getAllWindows().find((x) =>
      x.webContents.getURL().includes('#recorder'),
    );
    if (!r) return;
    const b = r.getBounds();
    r.setBounds({ x: b.x - 90, y: b.y, width: b.width + 90, height: b.height });
  });
  await p.waitForTimeout(2000);
  layout = {
    windows: await app.evaluate(({ BrowserWindow, screen }) => ({
      scaleFactor: screen.getPrimaryDisplay().scaleFactor,
      list: BrowserWindow.getAllWindows().map((x) => ({
        url: x.webContents.getURL(),
        bounds: x.getBounds(),
        content: x.getContentBounds(),
      })),
    })),
    browser: await p.evaluate(() => ({
      x: screenX,
      y: screenY,
      outerWidth,
      outerHeight,
      innerWidth,
      innerHeight,
      dpr: devicePixelRatio,
    })),
  };
  await p.waitForTimeout(2500);

  // 3. How adding steps works (also the 30 s clip)
  chapter('Set value: Quick add');
  mark('clip', 'start');
  say('Right-click a field → Set value…: a Quick add popover opens next to it.');
  const lastName = async () => (await scope()).getByLabel('Last Name');
  let q = await quickAdd(await lastName(), 'Set value…');
  await type(q.pop.getByLabel('Value', { exact: true }), LAST_NAME);
  say('Save & Run adds the step and runs it at once: the field is filled, the step gets a ✓.');
  await saveAndRun(q.ui, q.pop);
  await expect(await lastName()).toHaveValue(LAST_NAME, { timeout: 60_000 });

  chapter('Assert value');
  say('Right-click → Assert value…: the expected value is what the field shows now.');
  q = await quickAdd(await lastName(), 'Assert value…');
  await expect(q.pop.getByLabel('Expected value')).toHaveValue(LAST_NAME, { timeout: 30_000 });
  await point(q.pop.getByLabel('Expected value'));
  await saveAndRun(q.ui, q.pop);
  say('Save step only adds a step; Save & Run also runs it. New steps go after the selected one.');
  await p.waitForTimeout(2500);
  mark('clip', 'end');

  chapter('Record Company and Status');
  say('Same for Company and for Lead Status, a picklist: pick one of its values.');
  const company = async () => (await scope()).getByLabel('Company');
  q = await quickAdd(await company(), 'Set value…');
  await type(q.pop.getByLabel('Value', { exact: true }), COMPANY);
  await saveAndRun(q.ui, q.pop);
  const status = async () => (await scope()).getByRole('combobox', { name: 'Lead Status' });
  q = await quickAdd(await status(), 'Set value…');
  await choose(q.pop.getByLabel('Value', { exact: true }), STATUS);
  await saveAndRun(q.ui, q.pop);
  for (const f of ['LastName', 'Company', 'Status'])
    await expect(steps()).toContainText(`Set ${f}`, { timeout: 30_000 });

  chapter('Open in Recorder: the step card');
  say('Open in Recorder shows the step card: the field, the action, and Advanced options.');
  const form = await openInRecorder(
    (await scope()).getByRole('button', { name: 'Save', exact: true }),
  );
  await expect(form.getByRole('radio', { name: 'Click', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
    { timeout: 30_000 },
  );
  await point(form.locator('details.advanced > summary'));
  await unpoint(rw);
  say('Save & Run clicks Save: the Lead is created.');
  await click(form.getByRole('button', { name: 'Save & Run' }), { pause: 0 });
  await expect(recorder().getByRole('status')).toContainText(/^Done/, { timeout: 90_000 });
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);
  await p.waitForTimeout(PAUSE);

  // 4. Edit the steps
  chapter('Add a step from the Step Library');
  say('Select a step, then Add step after opens the Step Library. Search and pick a step.');
  await click(row(/Company/));
  await click(stepActions().getByRole('button', { name: 'Add step after' }));
  const palette = rw.getByRole('dialog', { name: 'Step palette' });
  await type(palette.getByRole('searchbox', { name: 'Search steps' }), 'Sleep');
  await click(palette.getByRole('option', { name: /^Sleep/ }).first());
  await expect(steps()).toContainText(/Sleep/);

  chapter('Move and delete a step');
  say('Alt+↓ / Alt+↑ move the selected step; Delete removes it. Ctrl+Z undoes.');
  await click(row(/Sleep/));
  await rw.keyboard.press('Alt+ArrowDown');
  await rw.waitForTimeout(PAUSE);
  await rw.keyboard.press('Alt+ArrowUp');
  await rw.waitForTimeout(PAUSE);
  await click(stepActions().getByRole('button', { name: 'Delete' }));
  await expect(steps()).not.toContainText(/Sleep/);
  await expect(steps()).toContainText('Set Company');

  chapter('Save the test');
  say('Save writes the test to tests/lead/ in the project.');
  await click(stepActions().getByRole('button', { name: 'Save' }));
  await expect
    .poll(
      async () => {
        const dir = join(projectDir, 'Quick Start', 'tests', 'lead');
        const files = await readdir(dir).catch(() => [] as string[]);
        const texts = await Promise.all(files.map((x) => readFile(join(dir, x), 'utf8')));
        return texts.join('\n');
      },
      { timeout: 15_000 },
    )
    .toContain('field: Status');

  // 5. Run
  chapter('Run the test');
  say('Run test runs the whole test in the Recorder’s browser, from the start page.');
  const last = rw.getByRole('status', { name: 'Last run' });
  await click(rw.getByRole('button', { name: 'Run test' }), { pause: 0 });
  await expect(last).toHaveText(/Running/, { timeout: 60_000 });
  await long(() => expect(last).toHaveText(/^Run passed/, { timeout: 300_000 }));
  say('Run passed: every step is marked with its result.');
  await rw.waitForTimeout(3000);

  chapter('Run from here');
  say('Run from here runs the selected step and the ones after it, on the page as it is.');
  await autoNav(false);
  try {
    await p.goto(new URL('/lightning/o/Lead/new', p.url()).toString());
    await expect
      .poll(async () => (await scope()).getByLabel('Last Name').count(), { timeout: 60_000 })
      .toBeGreaterThan(0);
    await type((await scope()).getByLabel('Last Name').first(), LAST_NAME);
  } finally {
    await autoNav(true);
  }
  await click(row(/Company/));
  await click(rw.getByRole('button', { name: 'Run from here' }).first(), { pause: 0 });
  await expect(last).toHaveText(/Running/, { timeout: 60_000 });
  await long(() => expect(last).toHaveText(/^Run passed/, { timeout: 300_000 }));
  await rw.waitForTimeout(3000);

  // 6. Report and Help
  chapter('Open the Run report');
  view('studio');
  await app.evaluate(({ BrowserWindow }) => {
    const m = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#'));
    m?.show();
    m?.focus();
  });
  say('In Studio, Runs opens the Run view with the Run history.');
  await w.waitForTimeout(PAUSE);
  const runView = w.getByRole('region', { name: 'Run view' });
  if (!(await runView.isVisible().catch(() => false)))
    await click(w.getByRole('banner').getByRole('button', { name: 'Runs' }));
  await click(runView.getByRole('tab', { name: 'Run history' }));
  const runs = runView.getByRole('table', { name: 'Runs' });
  await expect(runs.locator('tbody tr').first()).toBeVisible({ timeout: 30_000 });
  say('Open the HTML Run report of the last run.');
  const reportWin = app.waitForEvent('window', { timeout: 60_000 });
  await click(runs.locator('tbody tr').first().getByRole('button', { name: 'HTML' }), { pause: 0 });
  const rep = await reportWin;
  setRole(rep, 'report');
  view('report');
  await rep.waitForLoadState('domcontentloaded');
  say('The Run report: steps, results, timings and screenshots of the run.');
  await rep.waitForTimeout(3000);
  layout['report'] = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((x) => !x.webContents.getURL().includes('/out/renderer/'))
      ?.getContentBounds(),
  );
  const details = rep.locator('summary').first();
  if (await details.isVisible().catch(() => false)) await click(details);
  else await rep.mouse.wheel(0, 500);
  await rep.waitForTimeout(3000);
  await rep.close().catch(() => undefined);

  chapter('The Help menu');
  view('studio');
  say(
    'Help (?) has Quick start, the Setup guide, Keyboard shortcuts, What’s new and Report a problem.',
  );
  await click(w.getByRole('banner').getByRole('button', { name: 'Help menu' }));
  await click(w.getByRole('menuitem', { name: 'Quick start' }));
  const qs = w.getByRole('dialog', { name: 'Quick start' });
  await expect(qs).toBeVisible();
  await w.waitForTimeout(2500);
  await qs.locator('.help-content').evaluate((el) => el.scrollBy({ top: 900, behavior: 'smooth' }));
  await w.waitForTimeout(2500);
  await click(qs.getByRole('button', { name: 'Close' }));

  chapter('Done');
  say('That is the Quick start: set up, record, edit, run, report.');
  await w.waitForTimeout(3000);
});
