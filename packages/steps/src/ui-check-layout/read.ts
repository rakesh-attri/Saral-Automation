import type { RunContext } from '@saral/engine';
import { readPageLayout, type PageLayout } from '@saral/locators';
import { baselineMode, type LayoutBaseline, type PageContext } from '@saral/model';
import { openDetailsTab } from '../ui-action/execute';

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The record page Page Context of a layout step, or an error that says what is needed. */
export function recordPage(ctx: RunContext, what: string): PageContext & { object: string } {
  const pc = ctx.pageContext;
  if (!pc || pc.kind !== 'sfRecord' || !pc.object)
    throw new Error(`${what} must be inside a UI Page Context for a record page (sfRecord)`);
  return pc as PageContext & { object: string };
}

/** Record type name or id of the page → record type id (null: the default / master). */
export async function recordTypeId(
  ctx: RunContext,
  conn: string,
  pc: PageContext & { object: string },
): Promise<string | undefined> {
  if (!pc.recordType) return undefined;
  const rt = ctx.text(pc.recordType);
  if (/^012[a-zA-Z0-9]{12,15}$/.test(rt)) return rt;
  const meta = await (await ctx.metadata(conn)).getObject(pc.object);
  const hit = meta.recordTypes.find((r) => r.name === rt);
  if (!hit) throw new Error(`Record type "${rt}" not found on ${pc.object}`);
  return hit.id;
}

/**
 * Reads the record page layout as a Layout baseline. Opens the Details tab on view pages and
 * waits (until `timeoutMs`) for the sections to render.
 */
export async function capturePage(
  ctx: RunContext,
  pc: PageContext & { object: string },
  timeoutMs: number,
): Promise<{ baseline: LayoutBaseline; kind: PageLayout['kind'] }> {
  const page = await ctx.requirePage();
  const conn = ctx.requireActiveConnection();
  const fields = (await (await ctx.metadata(conn)).getObject(pc.object)).fields;
  const labels = Object.fromEntries(fields.map((f) => [f.label, f.apiName]));
  const mode = baselineMode(pc.mode);
  const deadline = Date.now() + Math.max(1000, timeoutMs - 500);
  let read: PageLayout;
  let last = '';
  for (;;) {
    if (mode === 'view') await openDetailsTab(page).catch(() => false);
    read = await readPageLayout(page, { mode: pc.mode ?? undefined, labels });
    const sig = JSON.stringify(read.sections);
    const filled = read.sections.some((s) => s.fields.length > 0);
    // Settled: same reading twice in a row (sections render one after another).
    if (filled && sig === last) break;
    last = sig;
    if (Date.now() > deadline) {
      if (filled) break;
      throw new Error(`No record layout sections found on the page within ${timeoutMs} ms`);
    }
    await pause(400);
  }
  return {
    kind: read.kind,
    baseline: {
      object: pc.object,
      mode,
      recordType: pc.recordType ?? null,
      source: 'page',
      sections: read.sections.map((s) => ({
        heading: s.heading,
        fields: s.fields.map((f) => ({
          field: f.field,
          ...(f.label && f.label !== f.field ? { label: f.label } : {}),
          ...(f.required === null ? {} : { required: f.required }),
          readOnly: f.readOnly,
        })),
      })),
    },
  };
}
