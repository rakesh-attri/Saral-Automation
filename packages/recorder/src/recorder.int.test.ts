import type { FieldMeta, PicklistMeta } from '@saral/model';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  attachRecorder,
  classify,
  interpret,
  parseUrl,
  recordViaClick,
  recordViaMenu,
  recordViaQuickAdd,
  quickOffer,
  type QuickAddRequest,
  type AttachedRecorder,
  type InterpreterMetadata,
  type RawCapture,
} from './index';

const ORIGIN = 'https://unit.lightning.test';

/** Our own Lightning-shaped markup: field marker inside the layout item's shadow root. */
const HTML = `<!doctype html><html><body>
<script>
  customElements.define('records-record-layout-item', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const r = this.attachShadow({ mode: 'open' });
      r.innerHTML = '<div data-target-selection-name="' + this.dataset.sel + '"><span class="slds-form-element__label">' + this.getAttribute('field-label') + '</span><slot></slot></div>';
    }
  });
</script>
<div class="oneContent active">
  <section role="dialog" class="slds-modal slds-fade-in-open"><div>
    <h2>New Lead</h2>
    <records-record-layout-item field-label="Name" data-sel="sfdc:RecordField.Lead.Name">
      <lightning-input-name>
        <lightning-input data-field="lastName"><label for="ln">Last Name</label><input id="ln" name="lastName" value="Smith"></lightning-input>
      </lightning-input-name>
    </records-record-layout-item>
    <records-record-layout-item field-label="Company" data-sel="sfdc:RecordField.Lead.Company">
      <lightning-input><input id="co" name="Company"></lightning-input>
    </records-record-layout-item>
    <records-record-layout-item field-label="Lead Status" data-sel="sfdc:RecordField.Lead.Status">
      <lightning-combobox><button role="combobox" id="st">Open - Not Contacted</button></lightning-combobox>
    </records-record-layout-item>
    <footer class="slds-modal__footer"><button name="SaveEdit">Save</button></footer>
  </div></section>
  <div id="plain">Just text</div>
  <div class="slds-page-header"><button name="New" id="newbtn" onclick="window.clicked=(window.clicked||0)+1">New</button></div>
  <one-app-nav-bar><button id="launcher">App Launcher</button></one-app-nav-bar>
</div></body></html>`;

const f = (apiName: string, label: string, dataType: string, extra: Partial<FieldMeta> = {}) =>
  ({
    apiName,
    label,
    dataType,
    length: null,
    precision: null,
    scale: null,
    required: false,
    createable: true,
    updateable: true,
    calculated: false,
    custom: false,
    nameField: false,
    referenceTo: [],
    relationshipName: null,
    controllerName: null,
    inlineHelpText: null,
    ...extra,
  }) satisfies FieldMeta;

const FIELDS: Record<string, FieldMeta> = {
  LastName: f('LastName', 'Last Name', 'String', { required: true }),
  Company: f('Company', 'Company', 'String'),
  Status: f('Status', 'Status', 'Picklist'),
};
const md: InterpreterMetadata = {
  field: async (_o, name) => FIELDS[name] ?? null,
  layout: async () => ({ object: 'Lead', mode: 'Create', recordTypeId: '', sections: [] }) as never,
  picklist: async () =>
    ({
      field: 'Status',
      recordTypeId: '012000000000000AAA',
      defaultValue: null,
      controllerValues: {},
      values: [
        { label: 'Open - Not Contacted', value: 'Open - Not Contacted' },
        { label: 'Working - Contacted', value: 'Working - Contacted' },
      ],
    }) as unknown as PicklistMeta,
};

let browser: Browser;
let context: BrowserContext;
let page: Page;
let captures: RawCapture[];
let warnings: string[];
let recorder: AttachedRecorder;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});
beforeEach(async () => {
  await context?.close();
  context = await browser.newContext();
  await context.route(`${ORIGIN}/**`, (r) => r.fulfill({ contentType: 'text/html', body: HTML }));
  captures = [];
  warnings = [];
  recorder = await attachRecorder(
    context,
    (c) => {
      captures.push(c);
    },
    undefined,
    (m) => warnings.push(m),
  );
  page = await context.newPage();
  await page.goto(`${ORIGIN}/lightning/o/Lead/list?filterName=Recent`);
});

const next = async () => {
  await expect.poll(() => captures.length).toBeGreaterThan(0);
  const c = captures.shift();
  if (!c) throw new Error('no capture');
  return c;
};

describe('recorder in the page', () => {
  it('right-click menu captures a compound sub-field through the shadow root', async () => {
    await recordViaMenu(page.locator('#ln'));
    const c = await next();
    expect(c.action).toBe('addStep');
    expect(c.selectionName).toBe('sfdc:RecordField.Lead.Name');
    expect(c.subField).toBe('lastName');
    expect(c.label).toBe('Name');
    expect(c.value).toBe('Smith');
    expect(c.modal?.title).toBe('New Lead');
    expect(c.hosts).toContain('records-record-layout-item');
  });

  it('shows a hover highlight and hides the menu on Escape', async () => {
    await page.locator('#co').hover();
    const boxShown = await page.evaluate(() => {
      const h = document.querySelector('saral-recorder');
      return (h?.shadowRoot?.querySelector('.box') as HTMLElement | null)?.style.display;
    });
    expect(boxShown).toBe('block');
    await page.locator('#co').click({ button: 'right' });
    const menu = page.locator('saral-recorder').getByRole('menu');
    await expect.poll(() => menu.isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => menu.isVisible()).toBe(false);
  });

  it('captures a modal footer button and an assertion', async () => {
    await recordViaMenu(page.getByRole('button', { name: 'Save' }));
    const c = await next();
    expect(c.button).toEqual({ name: 'SaveEdit', label: 'Save', area: 'modalFooter' });
    await recordViaMenu(page.locator('#st'), 'addAssertion');
    const a = await next();
    expect(a.action).toBe('addAssertion');
    expect(a.selectionName).toBe('sfdc:RecordField.Lead.Status');
  });

  // K03: the form moves between aiming (hover highlight) and the right-click.
  describe('aim guard', () => {
    const center = async (sel: string) => {
      const b = await page.locator(sel).boundingBox();
      if (!b) throw new Error(`no box for ${sel}`);
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    /** A pointer contextmenu event delivered to `sel` at the given point, as the browser would. */
    const rightClickEvent = (sel: string, at: { x: number; y: number }) =>
      page.locator(sel).evaluate(
        (el, p) =>
          el.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              composed: true,
              cancelable: true,
              button: 2,
              clientX: p.x,
              clientY: p.y,
            }),
          ),
        at,
      );
    const ui = () => page.locator('saral-recorder');

    it('refuses a right-click that reached another field than the highlighted one', async () => {
      await page.locator('#ln').hover(); // highlight: Name
      // The form scrolled under a still pointer: the click now reaches Company.
      await rightClickEvent('#co', await center('#co'));
      await expect.poll(() => ui().getByRole('alert').isVisible()).toBe(true);
      expect(await ui().getByRole('menu').isVisible()).toBe(false);
      await expect.poll(() => warnings.length).toBe(1);
      expect(warnings[0]).toMatch(/"Name" was highlighted but the click reached "Company"/);
      expect(captures).toHaveLength(0);
    });

    it('refuses when the element under the pointer is not the event target', async () => {
      await page.locator('#co').hover();
      // Event on Company, but at Lead Status's position: the target is stale.
      await rightClickEvent('#co', await center('#st'));
      await expect.poll(() => warnings.length).toBe(1);
      expect(warnings[0]).toMatch(/reached "Company" but the pointer is now on "Lead Status"/);
      expect(await ui().getByRole('menu').isVisible()).toBe(false);
    });

    it('refuses the menu pick when the right-clicked field was redrawn', async () => {
      await page.locator('#co').click({ button: 'right' });
      await expect.poll(() => ui().getByRole('menu').isVisible()).toBe(true);
      await page.locator('#co').evaluate((el) => el.remove()); // Lightning re-render
      await ui().getByRole('menuitem', { name: 'Open in Recorder' }).click();
      await expect.poll(() => warnings.length).toBe(1);
      expect(warnings[0]).toMatch(/redrawn/);
      expect(captures).toHaveLength(0);
    });

    it('a normal aim-and-right-click still records the field, with no warning', async () => {
      await recordViaMenu(page.locator('#co'));
      expect((await next()).selectionName).toBe('sfdc:RecordField.Lead.Company');
      expect(warnings).toEqual([]);
    });
  });

  it('survives navigation (init script) and can be disabled', async () => {
    await page.goto(`${ORIGIN}/lightning/o/Lead/new`);
    await recordViaMenu(page.locator('#co'));
    expect((await next()).url).toContain('/lightning/o/Lead/new');
  });
});

describe('click recording', () => {
  it('records left-clicks on page buttons only while the toggle is on', async () => {
    await recordViaClick(page.locator('#newbtn'));
    await page.waitForTimeout(150);
    expect(captures).toHaveLength(0);
    await recorder.setRecordClicks(true);
    await recordViaClick(page.locator('#newbtn'));
    const c = await next();
    expect(c.action).toBe('click');
    expect(c.button).toEqual({ name: 'New', label: 'New', area: 'header' });
    expect(await page.evaluate(() => (window as unknown as { clicked: number }).clicked)).toBe(2);
    // Global navigation and fields are not button clicks.
    await recordViaClick(page.locator('#launcher'));
    await recordViaClick(page.locator('#co'));
    await page.waitForTimeout(150);
    expect(captures).toHaveLength(0);
  });

  it('keeps the toggle across navigation and interprets a footer Save', async () => {
    await recorder.setRecordClicks(true);
    await page.goto(`${ORIGIN}/lightning/o/Lead/new`);
    await recordViaClick(page.getByRole('button', { name: 'Save' }));
    const d = await interpret(await next(), { metadata: md });
    expect(d.target).toEqual({ kind: 'sfButton', object: 'Lead', name: 'SaveEdit' });
    expect(d.interaction).toBe('click');
  });
});

describe('interpreter', () => {
  it('turns live captures into draft steps with metadata and locator candidates', async () => {
    await recordViaMenu(page.locator('#ln'));
    const ln = await interpret(await next(), { metadata: md, page });
    expect(ln.pageContext).toMatchObject({ kind: 'sfRecord', object: 'Lead', mode: 'new' });
    expect(ln.target).toEqual({
      kind: 'sfField',
      object: 'Lead',
      field: 'LastName',
      section: null,
    });
    expect(ln.interaction).toBe('set');
    expect(ln.valueType).toBe('text');
    expect(ln.value).toBe('Smith');
    expect(ln.subContext).toEqual(['Modal: New Lead']);
    expect(ln.locatorCandidates.length).toBeGreaterThan(0);

    await recordViaMenu(page.locator('#st'));
    const st = await interpret(await next(), { metadata: md, page });
    expect(st.valueType).toBe('picklist');
    expect(st.picklistValues).toEqual(['Open - Not Contacted', 'Working - Contacted']);
    expect(st.value).toBe('Open - Not Contacted');

    await recordViaMenu(page.getByRole('button', { name: 'Save' }));
    const save = await interpret(await next(), { metadata: md, page });
    expect(save.target).toEqual({ kind: 'sfButton', object: 'Lead', name: 'SaveEdit' });
    expect(save.interaction).toBe('click');
    const winner = save.locatorCandidates.find((c) => c.count === 1);
    expect(winner?.strategy).toBe('buttonName');
  });

  it('classifies unknown elements and read-only fields', async () => {
    await recordViaMenu(page.locator('#plain'));
    const c = await next();
    expect(classify(c, parseUrl(c.url, c.modal)).kind).toBe('unknown');
    await page.goto(`${ORIGIN}/lightning/r/Lead/00Q000000000001AAA/view`);
    await recordViaMenu(page.locator('#co'));
    const d = await interpret(await next(), { metadata: md });
    expect(d.pageContext.mode).toBe('edit'); // modal over a record view = edit form
    await recordViaMenu(page.locator('#co'), 'addAssertion');
    expect((await interpret(await next(), { metadata: md })).interaction).toBe('assert');
  });
});

describe('Quick add, capture badge and Recording markers (M12a-2)', () => {
  it('right-click Set value… opens the popover with the picklist; Save & Run answers through the binding', async () => {
    await context.close();
    context = await browser.newContext();
    await context.route(`${ORIGIN}/**`, (r) => r.fulfill({ contentType: 'text/html', body: HTML }));
    const requests: QuickAddRequest[] = [];
    let rec: AttachedRecorder | null = null;
    rec = await attachRecorder(
      context,
      async (c, frame) => {
        const draft = await interpret(c, { metadata: md });
        await rec?.badge(frame, 'Status · Set');
        const offer = quickOffer(draft, `q${requests.length}`);
        if (offer) await rec?.offerQuickAdd(frame, offer);
      },
      undefined,
      undefined,
      async (r) => {
        requests.push(r);
        return { ok: true, message: 'Done (5 ms)' };
      },
    );
    page = await context.newPage();
    await page.goto(`${ORIGIN}/lightning/o/Lead/new`);
    const ui = page.locator('saral-recorder');

    // The menu leads with the quick actions; Open in Recorder replaces Add to test.
    await page.locator('#st').click({ button: 'right' });
    await expect
      .poll(() => ui.getByRole('menuitem').allTextContents())
      .toEqual([
        'Set value…',
        'Assert value…',
        'Click',
        'Open in Recorder',
        'Check page layout',
        'Refresh locators',
        'Inspect',
      ]);
    await page.keyboard.press('Escape');
    // Not a field (M12a-3): Click first, no Set value….
    await page.locator('#plain').click({ button: 'right' });
    await expect
      .poll(() => ui.getByRole('menuitem').allTextContents())
      .toEqual([
        'Click',
        'Assert value…',
        'Open in Recorder',
        'Check page layout',
        'Refresh locators',
        'Inspect',
      ]);
    await page.keyboard.press('Escape');
    // A field again: the order comes back.
    await page.locator('#st').click({ button: 'right' });
    await expect.poll(() => ui.getByRole('menuitem').first().textContent()).toBe('Set value…');
    await page.keyboard.press('Escape');
    // Test locator outlines the element with a short label, then clears it (no selector text).
    await rec?.spot(page.locator('#plain'), 'Found · 1 match');
    const badge = ui.getByRole('status', { name: 'Captured' });
    await expect.poll(() => badge.textContent()).toBe('Found · 1 match');
    await expect.poll(() => badge.isVisible(), { timeout: 5000 }).toBe(false);

    const chip = await recordViaQuickAdd(page.locator('#st'), 'setValue', 'Working - Contacted');
    expect(chip).toContain('Done (5 ms)');
    expect(requests).toEqual([
      { id: 'q0', interaction: 'set', value: 'Working - Contacted', more: false },
    ]);
    // The badge named what was captured; the popover closed.
    await expect
      .poll(() => ui.getByRole('status', { name: 'Captured' }).textContent())
      .toBe('Status · Set');
    await expect.poll(() => ui.getByRole('dialog', { name: 'Quick add' }).isVisible()).toBe(false);

    // Assert value… starts on Assert with the current value; Enter = Save & Run.
    await recordViaMenu(page.locator('#st'), 'addAssertion');
    const pop = ui.getByRole('dialog', { name: 'Quick add' });
    const expected = pop.getByLabel('Expected value');
    await expect.poll(() => expected.inputValue()).toBe('Open - Not Contacted');
    expect(await pop.getByRole('button', { name: 'Assert' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await expected.press('Enter');
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]).toMatchObject({ interaction: 'assert', value: 'Open - Not Contacted' });

    // Esc closes the popover without an answer.
    await recordViaMenu(page.locator('#co'), 'setValue');
    await pop.getByLabel('Value').waitFor();
    await page.keyboard.press('Escape');
    await expect.poll(() => pop.isVisible()).toBe(false);
    expect(requests).toHaveLength(2);

    // The Engine's own clicks (a picklist set clicks the combobox, then an option) are real
    // input events: while it drives the page they must not close an open popover.
    await recordViaMenu(page.locator('#co'), 'setValue');
    await pop.getByLabel('Value').waitFor();
    await rec.setDriving(true);
    const ln = await page.locator('#ln').boundingBox();
    await page.mouse.click(5, 5);
    if (ln) await page.mouse.click(ln.x + 5, ln.y + 5);
    expect(await pop.isVisible()).toBe(true);
    await rec.setDriving(false);
    await page.mouse.click(5, 5); // the user clicks elsewhere: it closes
    await expect.poll(() => pop.isVisible()).toBe(false);
    expect(requests).toHaveLength(2);

    // Recording markers: numbered on the elements, a check mark on the flashed one.
    await rec.mark(page.locator('#ln'), { n: 1, title: 'set LastName' });
    await rec.mark(page.locator('#co'), { n: 2, title: 'set Company', flash: 'ok' });
    const marks = ui.locator('.mark');
    await expect.poll(() => marks.allTextContents()).toEqual(['1', '✓']);
    await rec.clearMarks();
    await expect.poll(() => marks.count()).toBe(0);
  });
});

describe('Quick add: a step that finishes later leaves the next popover alone (M12a-2)', () => {
  it('Save & Run closes its popover at once; its answer only updates the chip', async () => {
    await context.close();
    context = await browser.newContext();
    await context.route(`${ORIGIN}/**`, (r) => r.fulfill({ contentType: 'text/html', body: HTML }));
    let release: () => void = () => undefined;
    let n = 0;
    let rec: AttachedRecorder | null = null;
    rec = await attachRecorder(
      context,
      async (c, frame) => {
        const offer = quickOffer(await interpret(c, { metadata: md }), `q${n++}`);
        if (offer) await rec?.offerQuickAdd(frame, offer);
      },
      undefined,
      undefined,
      async (r) => {
        // The first step runs until released.
        if (r.id === 'q0') await new Promise<void>((done) => (release = done));
        return { ok: true, message: `Done ${r.id}` };
      },
    );
    page = await context.newPage();
    await page.goto(`${ORIGIN}/lightning/o/Lead/new`);
    const ui = page.locator('saral-recorder');
    const pop = ui.getByRole('dialog', { name: 'Quick add' });
    const chip = ui.getByRole('status', { name: 'Step result' });

    await recordViaQuickAdd(page.locator('#co'), 'setValue', 'Acme', undefined, { wait: false });
    await expect.poll(() => pop.isVisible()).toBe(false);
    // Running indicator: elapsed time and Stop (M12a-5).
    await expect.poll(() => chip.textContent()).toMatch(/^Running · \d+\.\d s Stop$/);

    // Next field while the first step still runs; then the first step finishes.
    await recordViaMenu(page.locator('#st'), 'addAssertion');
    await pop.getByLabel('Expected value').waitFor();
    release();
    await expect.poll(() => chip.textContent()).toBe('✓ Done q0');
    expect(await pop.isVisible()).toBe(true);
    expect(await pop.getByLabel('Expected value').inputValue()).toBe('Open - Not Contacted');
  });
});
