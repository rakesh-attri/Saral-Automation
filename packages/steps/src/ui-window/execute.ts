import type { StepExecutor } from '@saral/engine';
import type { UiWindowStep } from '@saral/model';
import type { Page } from 'playwright';
import { describe, schema } from './schema';

const open = (pages: Page[]) => pages.filter((p) => !p.isClosed());

/**
 * UI Window: switch to the main (first) or newest window of the browser, close the current one
 * (and return to main), or maximize. `newest` waits for a window other than the current one when
 * a click has only just opened it.
 */
export const uiWindow: StepExecutor<UiWindowStep> = {
  type: 'ui.window',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.requirePage();
    const context = page.context();
    const timeout = Math.max(1000, step.waits.timeoutMs - 500);
    const title = async (p: Page) => `${await p.title().catch(() => '')} (${p.url()})`;
    switch (step.action) {
      case 'main': {
        const main = open(context.pages())[0];
        if (!main) throw new Error('The browser has no open window');
        await ctx.switchPage(main);
        await main.bringToFront();
        ctx.log(`main window: ${await title(main)}`);
        return { output: main.url() };
      }
      case 'newest': {
        let newest = open(context.pages()).at(-1);
        if (!newest || newest === page)
          newest = await context.waitForEvent('page', { timeout }).catch(() => {
            throw new Error(`No new window opened within ${timeout} ms`);
          });
        await newest.waitForLoadState('domcontentloaded', { timeout }).catch(() => undefined);
        await ctx.switchPage(newest);
        await newest.bringToFront();
        ctx.log(`newest window: ${await title(newest)}`);
        return { output: newest.url() };
      }
      case 'close': {
        const pages = open(context.pages());
        if (pages[0] === page && pages.length === 1)
          throw new Error('Close needs another window to return to; this is the only one');
        await page.close();
        const main = open(context.pages())[0];
        if (!main) throw new Error('The browser has no open window');
        await ctx.switchPage(main);
        await main.bringToFront();
        return { output: main.url() };
      }
      case 'maximize': {
        const size = await page.evaluate(() => ({
          width: window.screen.availWidth,
          height: window.screen.availHeight,
        }));
        await page.setViewportSize(size);
        return { output: `${size.width}x${size.height}` };
      }
    }
  },
};
