import { isAbsolute, resolve as resolvePath } from 'node:path';
import type { Locator, Page } from 'playwright';
import {
  assertValue,
  autoWait,
  check,
  lightningIdle,
  toText,
  type RunContext,
  type StepExecutor,
  type StepOutcome,
} from '@saral/engine';
import {
  activeScope,
  fieldHandle,
  findFrame,
  LocatorNotFoundError,
  resolve,
  topPage,
  type FieldHandle,
  type MetadataSource,
  type Surface,
} from '@saral/locators';
import type { PageContext, Target, UiActionStep } from '@saral/model';
import { RECORD_URL } from '../ui-page-context/execute';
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

export const SAVE_ERRORS =
  'records-record-edit-error, .pageLevelErrors, .forceFormPageError, [role="dialog"] .slds-theme_error, lightning-input-field .slds-form-element__help, .slds-has-error .slds-form-element__help';

/**
 * After Save on a record form: waits for the record page (returns its id), or fails with the
 * form's error text.
 */
export async function waitForSave(
  page: Page,
  pc: PageContext,
  timeoutMs: number,
  beforeUrl: string,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  let errorSince = 0;
  for (;;) {
    const m = RECORD_URL.exec(new URL(page.url()).pathname);
    const modal = (await activeScope(page)).kind === 'modal';
    if (m?.[3] === 'view' && !modal && (pc.mode !== 'new' || page.url() !== beforeUrl))
      return m[2] ?? null;
    const errors = page.locator(SAVE_ERRORS).filter({ visible: true });
    if ((await errors.count()) > 0) {
      errorSince ||= Date.now();
      if (Date.now() - errorSince > 1500) {
        const text = (await errors.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
        throw new Error(
          `Save failed: ${[...new Set(text)].join(' | ') || 'the form shows errors'}`,
        );
      }
    } else errorSince = 0;
    if (Date.now() > deadline)
      throw new Error(
        `Record was not saved within ${timeoutMs} ms (still on ${new URL(page.url()).pathname})`,
      );
    await sleep(250);
  }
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
        step.target.kind === 'sfButton' &&
        /^save(edit)?$/i.test(step.target.name) &&
        ['new', 'clone', 'edit'].includes(pc.mode ?? '');
      const before = page.url();
      // A field shown as a link (Website, a lookup): clicking the field follows the link.
      const link =
        step.target.kind === 'sfField' ? loc.locator('a[href]').filter({ visible: true }) : null;
      if (link && (await link.count()) === 1) await link.click({ timeout: t });
      else await loc.click({ timeout: t });
      if (!isSave) return {};
      const id = await waitForSave(page, pc, left(), before);
      if (id) {
        ctx.setVar('LastRecordId', id);
        ctx.log(`saved record ${id}`);
      }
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
    case 'read':
      return { output: (await loc.innerText()).trim() };
    case 'assert':
      return {
        output: await assertEventually(
          async () => (await loc.innerText()).trim(),
          step,
          ctx,
          left(),
        ),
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
    const meta = await ctx.metadata(conn);
    const t = step.waits.timeoutMs;
    // Leave headroom so our own errors (not found, assertion) beat the runner's step timeout.
    const deadline = Date.now() + t - 300;
    const left = () => Math.max(200, deadline - Date.now());
    // Frame scope: resolve inside the frame the step was recorded in.
    const surface: Surface = step.frame ? await findFrame(page, step.frame, left()) : page;
    if (step.frame) ctx.log(`in frame ${step.frame.url}`);
    const target: Target = step.target;
    let loc: Locator;
    let handle: FieldHandle | null = null;
    if (target.kind === 'sfField') {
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
      ctx.log(
        `${describeTarget(target)} → ${handle.resolved.strategy} in ${handle.resolved.scope} (${handle.adapter.kind})`,
      );
    } else {
      const r = await resolve(target, pc, surface, { metadata: meta, timeoutMs: left() });
      loc = r.locator;
      ctx.log(`${describeTarget(target)} → ${r.strategy} in ${r.scope}`);
    }
    ctx.lastElement = loc;
    if (step.waits.before === 'auto')
      await autoWait(loc, { timeoutMs: left(), pollMs: step.waits.pollMs });
    if (step.options.scrollIntoView)
      await loc.scrollIntoViewIfNeeded({ timeout: t }).catch(() => undefined);
    if (step.options.highlight) await highlight(loc);
    return handle
      ? fieldAction(step, ctx, page, handle, meta, left)
      : genericAction(step, ctx, page, loc, meta, left);
  },
};
