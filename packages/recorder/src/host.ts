import type { BrowserContext, Frame, Locator } from 'playwright';
import { RawCaptureSchema, type MenuAction, type RawCapture, type RecorderState } from './capture';
import { RECORDER_SCRIPT } from './inject';

export type CaptureHandler = (capture: RawCapture, frame: Frame) => void | Promise<void>;
/** A right-click the recorder refused (the page moved between aiming and clicking). */
export type WarningHandler = (message: string) => void;

const MENU_LABEL: Record<MenuAction, string> = {
  addStep: 'Add to test',
  addAssertion: 'Add assertion',
  checkLayout: 'Check page layout',
  refreshLocators: 'Refresh locators',
  inspect: 'Inspect',
};

export interface AttachedRecorder {
  /** Turns hover highlight and the right-click menu on/off in every open page. */
  setEnabled(on: boolean): Promise<void>;
  /** Records left-clicks on buttons (captures with action `click`) in every page, now and later. */
  setRecordClicks(on: boolean): Promise<void>;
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
): Promise<AttachedRecorder> {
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
  return {
    state,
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
  __saralRecorder?: { enable(on: boolean): void; setRecordClicks(on: boolean): void };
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
