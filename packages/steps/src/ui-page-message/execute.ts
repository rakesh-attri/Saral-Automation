import { assertValue, check, takeToasts, type StepExecutor } from '@saral/engine';
import type { UiPageMessageStep } from '@saral/model';
import type { Page } from 'playwright';
import { SAVE_ERRORS } from '../ui-action/execute';
import { describe, schema } from './schema';

/** Lightning toasts (the notification container in the page corner). */
export const TOAST = '.forceToastMessage, .slds-notify_toast, .toastMessage';
const TOAST_CLOSE = 'button[title="Close"], .toastClose, .slds-notify__close button';

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Text of every visible message of `source`, joined with ` | ` (empty when there is none). */
export async function pageMessages(page: Page, source: 'toast' | 'pageError'): Promise<string> {
  const loc = page.locator(source === 'toast' ? TOAST : SAVE_ERRORS).filter({ visible: true });
  const texts = await loc.allInnerTexts().catch(() => [] as string[]);
  return texts
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' | ');
}

/**
 * Page Message: asserts on the toast or the page-level error. Polls until the check holds or
 * the step's wait time is up (toasts appear after the save round trip), then fails with the last
 * text seen.
 */
export const uiPageMessage: StepExecutor<UiPageMessageStep> = {
  type: 'ui.pageMessage',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.requirePage();
    const expected = step.expected === undefined ? undefined : ctx.text(step.expected);
    const opts = { ignoreCase: step.ignoreCase, locale: step.locale };
    const deadline = Date.now() + Math.max(500, step.waits.timeoutMs - 500);
    // Toasts: those showing now plus those that showed (and closed) since the last check.
    const recorded: string[] = [];
    const read = async () => {
      const now = await pageMessages(page, step.source);
      if (step.source !== 'toast') return now;
      recorded.push(...(await takeToasts(page)));
      return [...new Set([...recorded, ...now.split(' | ')].filter(Boolean))].join(' | ');
    };
    let actual = await read();
    while (!check(actual, step.op, expected, opts) && Date.now() < deadline) {
      await pause(250);
      actual = await read();
    }
    assertValue(actual, step.op, expected, step.source === 'toast' ? 'toast' : 'page error', opts);
    if (step.dismiss && step.source === 'toast') {
      const close = page.locator(TOAST).filter({ visible: true }).locator(TOAST_CLOSE);
      for (const b of await close.all()) await b.click({ timeout: 2000 }).catch(() => undefined);
    }
    return { output: actual };
  },
};
