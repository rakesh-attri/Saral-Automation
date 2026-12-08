import type { Page } from 'playwright';
import { lightningIdle, type RunContext, type StepExecutor } from '@saral/engine';
import type { NavigateTarget, UiNavigateStep } from '@saral/model';
import { describe, schema } from './schema';

const ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** Lightning path for a navigation target (values already evaluated). */
export function navigatePath(
  to: NavigateTarget,
  values: { recordId?: string; url?: string; recordTypeId?: string | null } = {},
): string {
  switch (to.kind) {
    case 'app':
      return `/lightning/app/${encodeURIComponent(to.app)}`;
    case 'objectHome':
      return `/lightning/o/${to.object}/home`;
    case 'new':
      return `/lightning/o/${to.object}/new${values.recordTypeId ? `?recordTypeId=${values.recordTypeId}` : ''}`;
    case 'record': {
      const id = values.recordId ?? to.recordId;
      if (!ID.test(id)) throw new Error(`"${id}" is not a Salesforce record id`);
      return `/lightning/r/${to.object}/${id}/${to.mode}`;
    }
    case 'url':
      return values.url ?? to.url;
  }
}

async function recordTypeId(
  ctx: RunContext,
  conn: string,
  object: string,
  name: string,
): Promise<string> {
  const meta = await (await ctx.metadata(conn)).getObject(object);
  const rt = meta.recordTypes.find(
    (r) => r.id === name || r.name.toLowerCase() === name.toLowerCase(),
  );
  if (!rt)
    throw new Error(
      `${object} has no record type "${name}" (${meta.recordTypes.map((r) => r.name).join(', ')})`,
    );
  return rt.id;
}

/** New-record modal: steps through the record type chooser if Salesforce shows it. */
export async function settleNewRecordModal(
  page: Page,
  timeoutMs: number,
  recordTypeLabel?: string | null,
): Promise<void> {
  const dialog = page
    .locator('.uiModal.open, section[role="dialog"], div[role="dialog"]')
    .filter({ visible: true })
    .last();
  const input = dialog
    .locator('input:not([type="radio"]), textarea, button[role="combobox"]')
    .filter({ visible: true })
    .first();
  const chooser = dialog.getByText('Select a record type').filter({ visible: true });
  await input.or(chooser).first().waitFor({ timeout: timeoutMs });
  if ((await chooser.count()) === 0) return;
  if (recordTypeLabel) await dialog.getByText(recordTypeLabel, { exact: true }).first().click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog
    .locator('input:not([type="radio"])')
    .filter({ visible: true })
    .first()
    .waitFor({ timeout: timeoutMs });
}

export const uiNavigate: StepExecutor<UiNavigateStep> = {
  type: 'ui.navigate',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.useConnection(step.connection);
    const to = step.to;
    const values: Parameters<typeof navigatePath>[1] = {};
    if (to.kind === 'record') values.recordId = ctx.text(to.recordId).trim();
    if (to.kind === 'url') values.url = ctx.text(to.url).trim();
    if (to.kind === 'new' && to.recordType)
      values.recordTypeId = await recordTypeId(
        ctx,
        step.connection,
        to.object,
        ctx.text(to.recordType),
      );
    const target = new URL(
      navigatePath(to, values),
      page.url().startsWith('http') ? page.url() : undefined,
    );
    ctx.log(`goto ${target.pathname}${target.search}`);
    await page.goto(target.toString(), { timeout: step.waits.timeoutMs });
    if (target.pathname.startsWith('/lightning'))
      await page.waitForURL(/\/lightning\//, { timeout: step.waits.timeoutMs });
    if (to.kind === 'new')
      await settleNewRecordModal(
        page,
        step.waits.timeoutMs,
        to.recordType ? ctx.text(to.recordType) : null,
      );
    await lightningIdle(page, { timeoutMs: Math.min(step.waits.timeoutMs, 15_000) });
    return { output: page.url() };
  },
};
