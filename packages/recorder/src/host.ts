import type { BrowserContext, Frame, Locator } from 'playwright';
import { RawCaptureSchema, type CaptureAction, type RawCapture } from './capture';
import { RECORDER_SCRIPT } from './inject';

export type CaptureHandler = (capture: RawCapture, frame: Frame) => void | Promise<void>;

const MENU_LABEL: Record<CaptureAction, string> = {
  addStep: 'Add to test',
  addAssertion: 'Add assertion',
  refreshLocators: 'Refresh locators',
  inspect: 'Inspect',
};

export interface AttachedRecorder {
  /** Turns hover highlight and the right-click menu on/off in every open page. */
  setEnabled(on: boolean): Promise<void>;
}

/**
 * Injects the recorder into every page and frame of the context (now and on every navigation)
 * and routes captures through the `__saralCapture` binding. Invalid payloads are dropped.
 */
export async function attachRecorder(
  context: BrowserContext,
  onCapture: CaptureHandler,
  onInvalid?: (error: Error) => void,
): Promise<AttachedRecorder> {
  await context.exposeBinding('__saralCapture', async (source, payload: unknown) => {
    const parsed = RawCaptureSchema.safeParse(payload);
    if (!parsed.success) {
      onInvalid?.(new Error(`Invalid capture: ${parsed.error.message}`));
      return;
    }
    await onCapture(parsed.data, source.frame);
  });
  await context.addInitScript({ content: RECORDER_SCRIPT });
  // Pages already open before attaching (the Builder's first page) get it right away.
  for (const p of context.pages())
    for (const f of p.frames()) await f.evaluate(RECORDER_SCRIPT).catch(() => undefined);
  let enabled = true;
  return {
    async setEnabled(on) {
      enabled = on;
      for (const p of context.pages())
        for (const f of p.frames())
          await f
            .evaluate(
              (v) => (window as unknown as RecorderWindow).__saralRecorder?.enable(v),
              enabled,
            )
            .catch(() => undefined);
    },
  };
}

interface RecorderWindow {
  __saralRecorder?: { enable(on: boolean): void };
}

/**
 * Drives the recorder the way a user does: right-click the element, then pick the menu item.
 * Used by tests and e2e to record without a human.
 */
export async function recordViaMenu(
  target: Locator,
  action: CaptureAction = 'addStep',
): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.click({ button: 'right' });
  const frame = target.page();
  await frame
    .locator('saral-recorder')
    .getByRole('menuitem', { name: MENU_LABEL[action], exact: true })
    .click();
}
