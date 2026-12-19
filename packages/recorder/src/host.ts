import type { BrowserContext, Frame, Locator } from 'playwright';
import {
  QuickAddRequestSchema,
  RawCaptureSchema,
  type MarkerInfo,
  type MenuAction,
  type QuickAddAnswer,
  type QuickAddOffer,
  type QuickAddRequest,
  type QuickInteraction,
  type RawCapture,
  type RecorderState,
} from './capture';
import { RECORDER_SCRIPT } from './inject';

export type CaptureHandler = (capture: RawCapture, frame: Frame) => void | Promise<void>;
/** A right-click the recorder refused (the page moved between aiming and clicking). */
export type WarningHandler = (message: string) => void;
/** The Quick add popover's Save & Run / More options (M12a-2). */
export type QuickAddHandler = (request: QuickAddRequest) => Promise<QuickAddAnswer>;

/** Right-click menu labels (the in-page menu in inject.ts shows the same). */
export const MENU_LABEL: Record<MenuAction, string> = {
  setValue: 'Set value…',
  addAssertion: 'Assert value…',
  clickElement: 'Click',
  addStep: 'Open in Recorder',
  checkLayout: 'Check page layout',
  refreshLocators: 'Refresh locators',
  inspect: 'Inspect',
};

export interface AttachedRecorder {
  /** Turns hover highlight and the right-click menu on/off in every open page. */
  setEnabled(on: boolean): Promise<void>;
  /** Records left-clicks on buttons (captures with action `click`) in every page, now and later. */
  setRecordClicks(on: boolean): Promise<void>;
  /** Capture badge (`Last Name · Set`) on the element last right-clicked in `frame`. */
  badge(frame: Frame, text: string): Promise<void>;
  /** Quick add popover next to the element last right-clicked in `frame`. */
  offerQuickAdd(frame: Frame, offer: QuickAddOffer): Promise<void>;
  /** Closes a pending Quick add popover with a message (nothing can be offered). */
  quickAddFailed(frame: Frame, message: string): Promise<void>;
  /** The step continues in the step card: a neutral hint instead of the popover (M12a-5). */
  quickAddHint(frame: Frame, message: string): Promise<void>;
  /** Closes a pending Quick add popover with the result of what the host did instead (M12a-3). */
  quickAddResult(frame: Frame, message: string, ok: boolean): Promise<void>;
  /**
   * The Engine runs steps in this browser (true) or not: while it does, its own clicks do not
   * close the Quick add popover or the right-click menu.
   */
  setDriving(on: boolean): Promise<void>;
  /** Removes every Recording marker in every page and frame. */
  clearMarks(): Promise<void>;
  /** A Recording marker on the element `locator` resolves to (resolved by the caller). */
  mark(locator: Locator, info: MarkerInfo): Promise<void>;
  /** Outlines the element `locator` resolves to with a short label for ~2.5 s (Test locator). */
  spot(locator: Locator, text: string): Promise<void>;
  readonly state: Readonly<RecorderState>;
}

/**
 * Injects the recorder into every page and frame of the context (now and on every navigation)
 * and routes captures through the `__saralCapture` binding. Invalid payloads are dropped.
 * Refused right-clicks arrive through `__saralWarn` as `onWarning`.
 */
export async function attachRecorder(
  context: BrowserContext,
  onCapture: CaptureHandler,
  onInvalid?: (error: Error) => void,
  onWarning?: WarningHandler,
  onQuickAdd?: QuickAddHandler,
  /** Stop on the running Quick add chip (M12a-5). */
  onStopStep?: () => void,
): Promise<AttachedRecorder> {
  await context.exposeBinding('__saralStopStep', () => {
    onStopStep?.();
  });
  await context.exposeBinding(
    '__saralQuickAdd',
    async (_source, payload: unknown): Promise<QuickAddAnswer> => {
      const parsed = QuickAddRequestSchema.safeParse(payload);
      if (!parsed.success) return { ok: false, message: 'Invalid Quick add request' };
      if (!onQuickAdd) return { ok: false, message: 'Quick add is not available here' };
      try {
        return await onQuickAdd(parsed.data);
      } catch (e) {
        return { ok: false, message: (e as Error).message.slice(0, 500) };
      }
    },
  );
  await context.exposeBinding('__saralCapture', async (source, payload: unknown) => {
    const parsed = RawCaptureSchema.safeParse(payload);
    if (!parsed.success) {
      onInvalid?.(new Error(`Invalid capture: ${parsed.error.message}`));
      return;
    }
    // A cross-origin frame (Visualforce in Lightning) cannot read the top URL: it reported its
    // own. The binding knows the page, so the capture gets the real top URL.
    const data = parsed.data;
    const top = source.page.mainFrame();
    if (source.frame !== top && data.url === data.frameUrl) data.url = top.url();
    await onCapture(data, source.frame);
  });
  await context.exposeBinding('__saralWarn', (_source, message: unknown) => {
    if (typeof message === 'string') onWarning?.(message.slice(0, 500));
  });
  const state: RecorderState = { enabled: true, recordClicks: false };
  await context.exposeBinding('__saralState', () => ({ ...state }));
  await context.addInitScript({ content: RECORDER_SCRIPT });
  // Pages already open before attaching (the Builder's first page) get it right away.
  for (const p of context.pages())
    for (const f of p.frames()) await f.evaluate(RECORDER_SCRIPT).catch(() => undefined);
  const everyFrame = async (fn: (f: Frame) => Promise<unknown>) => {
    for (const p of context.pages()) for (const f of p.frames()) await fn(f).catch(() => undefined);
  };
  return {
    state,
    async badge(frame, text) {
      await frame
        .evaluate((t) => (window as unknown as RecorderWindow).__saralRecorder?.badge(t), text)
        .catch(() => undefined);
    },
    async offerQuickAdd(frame, offer) {
      await frame
        .evaluate((o) => (window as unknown as RecorderWindow).__saralRecorder?.quickAdd(o), offer)
        .catch(() => undefined);
    },
    async quickAddFailed(frame, message) {
      await frame
        .evaluate(
          (m) => (window as unknown as RecorderWindow).__saralRecorder?.quickAddFailed(m),
          message,
        )
        .catch(() => undefined);
    },
    async quickAddHint(frame, message) {
      await frame
        .evaluate(
          (m) => (window as unknown as RecorderWindow).__saralRecorder?.quickAddHint(m),
          message,
        )
        .catch(() => undefined);
    },
    async quickAddResult(frame, message, ok) {
      await frame
        .evaluate(
          (a) => (window as unknown as RecorderWindow).__saralRecorder?.quickAddResult(a.m, a.ok),
          { m: message, ok },
        )
        .catch(() => undefined);
    },
    async setDriving(on) {
      state.driving = on;
      await everyFrame((f) =>
        f.evaluate((v) => (window as unknown as RecorderWindow).__saralRecorder?.setDriving(v), on),
      );
    },
    async clearMarks() {
      await everyFrame((f) =>
        f.evaluate(() => (window as unknown as RecorderWindow).__saralRecorder?.clearMarks()),
      );
    },
    async mark(locator, info) {
      await locator
        .first()
        .evaluate(
          (el, i) =>
            (window as unknown as RecorderWindow).__saralRecorder?.mark(el, i.n, i.title, i.flash),
          info,
          { timeout: 1000 },
        )
        .catch(() => undefined);
    },
    async spot(locator, text) {
      await locator
        .first()
        .evaluate(
          (el, t) => (window as unknown as RecorderWindow).__saralRecorder?.spot(el, t),
          text,
          { timeout: 1000 },
        )
        .catch(() => undefined);
    },
    async setEnabled(on) {
      state.enabled = on;
      for (const p of context.pages())
        for (const f of p.frames())
          await f
            .evaluate((v) => (window as unknown as RecorderWindow).__saralRecorder?.enable(v), on)
            .catch(() => undefined);
    },
    async setRecordClicks(on) {
      state.recordClicks = on;
      for (const p of context.pages())
        for (const f of p.frames())
          await f
            .evaluate(
              (v) => (window as unknown as RecorderWindow).__saralRecorder?.setRecordClicks(v),
              on,
            )
            .catch(() => undefined);
    },
  };
}

interface RecorderWindow {
  __saralRecorder?: {
    enable(on: boolean): void;
    setRecordClicks(on: boolean): void;
    badge(text: string): void;
    quickAdd(offer: QuickAddOffer): void;
    quickAddFailed(message: string): void;
    quickAddHint(message: string): void;
    quickAddResult(message: string, ok: boolean): void;
    clearMarks(): void;
    setDriving(on: boolean): void;
    mark(el: Element, n: number, title: string, flash?: string): void;
    spot(el: Element, text: string): void;
  };
}

/** Recorder refusals `recordViaMenu` met in this process (e2e helper output and summaries). */
export const refusals: { reason: string; field?: string }[] = [];

/**
 * Drives the recorder the way a user does: right-click the element, then pick the menu item.
 * When the recorder refuses the right-click because the page moved under the pointer, it aims
 * and right-clicks again, like a user reading the notice would (up to `attempts` times).
 * Used by tests and e2e to record without a human.
 */
export async function recordViaMenu(
  target: Locator,
  action: MenuAction = 'addStep',
  attempts = 3,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await target.scrollIntoViewIfNeeded();
    await target.click({ button: 'right', timeout: 20_000 });
    // The recorder's menu opens in the frame that holds the element (Setup pages, Visualforce).
    const handle = await target.elementHandle();
    const frame = (await handle?.ownerFrame()) ?? target.page();
    await handle?.dispose();
    const ui = frame.locator('saral-recorder');
    const item = ui.getByRole('menuitem', { name: MENU_LABEL[action], exact: true });
    const refused = ui.getByRole('alert');
    await item.or(refused).first().waitFor({ timeout: 15_000 });
    if (await item.isVisible()) {
      await item.click({ timeout: 15_000 });
      // A pick can be refused too (the field was redrawn); the notice shows synchronously.
      if (!(await refused.isVisible())) return;
    }
    const why = (await refused.textContent().catch(() => null)) ?? 'refused';
    // Recorder refusal: in the helper output too, with the field it names (e2e logs).
    const field = /"([^"]+)"/.exec(why)?.[1];
    refusals.push({ reason: why, ...(field ? { field } : {}) });
    console.log(`[recorder refusal] field=${field ?? '?'} reason=${why}`);
    if (attempt >= attempts)
      throw new Error(`Recorder refused the right-click ${attempts} times: ${why}`);
    await target.page().waitForTimeout(500); // let the page settle before aiming again
  }
}

/** A plain left-click, recorded as a button click when "Record clicks" is on. */
export async function recordViaClick(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.click();
}

/**
 * Quick add the way a user does it: right-click the element, pick *Set value…* / *Assert value…* /
 * *Click*, choose the action, fill in the value (unless `value` is undefined: keep what the
 * popover offers), then *Save & Run*. Returns the result chip's text, or '' with
 * `wait: false` (returns as soon as Save & Run is clicked). Used by tests and e2e.
 */
export async function recordViaQuickAdd(
  target: Locator,
  action: 'setValue' | 'addAssertion' | 'clickElement',
  value?: string,
  interaction?: QuickInteraction,
  { wait = true }: { wait?: boolean } = {},
): Promise<string> {
  await recordViaMenu(target, action);
  const handle = await target.elementHandle();
  const frame = (await handle?.ownerFrame()) ?? target.page();
  await handle?.dispose();
  const pop = frame.locator('saral-recorder').getByRole('dialog', { name: 'Quick add' });
  const run = pop.getByRole('button', { name: 'Save & Run' });
  await run.waitFor({ timeout: 30_000 });
  const word: Record<QuickInteraction, string> = {
    set: 'Set',
    select: 'Select',
    assert: 'Assert',
    click: 'Click',
  };
  if (interaction) await pop.getByRole('button', { name: word[interaction], exact: true }).click();
  if (value !== undefined) {
    const input = pop.getByLabel(/^(Value|Expected value)$/);
    if ((await input.evaluate((e) => e.tagName)) === 'SELECT') await input.selectOption(value);
    else if ((await input.getAttribute('type')) === 'checkbox')
      await input.setChecked(value === 'true');
    else await input.fill(value);
  }
  await run.click();
  if (!wait) return '';
  // The chip says "Running · 1.2 s" (with Stop) first, then ✓ / ✗ with the step's result.
  const chip = frame
    .locator('saral-recorder')
    .getByRole('status', { name: 'Step result' })
    .filter({ hasText: /^[✓✗]/ });
  await chip.waitFor({ state: 'visible', timeout: 120_000 });
  return (await chip.textContent()) ?? '';
}
