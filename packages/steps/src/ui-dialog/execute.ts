import { AssertionFailedError, type StepExecutor } from '@saral/engine';
import type { UiDialogStep } from '@saral/model';
import { describe, schema } from './schema';

/**
 * Handle Dialog: arms an answer for the next native dialog (alert, confirm, prompt) on the active
 * page. A later step raises it; when the message differs from `expectedMessage`, the dialog is
 * dismissed and that later step fails with both texts.
 */
export const uiDialog: StepExecutor<UiDialogStep> = {
  type: 'ui.dialog',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.requirePage();
    const expected =
      step.expectedMessage === undefined ? undefined : ctx.text(step.expectedMessage).trim();
    const prompt = step.promptText === undefined ? undefined : ctx.text(step.promptText);
    ctx.handleNextDialog(
      page,
      (d) => {
        const message = d.message().trim();
        if (expected === undefined || message === expected) return null;
        return new AssertionFailedError(
          `Dialog message: expected "${expected}" but the ${d.type()} said "${message}"`,
          message,
          expected,
        );
      },
      async (d) => {
        ctx.log(`${d.type()} "${d.message()}": ${step.response}`);
        if (step.response === 'accept') await d.accept(prompt);
        else await d.dismiss();
      },
    );
    return { output: step.response };
  },
};
