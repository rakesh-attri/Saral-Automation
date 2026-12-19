import { isAbsolute, resolve as resolvePath } from 'node:path';
import type { Locator, Page } from 'playwright';
import {
  assertValue,
  autoWait,
  check,
  lightningIdle,
  saveBaseline,
  saveFailureMessage,
  SAVE_ERRORS,
  toText,
  waitForSaveOutcome,
  type SaveBaseline,
  type SaveOutcome,
  type RunContext,
  type StepExecutor,
  type StepOutcome,
  type LocatorUse,
} from '@saral/engine';
import {
  activeScope,
  cellText,
  fieldHandle,
  readRegionValue,
  findFrame,
  LocatorNotFoundError,
  isPoTable,
  poItem,
  resolve,
  tableHandle,
  topPage,
  type FieldHandle,
  type MetadataSource,
  type Surface,
} from '@saral/locators';
import type { PageContext, PageObject, PoElement, Target, UiActionStep } from '@saral/model';
import { findRow, rowAction, rowElement, tableValue } from './table';
import { describe, describeTarget, NEEDS_VALUE, schema } from './schema';

const INPUT = 'input:not([type="hidden"]), textarea';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function valueOf(step: UiActionStep, ctx: RunContext): string {
  if (!step.value) throw new Error(`"${step.interaction}" needs a value`);
  const v = ctx.value(step.value.expr);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return toText(v);
}

function listOf(step: UiActionStep, ctx: RunContext): string[] {
  if (!step.value) throw new Error(`"${step.interaction}" needs a value`);
  const v = ctx.value(step.value.expr);
  return (Array.isArray(v) ? v.map(toText) : toText(v).split(';'))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A field's inline error under the control (Lightning record forms and base components). */
const VALIDATION_MESSAGE =
  '.slds-form-element__help, [data-help-message], .slds-has-error .slds-form-element__help';

/**
 * Visible, enabled, required, readOnly, focused, inView, validationMessage — or any DOM
 * attribute of the element / its control.
 */
export async function stateOf(loc: Locator, name: string): Promise<string> {
  const ctl = loc.locator(`${INPUT}, button, [role="combobox"]`).first();
  const hasCtl = (await ctl.count()) > 0;
  switch (name.toLowerCase()) {
    case 'visible':
      return String(await loc.isVisible());
    case 'enabled':
      return String(hasCtl ? await ctl.isEnabled() : await loc.isEnabled());
    case 'required': {
      const req = loc.locator('[required], [aria-required="true"], abbr.slds-required');
      return String((await req.count()) > 0);
    }
    case 'readonly':
    case 'read-only': {
      if (!hasCtl) return 'true';
      const ro =
        (await ctl.getAttribute('readonly')) !== null ||
        (await ctl.getAttribute('aria-readonly')) === 'true';
      return String(ro || !(await ctl.isEditable().catch(() => false)));
    }
    case 'text':
      return (await loc.innerText()).trim();
    case 'focused':
      // Through shadow roots: Lightning inputs sit inside their components' shadow trees.
      return String(
        await loc.evaluate((el) => {
          let a: Element | null = document.activeElement;
          while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
          for (let n: Node | null = a; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null)
            if (n === el) return true;
          return false;
        }),
      );
    case 'inview':
      return String(
        await loc.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
          );
        }),
      );
    case 'tooltip': {
      // Hover, then the tooltip that shows (help-text bubble), else a `title` on or inside it.
      await loc.hover();
      const page = loc.page();
      const tip = page.locator('[role="tooltip"], .slds-popover_tooltip').filter({ visible: true });
      for (let i = 0; i < 10 && (await tip.count()) === 0; i++) await sleep(150);
      if (await tip.count()) return (await tip.last().innerText()).trim();
      const title =
        (await loc.getAttribute('title')) ??
        (await loc
          .locator('[title]')
          .first()
          .getAttribute('title', { timeout: 500 })
          .catch(() => null));
      return (title ?? '').trim();
    }
    case 'validationmessage': {
      const help = loc.locator(VALIDATION_MESSAGE).filter({ visible: true });
      return (await help.count()) ? (await help.allInnerTexts()).join(' ').trim() : '';
    }
    default:
      return (
        (await loc.getAttribute(name)) ?? (hasCtl ? ((await ctl.getAttribute(name)) ?? '') : '')
      );
  }
}

/** Re-reads until the assertion holds or the time is up (values settle after async refreshes). */
async function assertEventually(
  read: () => Promise<string>,
  step: UiActionStep,
  ctx: RunContext,
  budgetMs: number,
) {
  const a = step.assertion ?? { op: 'equals' as const };
  // Assert state without an expected value checks that the state is true.
  const raw = a.expected ?? (step.interaction === 'assertState' ? 'true' : undefined);
  const expected = raw === undefined ? undefined : ctx.text(raw);
  const deadline = Date.now() + Math.min(budgetMs, 10_000);
  let actual = await read();
  const opts = 'ignoreCase' in a ? { ignoreCase: a.ignoreCase, locale: a.locale } : {};
  while (!check(actual, a.op, expected, opts) && Date.now() < deadline) {
    await sleep(250);
    actual = await read();
  }
  if (a.saveTo) ctx.setVar(a.saveTo, actual);
  assertValue(actual, a.op, expected, describeTarget(step.target), opts);
  return actual;
}

/** Clicks an unselected, visible "Details" tab in the active scope. Returns whether it did. */
export async function openDetailsTab(page: Surface): Promise<boolean> {
  const scope = (await activeScope(page)).locator;
  const tab = scope.getByRole('tab', { name: 'Details', exact: true }).filter({ visible: true });
  if ((await tab.count()) === 1) {
    if ((await tab.getAttribute('aria-selected')) === 'true') return false;
    await tab.click();
  } else {
    // Narrow pages (console apps, small windows) fold tabs into a "More" menu.
    const more = scope.getByRole('button', { name: /^More( Tabs)?$/ }).filter({ visible: true });
    if ((await more.count()) !== 1) return false;
    await more.click();
    const item = topPage(page)
      .getByRole('menuitem', { name: 'Details', exact: true })
      .filter({ visible: true });
    if ((await item.count()) === 0) {
      await topPage(page).keyboard.press('Escape');
      return false;
    }
    await item.first().click();
  }
  await lightningIdle(topPage(page), { timeoutMs: 10_000 });
  return true;
}

async function highlight(loc: Locator): Promise<void> {
  await loc
    .evaluate((el) => {
      (el as HTMLElement).style.outline = '3px solid #f59e0b';
    })
    .catch(() => undefined);
}

async function keysAfter(page: Page, step: UiActionStep): Promise<void> {
  if (step.flags.leaveField) await page.keyboard.press('Tab');
  if (step.flags.pressEnter) await page.keyboard.press('Enter');
}

export { SAVE_ERRORS };

/**
 * After Save on a record form: Save detection (toast, record id in the URL or record header,
 * whichever comes first) → the record id; fails with the form's page / field errors.
 */
export async function waitForSave(
  page: Page,
  pc: PageContext,
  timeoutMs: number,
  base: SaveBaseline,
): Promise<SaveOutcome & { ok: true }> {
  const out = await waitForSaveOutcome(page, base, { mode: pc.mode ?? undefined, timeoutMs });
  if (!out.ok) throw new Error(saveFailureMessage(out.errors));
  return out;
}

/** Clicks, then confirms/cancels a native dialog or the confirmation modal it opens. */
async function clickAndAnswer(
  page: Page,
  loc: Locator,
  confirm: boolean,
  timeoutMs: number,
): Promise<void> {
  let native = false;
  const onDialog = (d: { accept(): Promise<void>; dismiss(): Promise<void> }) => {
    native = true;
    void (confirm ? d.accept() : d.dismiss());
  };
  page.once('dialog', onDialog);
  const modalsBefore = await page
    .locator('[role="dialog"], [role="alertdialog"], .uiModal.open')
    .filter({ visible: true })
    .count();
  await loc.click({ timeout: timeoutMs });
  const deadline = Date.now() + Math.min(timeoutMs, 10_000);
  for (;;) {
    if (native) return;
    const modals = page
      .locator('[role="dialog"], [role="alertdialog"], .uiModal.open')
      .filter({ visible: true });
    if ((await modals.count()) > modalsBefore) {
      const m = modals.last();
      const btn = confirm
        ? m
            .locator(
              '.slds-button_brand, .slds-button--brand, button:not(:has-text("Cancel")):not([title="Close"])',
            )
            .filter({ visible: true })
            .last()
        : m
            .getByRole('button', { name: /^(Cancel|No)$/ })
            .filter({ visible: true })
            .first();
      await btn.click({ timeout: timeoutMs });
      return;
    }
    if (Date.now() > deadline) {
      page.off('dialog', onDialog);
      throw new Error('No confirmation dialog appeared');
    }
    await sleep(150);
  }
}

/**
 * After a click (M12a-5): done as soon as the clicked element is gone (a close button, a link that
 * navigates) or the page is Lightning idle, whichever comes first. The runner then skips its own
 * after-wait, so a close button does not wait for background requests.
 */
async function settleAfterClick(page: Page, loc: Locator, leftMs: number): Promise<boolean> {
  const cap = Math.min(leftMs, 15_000);
  const gone = loc.waitFor({ state: 'hidden', timeout: Math.min(cap, 5000) }).then(
    () => 'gone' as const,
    () => 'stays' as const,
  );
  const idle = lightningIdle(page, { timeoutMs: cap }).then(() => 'idle' as const);
  const first = await Promise.race([gone.then((g) => (g === 'gone' ? g : idle)), idle]);
  return first === 'gone' || first === 'idle';
}

/** Record page regions (M12a-5): their value is read without labels (highlights, path). */
const isRegion = (t: Target): boolean =>
  (t.kind === 'sfField' && (t.area === 'header' || t.area === 'highlights')) ||
  t.kind === 'sfPath' ||
  t.kind === 'sfRelatedList';

/** What a control shows: an input's value, a checkbox's state, else its text (M12a-5). */
async function controlValue(loc: Locator): Promise<string> {
  const kind = await loc.evaluate((e: Element) => {
    if (e instanceof HTMLInputElement && (e.type === 'checkbox' || e.type === 'radio'))
      return 'check';
    if (e.getAttribute('role') === 'checkbox' || e.getAttribute('role') === 'switch')
      return 'ariaCheck';
    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) return 'input';
    if (e instanceof HTMLSelectElement) return 'select';
    return 'text';
  });
  if (kind === 'check') return String(await loc.isChecked());
  if (kind === 'ariaCheck') return String((await loc.getAttribute('aria-checked')) === 'true');
  if (kind === 'input') return loc.inputValue();
  if (kind === 'select')
    return loc.evaluate((e: Element) => (e as HTMLSelectElement).selectedOptions[0]?.text ?? '');
  return readRegionValue(loc);
}

const textOf = (t: Target, loc: Locator): Promise<string> =>
  isRegion(t)
    ? readRegionValue(loc)
    : t.kind === 'sfControl' || t.kind === 'smart'
      ? controlValue(loc)
      : loc.innerText().then((s) => s.trim());

/**
 * Set on an element that is not a Salesforce field (a control, a Smart locator target): fills an
 * input, ticks a checkbox, picks a combobox / select option by its label (M12a-5).
 */
async function setGeneric(page: Page, loc: Locator, value: string, t: number): Promise<void> {
  const kind = await loc.evaluate((e: Element) => {
    if (e instanceof HTMLInputElement && (e.type === 'checkbox' || e.type === 'radio'))
      return 'check';
    if (e instanceof HTMLSelectElement) return 'select';
    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) return 'input';
    if ((e as HTMLElement).isContentEditable) return 'input';
    const role = e.getAttribute('role');
    if (role === 'checkbox' || role === 'switch') return 'ariaCheck';
    if (role === 'combobox' || e.tagName === 'BUTTON') return 'combo';
    return 'inner';
  });
  const on = /^(true|yes|1|on|checked)$/i.test(value.trim());
  switch (kind) {
    case 'check':
      await loc.setChecked(on, { timeout: t });
      return;
    case 'ariaCheck':
      if (((await loc.getAttribute('aria-checked')) === 'true') !== on)
        await loc.click({ timeout: t });
      return;
    case 'select':
      await loc.selectOption({ label: value }, { timeout: t });
      return;
    case 'input':
      await loc.fill(value, { timeout: t });
      return;
    case 'combo':
      await loc.click({ timeout: t });
      await page
        .getByRole('option', { name: value, exact: true })
        .filter({ visible: true })
        .first()
        .click({ timeout: t });
      return;
    case 'inner': {
      // A component host (lightning-input): its own input.
      const inner = loc.locator('input, textarea, select').first();
      if ((await inner.count()) === 0) throw new Error('This element does not take a value');
      await setGeneric(page, inner, value, t);
    }
  }
}

async function genericAction(
  step: UiActionStep,
  ctx: RunContext,
  page: Page,
  loc: Locator,
  meta: MetadataSource,
  left: () => number,
): Promise<StepOutcome> {
  const t = step.waits.timeoutMs;
  const pc = ctx.pageContext;
  if (!pc) throw new Error('UI Action must be inside a UI Page Context step');
  switch (step.interaction) {
    case 'click': {
      const isSave =
        (step.target.kind === 'sfButton' || step.target.kind === 'sfAction') &&
        /^save(edit)?$/i.test(step.target.name) &&
        ['new', 'clone', 'edit'].includes(pc.mode ?? '');
      const base = isSave ? await saveBaseline(page) : null;
      // A field shown as a link (Website, a lookup): clicking the field follows the link.
      const link =
        step.target.kind === 'sfField' ? loc.locator('a[href]').filter({ visible: true }) : null;
      if (link && (await link.count()) === 1) await link.click({ timeout: t });
      else await loc.click({ timeout: t });
      if (!isSave || !base) {
        if (step.waits.after !== 'auto') return {};
        return { settled: await settleAfterClick(page, loc, left()) };
      }
      if (step.flags.expectSaveError) {
        // Expect save error: Salesforce must refuse the save (the error dialog, field errors).
        const out = await waitForSaveOutcome(page, base, {
          mode: pc.mode ?? undefined,
          timeoutMs: left(),
        });
        if (out.ok)
          throw new Error(
            `Saved${out.recordId ? ` record ${out.recordId}` : ''}, but this step expects Salesforce to show an error`,
          );
        ctx.log(`save refused as expected: ${out.errors.join(' | ')}`);
        return { output: out.errors.join(' | ') };
      }
      const saved = await waitForSave(page, pc, left(), base);
      const id = saved.recordId;
      if (id) ctx.setVar('LastRecordId', id);
      ctx.log(`saved record${id ? ` ${id}` : ''} (${saved.via})`);
      return { output: id ?? undefined };
    }
    case 'clickAndConfirm':
    case 'clickAndCancel':
      await clickAndAnswer(page, loc, step.interaction === 'clickAndConfirm', t);
      return {};
    case 'doubleClick':
      await loc.dblclick({ timeout: t });
      return {};
    case 'hover':
      await loc.hover({ timeout: t });
      return {};
    case 'rightClick':
      await loc.click({ button: 'right', timeout: t });
      if (step.menuItem)
        await page
          .getByRole('menuitem', { name: ctx.text(step.menuItem), exact: true })
          .first()
          .click({ timeout: t });
      return {};
    case 'upload': {
      const files = listOf(step, ctx).map((f) =>
        isAbsolute(f) ? f : resolvePath(ctx.projectRoot, f),
      );
      const input = (await loc.evaluate((e) => e instanceof HTMLInputElement && e.type === 'file'))
        ? loc
        : loc.locator('input[type="file"]').first();
      await input.setInputFiles(files, { timeout: t });
      return { output: files };
    }
    case 'dragTo': {
      if (!step.dragTarget) throw new Error('Drag needs a drop target');
      const to = await resolve(step.dragTarget, pc, page, { metadata: meta, timeoutMs: t });
      await loc.dragTo(to.locator, { timeout: t });
      return {};
    }
    case 'set':
    case 'clear': {
      const value = step.interaction === 'clear' ? '' : valueOf(step, ctx);
      await setGeneric(page, loc, value, t);
      return {};
    }
    case 'read':
      return { output: await textOf(step.target, loc) };
    case 'assert':
      return {
        output: await assertEventually(() => textOf(step.target, loc), step, ctx, left()),
      };
    case 'readAttribute':
      if (!step.attribute) throw new Error('Read attribute needs an attribute name');
      return { output: await stateOf(loc, step.attribute) };
    case 'assertState': {
      const name = step.attribute ?? 'visible';
      return { output: await assertEventually(() => stateOf(loc, name), step, ctx, left()) };
    }
    default:
      throw new Error(`"${step.interaction}" is not available for ${describeTarget(step.target)}`);
  }
}

async function fieldAction(
  step: UiActionStep,
  ctx: RunContext,
  page: Page,
  h: FieldHandle,
  meta: MetadataSource,
  left: () => number,
): Promise<StepOutcome> {
  const t = step.waits.timeoutMs;
  const loc = h.resolved.locator;
  switch (step.interaction) {
    case 'set': {
      const v = valueOf(step, ctx);
      if (step.flags.clearBeforeSet) await h.clear();
      if (step.flags.typeSlowly && h.adapter.kind === 'text') {
        const input = loc.locator(INPUT).first();
        await input.fill('', { timeout: t });
        await input.pressSequentially(v, { delay: 60, timeout: t });
      } else await h.set(v);
      await keysAfter(page, step);
      if (step.waits.waitForRefresh) await lightningIdle(page, { timeoutMs: t });
      return { output: v };
    }
    case 'selectByPosition': {
      const label = await h.selectByPosition(Number(valueOf(step, ctx)));
      await keysAfter(page, step);
      return { output: label };
    }
    case 'clear':
      await h.clear();
      await keysAfter(page, step);
      return {};
    case 'read':
      return { output: await h.read() };
    case 'assert':
      return { output: await assertEventually(() => h.read(), step, ctx, left()) };
    case 'readAttribute':
      if (step.attribute?.toLowerCase() === 'picklistoptions')
        return { output: (await h.options()).join(';') };
      return genericAction(step, ctx, page, loc, meta, left);
    case 'assertState': {
      if (step.attribute?.toLowerCase() !== 'picklistoptions')
        return genericAction(step, ctx, page, loc, meta, left);
      // Picklist options: compared with the Metadata Cache unless an expected value is given.
      let expected = step.assertion?.expected;
      if (expected === undefined) {
        const t = step.target as Extract<Target, { kind: 'sfField' }>;
        const rt = ctx.pageContext?.recordType;
        const cached = await meta.picklist?.(t.object, t.field, rt && /^012/.test(rt) ? rt : null);
        if (!cached)
          throw new Error(`No cached picklist for ${t.object}.${t.field}: Sync Metadata`);
        expected = cached.values.map((v) => v.label.replace(/[{}]/g, '')).join(';');
      }
      const check: UiActionStep = {
        ...step,
        assertion: { ...step.assertion, op: step.assertion?.op ?? 'equals', expected },
      };
      return {
        output: await assertEventually(
          async () => (await h.options()).join(';'),
          check,
          ctx,
          left(),
        ),
      };
    }
    case 'select':
    case 'deselect': {
      const items = listOf(step, ctx);
      const current = (await h.read())
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const next =
        step.interaction === 'select'
          ? [...current, ...items.filter((i) => !current.includes(i))]
          : current.filter((c) => !items.includes(c));
      await h.set(next.join(';'));
      return { output: next };
    }
    default:
      return genericAction(step, ctx, page, loc, meta, left);
  }
}

/** Metadata for a Web connection: there is none, so Salesforce targets fail with a clear message. */
const NO_METADATA: MetadataSource = {
  field: () => Promise.resolve(null),
  layout: () => Promise.reject(new Error('A web connection has no Salesforce metadata')),
};

/** Page-object element: waits and value handling by its `valueType`. */
async function poAction(
  step: UiActionStep,
  ctx: RunContext,
  page: Page,
  el: PoElement,
  loc: Locator,
  meta: MetadataSource,
  left: () => number,
): Promise<StepOutcome> {
  const t = step.waits.timeoutMs;
  if (el.waits.before === 'visible') await loc.waitFor({ state: 'visible', timeout: left() });
  if (el.waits.before === 'enabled')
    for (let i = 0; i < 100 && !(await loc.isEnabled().catch(() => false)); i++) await sleep(100);
  const input = (await loc
    .evaluate((e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))
    .catch(() => false))
    ? loc
    : loc.locator('input:not([type="hidden"]), textarea, select').first();
  const read = async () => {
    if (el.valueType === 'checkbox') return String(await input.isChecked());
    if ((await input.count()) && el.valueType !== 'button' && el.valueType !== 'link')
      return (await input.inputValue().catch(async () => (await loc.innerText()).trim())).trim();
    return (await loc.innerText()).trim();
  };
  let out: StepOutcome;
  switch (step.interaction) {
    case 'set': {
      const v = valueOf(step, ctx);
      if (el.valueType === 'checkbox')
        await input.setChecked(/^(true|yes|1|on)$/i.test(v), { timeout: t });
      else if (el.valueType === 'select')
        await input
          .selectOption({ label: v }, { timeout: t })
          .catch(() => input.selectOption(v, { timeout: t }));
      else if (step.flags.typeSlowly) {
        await input.fill('', { timeout: t });
        await input.pressSequentially(v, { delay: 60, timeout: t });
      } else await input.fill(v, { timeout: t });
      await keysAfter(page, step);
      out = { output: v };
      break;
    }
    case 'clear':
      await input.fill('', { timeout: t });
      out = {};
      break;
    case 'read':
      out = { output: await read() };
      break;
    case 'assert':
      out = { output: await assertEventually(read, step, ctx, left()) };
      break;
    default:
      out = await genericAction(step, ctx, page, loc, meta, left);
  }
  if (el.waits.after === 'pageLoad')
    await page.waitForLoadState('domcontentloaded', { timeout: left() }).catch(() => undefined);
  return out;
}

/** Row Scope and table asserts. */
async function tableAction(
  step: UiActionStep,
  ctx: RunContext,
  page: Page,
  surface: Surface,
  po: PageObject | undefined,
  meta: MetadataSource,
  left: () => number,
): Promise<StepOutcome> {
  const t = step.waits.timeoutMs;
  if (step.interaction === 'assertTable') {
    const tb = await tableHandle(step.target, surface, {
      timeoutMs: left(),
      ...(po ? { pageObject: po } : {}),
    });
    ctx.lastElement = tb.root;
    const attr = step.attribute ?? 'column';
    const column = step.column ? ctx.text(step.column) : undefined;
    const check: UiActionStep =
      attr.toLowerCase() === 'columnvisible' && !step.assertion?.expected
        ? {
            ...step,
            assertion: { ...step.assertion, op: step.assertion?.op ?? 'equals', expected: 'true' },
          }
        : step;
    return {
      output: await assertEventually(() => tableValue(tb, attr, column), check, ctx, left()),
    };
  }
  const found = await findRow(step, ctx, surface, po, left);
  ctx.log(`${describeTarget(step.target)} → row ${found.index} (${found.tb.kind})`);
  const el = await rowElement(found, step);
  ctx.lastElement = el;
  if (step.options.scrollIntoView)
    await el.scrollIntoViewIfNeeded({ timeout: t }).catch(() => undefined);
  switch (step.interaction) {
    case 'rowAction': {
      if (!step.menuItem) throw new Error('Row action needs a menu item');
      await rowAction(found, ctx.text(step.menuItem), t);
      return { output: found.index };
    }
    case 'click': {
      // A cell (or row) with a record link opens the record.
      const link = el.locator('a[href]').filter({ visible: true }).first();
      if (await link.count()) await link.click({ timeout: t });
      else await el.click({ timeout: t });
      return { output: found.index };
    }
    case 'read':
      return { output: await cellText(el) };
    case 'assert':
      return { output: await assertEventually(() => cellText(el), step, ctx, left()) };
    default:
      return genericAction(step, ctx, page, el, meta, left);
  }
}

/** Interacts with a field or button resolved at run time from its semantic target. */
export const uiAction: StepExecutor<UiActionStep> = {
  type: 'ui.action',
  schema,
  describe,
  async execute(step, ctx) {
    const pc = ctx.pageContext;
    if (!pc) throw new Error('UI Action must be inside a UI Page Context step');
    if (NEEDS_VALUE.has(step.interaction) && !step.value)
      throw new Error(`"${step.interaction}" needs a value`);
    const conn = ctx.requireActiveConnection();
    const page = await ctx.requirePage();
    const meta = (await ctx.isWebConnection(conn)) ? NO_METADATA : await ctx.metadata(conn);
    const t = step.waits.timeoutMs;
    // Leave headroom so our own errors (not found, assertion) beat the runner's step timeout.
    const deadline = Date.now() + t - 300;
    const left = () => Math.max(200, deadline - Date.now());
    // Frame scope: resolve inside the frame the step was recorded in.
    // Visualforce in Lightning (a VF tab or component): the page lives in its own frame.
    const vfFrame =
      !step.frame &&
      pc.kind === 'vf' &&
      pc.page &&
      /^\/lightning\//.test(new URL(page.url()).pathname)
        ? { url: `/apex/${pc.page}` }
        : undefined;
    const frame = step.frame ?? vfFrame;
    const surface: Surface = frame ? await findFrame(page, frame, left()) : page;
    if (frame) ctx.log(`in frame ${frame.url}`);
    const target: Target = step.target;
    const po = target.kind === 'poField' ? await ctx.pageObject(target.pageObject.path) : undefined;
    if (step.row || step.interaction === 'assertTable')
      return tableAction(step, ctx, page, surface, po, meta, left);
    if (step.interaction === 'rowAction') throw new Error('Row action needs a Row Scope');
    let loc: Locator;
    let handle: FieldHandle | null = null;
    // Which locator found the element (Run report, Update locator; M12a-5).
    let used: LocatorUse | undefined;
    if (target.kind === 'sfField' && !isRegion(target)) {
      const opts = { metadata: meta, actionTimeoutMs: Math.min(t, 15_000) };
      const onRecordPage = pc.kind === 'sfRecord' && (pc.mode === 'view' || pc.mode === 'edit');
      try {
        handle = await fieldHandle(target, pc, surface, {
          ...opts,
          timeoutMs: onRecordPage ? Math.min(3000, left()) : left(),
        });
      } catch (e) {
        // Record pages often open on another tab (Activity, Related): fields live under Details.
        if (
          !(e instanceof LocatorNotFoundError) ||
          !onRecordPage ||
          !(await openDetailsTab(surface))
        )
          throw e;
        ctx.log('opened the Details tab');
        handle = await fieldHandle(target, pc, surface, { ...opts, timeoutMs: left() });
      }
      loc = handle.resolved.locator;
      used = { strategy: handle.resolved.strategy };
      ctx.log(
        `${describeTarget(target)} → ${handle.resolved.strategy} in ${handle.resolved.scope} (${handle.adapter.kind})`,
      );
    } else {
      const r = await resolve(target, pc, surface, {
        metadata: meta,
        timeoutMs: left(),
        ...(po ? { pageObjectDef: po } : {}),
      });
      loc = r.locator;
      used = {
        strategy: r.strategy,
        ...(r.matchedIndex !== undefined
          ? { matchedIndex: r.matchedIndex, healed: r.matchedIndex > 0 }
          : {}),
        ...(r.matched ? { matched: r.matched } : {}),
      };
      ctx.log(
        `${describeTarget(target)} → ${r.strategy}${r.matched ? ` ${r.matched}` : ''} in ${r.scope}`,
      );
      if (used.healed)
        ctx.log(`locator healed: fallback ${r.matchedIndex} matched (${r.matched ?? ''})`);
    }
    const poEl =
      po && target.kind === 'poField' ? poItem(po, target.pageObject.element ?? '') : null;
    ctx.lastElement = loc;
    ctx.throwIfStopped();
    if (step.waits.before === 'auto')
      await autoWait(loc, { timeoutMs: left(), pollMs: step.waits.pollMs });
    ctx.throwIfStopped();
    if (step.options.scrollIntoView)
      await loc.scrollIntoViewIfNeeded({ timeout: t }).catch(() => undefined);
    if (step.options.highlight) await highlight(loc);
    const outcome =
      poEl && !isPoTable(poEl)
        ? await poAction(step, ctx, page, poEl, loc, meta, left)
        : handle
          ? await fieldAction(step, ctx, page, handle, meta, left)
          : await genericAction(step, ctx, page, loc, meta, left);
    return used ? { ...outcome, locator: used } : outcome;
  },
};
