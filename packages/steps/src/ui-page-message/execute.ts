import {
  assertValue,
  check,
  MESSAGE_CLOSE,
  SAVE_ERRORS,
  takeToasts,
  TOAST,
  type StepExecutor,
} from '@saral/engine';
import { flatTexts } from '@saral/locators';
import type { UiPageMessageStep } from '@saral/model';
import type { Page } from 'playwright';
import { describe, schema } from './schema';

export { TOAST };

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Source = UiPageMessageStep['source'];

/** Text of every visible message of `source`, joined with ` | ` (empty when there is none). */
export async function pageMessages(page: Page, source: Source): Promise<string> {
  const loc = page.locator(source === 'toast' ? TOAST : SAVE_ERRORS).filter({ visible: true });
  // Through shadow roots: the error dialog's list is inside records-record-edit-error's.
  const texts = await flatTexts(loc).catch(() => [] as string[]);
  return [...new Set(texts.filter(Boolean))].join(' | ');
}

/**
 * Closes the visible messages of `source`: the toasts, or the "We hit a snag" error dialog.
 * Returns how many close buttons were clicked.
 */
export async function closeMessages(page: Page, source: Source): Promise<number> {
  const close = page.locator(MESSAGE_CLOSE[source]).filter({ visible: true });
  let n = 0;
  for (const b of await close.all())
    if (
      await b.click({ timeout: 2000 }).then(
        () => true,
        () => false,
      )
    )
      n++;
  return n;
}

/**
 * Check Salesforce message (`ui.pageMessage`): checks, reads or closes the toast or the form's
 * error dialog / page and field errors. A check polls until it holds or the step's wait time is
 * up (toasts appear after the save round trip), then fails with the last text seen.
 */
export const uiPageMessage: StepExecutor<UiPageMessageStep> = {
  type: 'ui.pageMessage',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.requirePage();
    const deadline = Date.now() + Math.max(500, step.waits.timeoutMs - 500);
    const what = step.source === 'toast' ? 'toast' : 'Salesforce error';
    if (step.action === 'close') {
      // Wait for the message to show, then close it.
      while (!(await pageMessages(page, step.source)) && Date.now() < deadline) await pause(250);
      const n = await closeMessages(page, step.source);
      if (!n) throw new Error(`No ${what} to close`);
      ctx.log(`closed ${n} ${what}${n === 1 ? '' : 's'}`);
      return {};
    }
    const expected = step.expected === undefined ? undefined : ctx.text(step.expected);
    const opts = { ignoreCase: step.ignoreCase, locale: step.locale };
    // Toasts: those showing now plus those that showed (and closed) since the last check.
    const recorded: string[] = [];
    const read = async () => {
      const now = await pageMessages(page, step.source);
      if (step.source !== 'toast') return now;
      recorded.push(...(await takeToasts(page)));
      return [...new Set([...recorded, ...now.split(' | ')].filter(Boolean))].join(' | ');
    };
    let actual = await read();
    if (step.action === 'read') {
      while (!actual && Date.now() < deadline) {
        await pause(250);
        actual = await read();
      }
      return { output: actual };
    }
    while (!check(actual, step.op, expected, opts) && Date.now() < deadline) {
      await pause(250);
      actual = await read();
    }
    assertValue(actual, step.op, expected, what, opts);
    if (step.dismiss) await closeMessages(page, step.source);
    return { output: actual };
  },
};
