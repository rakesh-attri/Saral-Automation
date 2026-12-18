import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
const RUN_DEBUG_PORT = DEBUG_PORT + 1;

/** Films the browser a run opens: it gets the Debug port the Studio process has when it starts. */
async function filmRunBrowser(): Promise<Browser | undefined> {
  for (let i = 0; i < 120; i++) {
    const b = await chromium
      .connectOverCDP(`http://127.0.0.1:${RUN_DEBUG_PORT}`, { timeout: 2000 })
      .catch(() => undefined);
    if (b) {
      const c = b.contexts()[0];
      for (const pg of c?.pages() ?? []) await screencast(pg, runFrameDir).catch(() => undefined);
      c?.on('page', (pg) => void screencast(pg, runFrameDir).catch(() => undefined));
      return b;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return undefined;
}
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
const row = (name: RegExp) => steps().getByRole('treeitem').filter({ hasText: name }).first();

/** Right-click → menu item in the Saral Recorder's menu, shown at human speed. */
async function rightClick(
  target: Locator,
  item: 'Add to test' | 'Add assertion',
): Promise<Locator> {
  await target.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  for (let attempt = 1; ; attempt++) {
    await point(target);
    await target.click({ button: 'right' });
    const ui = p.locator('saral-recorder');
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
  const form = recorder().getByRole('form', { name: 'New step' });
  await expect(form).toBeVisible({ timeout: 30_000 });
  await rw.waitForTimeout(PAUSE);
  return form;
}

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

  // 1. Project
  chapter('Create a project');
  say('Studio opens on the Welcome screen. Name the project and pick its folder.');
  await w.waitForTimeout(PAUSE);
  await type(w.getByRole('textbox', { name: 'Project name' }), 'Quick Start');
  await app.evaluate(({ dialog }, d) => {
    const orig = dialog.showOpenDialog;
    dialog.showOpenDialog = (async () => {
      dialog.showOpenDialog = orig;
      return { canceled: false, filePaths: [d] };
    }) as typeof dialog.showOpenDialog;
  }, projectDir);
  await click(w.getByRole('button', { name: 'Create…' }));
  await expect(w.getByRole('tree', { name: 'Project explorer' })).toBeVisible({ timeout: 30_000 });
  say('The Project explorer shows the new project. Next: Connect to Salesforce.');
  await w.waitForTimeout(PAUSE);

  // 2. Connection
  chapter('Add a connection');
  say('Open Connections and add one: type Salesforce CLI alias, alias saral-dev.');
  await click(w.getByRole('banner').getByRole('button', { name: 'Connections' }));
  const region = w.getByRole('region', { name: 'Connections' });
  await click(region.getByRole('button', { name: 'Add connection' }));
  await type(region.getByRole('textbox', { name: 'Name', exact: true }), 'SaralDev');
  await choose(region.getByRole('combobox', { name: 'Type' }), { label: 'Salesforce CLI alias' });
  await type(region.getByRole('textbox', { name: /CLI alias/ }), alias ?? '');
  say('Save writes connections/SaralDev.yaml. No secret goes into the file.');
  await click(region.getByRole('button', { name: 'Save', exact: true }));
  await expect(w.getByRole('button', { name: 'SaralDev.yaml' })).toBeVisible({ timeout: 30_000 });

  chapter('Test the connection');
  say('Test connection logs in and shows the org: Org ID, user, API version.');
  await click(region.getByRole('button', { name: 'Test connection' }).first());
  await expect(region.getByText('Org ID')).toBeVisible({ timeout: 90_000 });
  await w.waitForTimeout(2500);

  // 3. Metadata
  chapter('Sync Metadata');
  say(
    'Metadata Explorer → Sync Metadata reads the org’s objects, fields and apps into the Metadata Cache.',
  );
  await click(w.getByRole('banner').getByRole('button', { name: 'Metadata Explorer' }));
  await click(w.getByRole('button', { name: 'Sync Metadata…' }));
  const dlg = w.getByRole('dialog', { name: 'Sync Metadata' });
  await click(dlg.getByRole('button', { name: 'Sync' }));
  await long(() => expect(dlg.getByRole('status')).toContainText('Done', { timeout: 300_000 }));
  await w.waitForTimeout(PAUSE);
  await click(dlg.getByRole('button', { name: 'Close' }));

  chapter('Find Lead fields');
  say('Search the Metadata Explorer: every match shows object, field API name and type.');
  const search = w.getByRole('searchbox', { name: 'Search metadata' });
  await type(search, 'Lead Status');
  const hit = w
    .getByRole('list', { name: 'Field matches' })
    .getByRole('button', { name: /^Lead\.Status/ });
  await expect(hit).toBeVisible({ timeout: 120_000 });
  await point(hit);
  await w.waitForTimeout(PAUSE);
  await unpoint(w);
  say('Steps store these semantic targets (object + field), never raw selectors.');
  await w.waitForTimeout(2500);

  // 4. New Test
  chapter('New Test');
  say('New Test: name, folder under tests/, connection, app and start page.');
  await click(w.getByRole('banner').getByRole('button', { name: 'New Test' }));
  const f = w.getByRole('form', { name: 'New test' });
  await type(f.getByRole('textbox', { name: 'Name' }), 'New Lead');
  await type(f.getByRole('textbox', { name: 'Folder under tests/' }), 'quickstart');
  await click(f.getByRole('button', { name: 'New folder' }));
  await point(f.getByRole('combobox', { name: 'Connection' }));
  await unpoint(w);
  await long(() =>
    expect(
      f.getByRole('combobox', { name: 'App' }).locator('option', { hasText: 'Sales' }).first(),
    ).toBeAttached({ timeout: 180_000 }),
  );
  await choose(f.getByRole('combobox', { name: 'App' }), { label: 'Sales' });
  say('Start page Lead · New: the test opens the New Lead form in the Sales app.');
  await choose(f.getByRole('combobox', { name: 'Start page' }), 'new');
  await choose(f.getByRole('combobox', { name: 'Start page object' }), 'Lead');
  const launch = f.getByRole('checkbox', { name: 'Launch Saral Recorder' });
  await point(launch);
  await expect(launch).toBeChecked();
  const dock = f.getByRole('checkbox', { name: /Docked Recorder/ });
  await point(dock);
  if (!(await dock.isChecked())) await dock.check();
  await unpoint(w);

  chapter('Launch the Saral Recorder');
  say('Create saves the test and launches the Saral Recorder, docked beside its browser.');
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
  say('The browser logs in, opens the Sales app and New Lead. The first steps are recorded.');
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

  // 5. Record
  chapter('Record Last Name');
  mark('clip', 'start');
  say('Right-click the Last Name field → Add to test.');
  let form = await rightClick((await scope()).getByLabel('Last Name'), 'Add to test');
  say(
    'The Recorder fills its sections: Location, Element (Lead.LastName), Action, Timing, Behaviour.',
  );
  await expect(form.getByRole('combobox', { name: 'Field name' })).toHaveValue('LastName', {
    timeout: 30_000,
  });
  const wrap = form.getByRole('checkbox', { name: 'Wrap in new Page Context step' });
  if ((await wrap.isVisible()) && !(await wrap.isChecked())) {
    await point(wrap);
    await wrap.check();
    await unpoint(rw);
  }
  say('Type the value, then Add & Run: the step is added and runs in the browser at once.');
  await type(form.getByLabel('Value', { exact: true }), LAST_NAME);
  await click(form.getByRole('button', { name: 'Add & Run' }), { pause: 0 });
  await expect((await scope()).getByLabel('Last Name')).toHaveValue(LAST_NAME, { timeout: 60_000 });
  await p.waitForTimeout(PAUSE);
  mark('clip', 'end');

  chapter('Record Company and Status');
  say('Same for Company: right-click → Add to test, type the value, Add & Run.');
  form = await rightClick((await scope()).getByLabel('Company'), 'Add to test');
  await expect(form.getByRole('combobox', { name: 'Field name' })).toHaveValue('Company', {
    timeout: 30_000,
  });
  await type(form.getByLabel('Value', { exact: true }), COMPANY);
  await click(form.getByRole('button', { name: 'Add & Run' }), { pause: 0 });
  await expect((await scope()).getByLabel('Company')).toHaveValue(COMPANY, { timeout: 60_000 });
  await p.waitForTimeout(PAUSE);

  say('Lead Status is a picklist: the value is one of its picklist values.');
  const status = async () => (await scope()).getByRole('combobox', { name: 'Lead Status' });
  form = await rightClick(await status(), 'Add to test');
  await expect(form.getByRole('combobox', { name: 'Field name' })).toHaveValue('Status', {
    timeout: 30_000,
  });
  await type(form.getByLabel('Value', { exact: true }), STATUS);
  await click(form.getByRole('button', { name: 'Add & Run' }), { pause: 0 });
  await expect(recorder().getByRole('status')).toContainText(/^Done/, { timeout: 60_000 });
  await p.waitForTimeout(PAUSE);

  chapter('Add an assertion');
  say('Right-click Lead Status → Add assertion: the step checks the value instead of setting it.');
  form = await rightClick(await status(), 'Add assertion');
  await expect(form.getByRole('combobox', { name: 'Interaction' })).toHaveValue('assert');
  await type(form.getByLabel('Expected', { exact: true }), STATUS);
  await click(form.getByRole('button', { name: 'Add & Run' }), { pause: 0 });
  await expect(recorder().getByRole('status')).toContainText(/^Done/, { timeout: 60_000 });
  await p.waitForTimeout(PAUSE);

  say('Right-click the Save button → Add to test, then Add & Run saves the Lead.');
  form = await rightClick(
    (await scope()).getByRole('button', { name: 'Save', exact: true }),
    'Add to test',
  );
  await expect(form.getByRole('combobox', { name: 'Interaction' })).toHaveValue('click', {
    timeout: 30_000,
  });
  await click(form.getByRole('button', { name: 'Add & Run' }), { pause: 0 });
  await expect(recorder().getByRole('status')).toContainText(/^Done/, { timeout: 90_000 });
  await expect
    .poll(() => p.evaluate(() => location.href), { timeout: 60_000 })
    .toMatch(/\/(Lead\/)?00Q\w+\/view/);
  await p.waitForTimeout(PAUSE);

  // 6. Edit the steps
  // The last draft's form stays open after Add & Run: close it to give the step tree room.
  const leftover = recorder().getByRole('form', { name: 'New step' });
  if (await leftover.isVisible().catch(() => false))
    await click(leftover.getByRole('button', { name: 'Cancel' }));
  chapter('Add a step from the Step Library');
  say('Select a step, then Add step after opens the Step Library. Search and pick a step.');
  await click(row(/Company/));
  await click(stepActions().getByRole('button', { name: 'Add step after' }));
  const palette = rw.getByRole('dialog', { name: 'Step palette' });
  await type(palette.getByRole('searchbox', { name: 'Search steps' }), 'Sleep');
  await click(palette.getByRole('option', { name: /^Sleep/ }).first());
  await expect(steps()).toContainText(/Sleep/);

  chapter('Move, disable and delete a step');
  say('Alt+↓ / Alt+↑ move the selected step.');
  await click(row(/Sleep/));
  await rw.keyboard.press('Alt+ArrowDown');
  await rw.waitForTimeout(PAUSE);
  await rw.keyboard.press('Alt+ArrowUp');
  await rw.waitForTimeout(PAUSE);
  say('Disable keeps a step in the test but skips it when the test runs.');
  await click(stepActions().getByRole('button', { name: 'Disable' }));
  say('Delete removes the step.');
  await click(row(/Sleep/));
  await click(stepActions().getByRole('button', { name: 'Delete' }));
  await expect(steps()).not.toContainText(/Sleep/);

  chapter('Save the test');
  say('Save writes the test to tests/quickstart/NewLead.test.yaml.');
  await click(stepActions().getByRole('button', { name: 'Save' }));
  await expect
    .poll(
      () =>
        readFile(
          join(projectDir, 'Quick Start', 'tests', 'quickstart', 'NewLead.test.yaml'),
          'utf8',
        ),
      {
        timeout: 15_000,
      },
    )
    .toContain('field: Status');

  // 7. Run
  chapter('Run the test');
  say('Run test runs the whole test, from the start page to the last step.');
  // The run opens its own browser: give it another Debug port so it can be filmed too.
  await app.evaluate((_e, port) => {
    process.env['SARAL_DEBUG_PORT'] = String(port);
  }, RUN_DEBUG_PORT);
  await click(rw.getByRole('button', { name: 'Run test' }), { pause: 0 });
  const filming = filmRunBrowser();
  const last = rw.getByRole('status', { name: 'Last run' });
  await expect(last).toHaveText(/Running/, { timeout: 60_000 });
  const runBrowser = await filming;
  if (runBrowser) view('run');
  say('The run opens its own browser: Connect, the Sales app, New Lead, then every recorded step.');
  await expect(last).toHaveText(/^Run passed/, { timeout: 300_000 });
  await runBrowser?.close().catch(() => undefined);
  view('docked');
  say('Run passed: every step is marked with its result.');
  await rw.waitForTimeout(3500);

  // 8. Report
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
  chapter('Done');
  say('That is the Quick start: connect, sync, record, edit, run, report.');
  await rep.waitForTimeout(3000);
});
