import type { Page } from 'playwright';
import { lightningIdle, type RunContext, type StepExecutor } from '@saral/engine';
import type { NavigateTarget, UiNavigateStep } from '@saral/model';
import { describe, schema } from './schema';

const ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** Targets that open a URL (everything except the history targets). */
export type UrlTarget = Exclude<NavigateTarget, { kind: 'refresh' | 'back' | 'forward' }>;

export const isHistoryTarget = (
  to: NavigateTarget,
): to is Extract<NavigateTarget, { kind: 'refresh' | 'back' | 'forward' }> =>
  to.kind === 'refresh' || to.kind === 'back' || to.kind === 'forward';

/** Lightning path for a navigation target (values already evaluated). */
export function navigatePath(
  to: UrlTarget,
  values: { recordId?: string; url?: string; recordTypeId?: string | null; appId?: string } = {},
): string {
  switch (to.kind) {
    case 'app':
      return `/lightning/app/${encodeURIComponent(values.appId ?? to.app)}`;
    case 'objectHome':
      return `/lightning/o/${to.object}/home`;
    case 'list':
      return `/lightning/o/${to.object}/list${to.filter ? `?filterName=${encodeURIComponent(to.filter)}` : ''}`;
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

/** `ns__Name` or an app id (`06m…`) is used as-is in the URL. */
export const QUALIFIED_APP = /__|^06m[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;

/** Plain app developer name or label → app id through the metadata app list. */
async function appId(ctx: RunContext, conn: string, app: string): Promise<string> {
  const apps = await (await ctx.metadata(conn)).components('app');
  const lower = app.toLowerCase();
  const hit =
    apps.find((a) => a.name.toLowerCase() === lower) ??
    apps.find((a) => a.label.toLowerCase() === lower);
  if (!hit) throw new Error(`No Lightning app "${app}" (${apps.map((a) => a.name).join(', ')})`);
  return hit.id;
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

/**
 * Opens a URL target in the page: evaluates its expressions, resolves app / record type ids, steps
 * through the new-record modal, and waits for Lightning to settle. Logs `goto <path>`.
 */
export async function openTarget(
  ctx: RunContext,
  page: Page,
  connection: string,
  to: UrlTarget,
  timeoutMs: number,
): Promise<string> {
  const values: Parameters<typeof navigatePath>[1] = {};
  if (to.kind === 'record') values.recordId = ctx.text(to.recordId).trim();
  if (to.kind === 'url') values.url = ctx.text(to.url).trim();
  if (to.kind === 'app') {
    const app = ctx.text(to.app).trim();
    if (!QUALIFIED_APP.test(app)) values.appId = await appId(ctx, connection, app);
  }
  if (to.kind === 'new' && to.recordType)
    values.recordTypeId = await recordTypeId(ctx, connection, to.object, ctx.text(to.recordType));
  const target = new URL(
    navigatePath(to, values),
    page.url().startsWith('http') ? page.url() : undefined,
  );
  ctx.log(`goto ${target.pathname}${target.search}`);
  // Not the `load` event: Lightning (console apps especially) can hold it back with long-lived
  // requests. The URL check and Lightning idle below are what mean "the page is there".
  await page.goto(target.toString(), { timeout: timeoutMs, waitUntil: 'domcontentloaded' });
  if (target.pathname.startsWith('/lightning'))
    await page.waitForURL(/\/lightning\//, { timeout: timeoutMs });
  if (to.kind === 'new')
    await settleNewRecordModal(page, timeoutMs, to.recordType ? ctx.text(to.recordType) : null);
  await lightningIdle(page, { timeoutMs: Math.min(timeoutMs, 15_000) });
  return page.url();
}

/** Navigate history: reload, back or forward (Lightning moves within one document, so no response is expected). */
async function moveInHistory(
  ctx: RunContext,
  page: Page,
  kind: 'refresh' | 'back' | 'forward',
  timeoutMs: number,
): Promise<string> {
  const before = page.url();
  ctx.log(kind === 'refresh' ? 'reload' : `history ${kind}`);
  if (kind === 'refresh') await page.reload({ timeout: timeoutMs });
  else {
    if (kind === 'back') await page.goBack({ timeout: timeoutMs });
    else await page.goForward({ timeout: timeoutMs });
    // Same-document moves resolve before the URL changes; give it a moment to update.
    await page
      .waitForURL((u) => u.toString() !== before, { timeout: Math.min(timeoutMs, 5_000) })
      .catch(() => ctx.log(`history ${kind}: the URL did not change`));
  }
  await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs });
  await lightningIdle(page, { timeoutMs: Math.min(timeoutMs, 15_000) });
  return page.url();
}

export const uiNavigate: StepExecutor<UiNavigateStep> = {
  type: 'ui.navigate',
  schema,
  describe,
  async execute(step, ctx) {
    const page = await ctx.useConnection(step.connection);
    const url = isHistoryTarget(step.to)
      ? await moveInHistory(ctx, page, step.to.kind, step.waits.timeoutMs)
      : await openTarget(ctx, page, step.connection, step.to, step.waits.timeoutMs);
    return { output: url };
  },
};
