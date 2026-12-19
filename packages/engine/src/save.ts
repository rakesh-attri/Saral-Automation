import type { Page } from 'playwright';
import { activeScope } from '@saral/locators';
import { peekToasts } from './toasts';

/** Page-level error box and field errors of a Lightning record form. */
export const SAVE_ERRORS =
  'records-record-edit-error, .pageLevelErrors, .forceFormPageError, [role="dialog"] .slds-theme_error, lightning-input-field .slds-form-element__help, .slds-has-error .slds-form-element__help';

/**
 * Close buttons of Salesforce messages (M12a-5): the toast's close, the "We hit a snag" error
 * dialog's *Close error dialog*. One place for the Engine, the steps and the Saral Recorder.
 */
export const MESSAGE_CLOSE = {
  toast: 'button[title="Close"], .toastClose, .slds-notify__close button',
  pageError:
    'button[title="Close error dialog"], .slds-popover__close button, records-record-edit-error-header button',
} as const;

/** The error dialog Lightning opens over a record form after a failed save ("We hit a snag."). */
export const ERROR_DIALOG = '[role="dialog"]:has(records-record-edit-error)';

/** Lightning toasts (the notification container in the page corner). */
export const TOAST = '.forceToastMessage, .slds-notify_toast, .toastMessage';

/** The highlights panel at the top of a record page. */
export const RECORD_HEADER =
  'records-highlights2, records-lwc-highlights-panel, records-record-layout-header, force-highlights-panel';

const SUCCESS_TOAST = /\b(was (created|saved)|saved|created)\b/i;
const ERROR_TOAST = /\b(error|couldn't|could not|failed|review the errors)\b/i;
/** Any record page URL: `/lightning/r/{Obj}/{id}/…` or `/lightning/r/{id}/…`. */
const RECORD_PATH = /\/lightning\/r\/(?:(\w+)\/)?([a-zA-Z0-9]{15,18})(?:\/|$)/;
const ID_IN_HREF =
  /\/lightning\/r\/(?:(\w+)\/)?([a-zA-Z0-9]{15,18})\b|\/([a-zA-Z0-9]{15,18})(?:[/?#]|$)/;

/** What the page looked like just before Save was clicked. */
export interface SaveBaseline {
  url: string;
  toasts: number;
  header: boolean;
}

export type SaveSignal = 'toast' | 'url' | 'header';

export type SaveOutcome =
  | { ok: true; via: SaveSignal; recordId: string | null; object: string | null; toast?: string }
  | { ok: false; errors: string[] };

export interface SaveWaitOptions {
  /** Page Context mode of the form: `new` / `clone` need a new record, `edit` the same one. */
  mode: string | undefined;
  timeoutMs: number;
  /** An error must stay visible this long to count (Lightning flashes errors while it validates). */
  errorGraceMs?: number;
  /** Ends the wait early (browser closed, session stopped). */
  stopped?: () => boolean;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const clean = (t: string) => t.replace(/\s+/g, ' ').trim();

async function visibleCount(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .filter({ visible: true })
    .count()
    .catch(() => 0);
}

/** Call right before clicking Save. */
export async function saveBaseline(page: Page): Promise<SaveBaseline> {
  return {
    url: page.url(),
    toasts: (await peekToasts(page)).length,
    header: (await visibleCount(page, RECORD_HEADER)) > 0,
  };
}

function recordFromUrl(url: string): { object: string | null; recordId: string } | null {
  const m = RECORD_PATH.exec(new URL(url).pathname);
  return m?.[2] ? { object: m[1] ?? null, recordId: m[2] } : null;
}

async function toastState(
  page: Page,
  base: SaveBaseline,
): Promise<{ text: string; ok: boolean; href: string | null } | null> {
  // Live toasts first (they carry the success theme and the record link), then the recorded
  // texts of toasts that already closed since the click.
  const live = page.locator(TOAST).filter({ visible: true });
  const n = await live.count().catch(() => 0);
  for (let i = n - 1; i >= 0; i--) {
    const el = live.nth(i);
    const text = clean(await el.innerText().catch(() => ''));
    if (!text) continue;
    const info = await el
      .evaluate((node) => {
        const host = node.closest('.slds-notify, .forceToastMessage') ?? node;
        const cls = `${host.className} ${node.className}`;
        const a = node.querySelector('a[href]');
        return { cls: String(cls), href: a ? a.getAttribute('href') : null };
      })
      .catch(() => ({ cls: '', href: null }));
    const success = /theme_success|theme--success|success/i.test(info.cls);
    const error = /theme_error|theme--error|error/i.test(info.cls);
    if (success || (!error && SUCCESS_TOAST.test(text) && !ERROR_TOAST.test(text)))
      return { text, ok: true, href: info.href };
    if (error) return { text, ok: false, href: null };
  }
  const recorded = (await peekToasts(page)).slice(base.toasts);
  const last = recorded.reverse().find((t) => SUCCESS_TOAST.test(t) && !ERROR_TOAST.test(t));
  return last ? { text: last, ok: true, href: null } : null;
}

async function errorTexts(page: Page): Promise<string[]> {
  const loc = page.locator(SAVE_ERRORS).filter({ visible: true });
  if ((await loc.count().catch(() => 0)) === 0) return [];
  // Field errors: prefix the field label when it can be found.
  const texts = await loc
    .evaluateAll((els) =>
      els.map((el) => {
        // Through shadow roots: the error dialog's list lives in records-record-edit-error's.
        const flat = (n: Node): string => {
          if (n.nodeType === 3) return n.textContent ?? '';
          if (n.nodeType !== 1) return '';
          const e = n as Element;
          if (
            /^(style|script|template|button)$/i.test(e.tagName) ||
            e.classList.contains('slds-assistive-text') ||
            e.classList.contains('assistiveText')
          )
            return '';
          const kids: Node[] =
            e instanceof HTMLSlotElement && e.assignedNodes({ flatten: true }).length
              ? e.assignedNodes({ flatten: true })
              : Array.from((e.shadowRoot ?? e).childNodes);
          const inner = kids.map(flat).join('');
          return /^(p|div|li|br|h\d|strong|ul|label|legend)$/i.test(e.tagName)
            ? ` ${inner} `
            : inner;
        };
        const text = flat(el).replace(/\s+/g, ' ').trim();
        const item = el.closest(
          'lightning-input-field, records-record-layout-item, record_flexipage-record-field, .slds-form-element',
        );
        const label = item
          ?.querySelector('label, .slds-form-element__label, legend')
          ?.textContent?.replace(/\s+/g, ' ')
          .replace(/^\*\s*/, '')
          .trim();
        return label && text && !text.startsWith(label) ? `${label}: ${text}` : text;
      }),
    )
    .catch(() => [] as string[]);
  return [...new Set(texts.filter(Boolean))];
}

/**
 * Save detection: after a click on Save, waits for the first sign that the record was saved —
 * a success toast, the record id in the URL, or the record header with no form open — or for
 * page / field errors that stay. Never relies on the redirect alone: Lightning may keep the URL
 * (edit modal, console sub-tab) or show the toast before it navigates.
 */
export async function waitForSaveOutcome(
  page: Page,
  base: SaveBaseline,
  opts: SaveWaitOptions,
): Promise<SaveOutcome> {
  const grace = opts.errorGraceMs ?? 1500;
  const deadline = Date.now() + opts.timeoutMs;
  const needsNew = opts.mode === 'new' || opts.mode === 'clone';
  let errorSince = 0;
  let toastSeen: { text: string; href: string | null } | null = null;
  let toastAt = 0;
  for (;;) {
    if (opts.stopped?.() || page.isClosed()) return { ok: false, errors: ['Page closed'] };
    const url = page.url();
    const rec = recordFromUrl(url);
    const modal = (await activeScope(page).catch(() => null))?.kind === 'modal';
    const urlChanged = url !== base.url;

    // 1. Record id in the URL (a view page, no form open on top).
    if (
      rec &&
      !modal &&
      /\/view(?:[/?#]|$)/.test(new URL(url).pathname) &&
      (!needsNew || urlChanged)
    )
      return {
        ok: true,
        via: toastSeen ? 'toast' : 'url',
        recordId: rec.recordId,
        object: rec.object,
        ...(toastSeen ? { toast: toastSeen.text } : {}),
      };

    // 2. Success toast. The id comes from the toast's record link, else the URL (wait a moment
    //    for the redirect so callers still get an id), else null.
    if (!toastSeen) {
      const t = await toastState(page, base);
      if (t?.ok) {
        toastSeen = { text: t.text, href: t.href };
        toastAt = Date.now();
      } else if (t && !t.ok) {
        const errs = await errorTexts(page);
        return { ok: false, errors: errs.length ? errs : [t.text] };
      }
    }
    if (toastSeen) {
      const fromHref = toastSeen.href ? ID_IN_HREF.exec(toastSeen.href) : null;
      const hrefId = fromHref ? (fromHref[2] ?? fromHref[3] ?? null) : null;
      if (hrefId)
        return {
          ok: true,
          via: 'toast',
          recordId: hrefId,
          object: fromHref?.[1] ?? rec?.object ?? null,
          toast: toastSeen.text,
        };
      if (Date.now() - toastAt > 3000 || Date.now() > deadline)
        return {
          ok: true,
          via: 'toast',
          recordId: rec && (!needsNew || urlChanged) ? rec.recordId : null,
          object: rec?.object ?? null,
          toast: toastSeen.text,
        };
    }

    // 3. A record header that appeared with no form open (new record shown in place, e.g. a
    //    console sub-tab whose URL Lightning updates late). Edit forms close over the same view
    //    page, which signal 1 already covers.
    if (
      needsNew &&
      !modal &&
      (!base.header || urlChanged) &&
      (await visibleCount(page, RECORD_HEADER)) > 0
    ) {
      // The page may have navigated since the URL was read above.
      const now = page.url();
      const r = now !== base.url ? recordFromUrl(now) : null;
      return r
        ? { ok: true, via: 'url', recordId: r.recordId, object: r.object }
        : { ok: true, via: 'header', recordId: null, object: null };
    }

    // Failure: page or field errors that stay visible.
    const errs = await errorTexts(page);
    if (errs.length) {
      errorSince ||= Date.now();
      if (Date.now() - errorSince >= grace) return { ok: false, errors: errs };
    } else errorSince = 0;

    if (Date.now() > deadline)
      return {
        ok: false,
        errors: [
          `Record was not saved within ${opts.timeoutMs} ms (still on ${new URL(url).pathname})`,
        ],
      };
    await pause(200);
  }
}

/** Message for a failed save outcome. */
export function saveFailureMessage(errors: string[]): string {
  return errors.length === 1 && errors[0]?.startsWith('Record was not saved')
    ? errors[0]
    : `Save failed: ${errors.join(' | ') || 'the form shows errors'}`;
}
