import type { FieldMeta } from '@saral/model';
import type { Locator } from 'playwright';
import { topPage, type Surface } from './frame';
import {
  formatNumber,
  formatPattern,
  isoDate,
  isoTime,
  normalizeNumber,
  parseIso,
  parsePattern,
  type LocaleInfo,
} from './locale';
import type { Resolved } from './types';

export type AdapterKind =
  | 'text'
  | 'picklist'
  | 'multipicklist'
  | 'checkbox'
  | 'date'
  | 'datetime'
  | 'lookup'
  | 'number'
  | 'richtext';

export interface AdapterContext {
  /** The page, or the step's frame (Frame scope). Keyboard: `topPage(c.page)`. */
  page: Surface;
  resolved: Resolved;
  locale: LocaleInfo;
  timeoutMs: number;
}

/**
 * Drives one control family. Values are strings in a canonical, locale-free form:
 * dates `yyyy-MM-dd`, datetimes `yyyy-MM-ddTHH:mm`, numbers `1234.5`, checkboxes `true`/`false`,
 * multipicklists `A;B`, picklists and lookups by visible label.
 */
export interface FieldAdapter {
  kind: AdapterKind;
  set(c: AdapterContext, value: string): Promise<void>;
  clear(c: AdapterContext): Promise<void>;
  read(c: AdapterContext): Promise<string>;
  selectByPosition?(c: AdapterContext, index: number): Promise<string>;
  /** Picklists: the option labels the control offers now (`--None--` left out). */
  options?(c: AdapterContext): Promise<string[]>;
}

/** Element inside the host matching `sel` — or the host itself when the strategy returned the control. */
export function control(c: AdapterContext, sel: string): Locator {
  const { locator, strategy, subField } = c.resolved;
  if (strategy === 'accessibleName') return locator;
  // Page objects may return the control or a container: use a matching descendant, else the host.
  if (strategy === 'pageObject')
    return locator
      .locator(sel)
      .or(locator.and(c.page.locator(sel)))
      .first();
  const root = subField ? locator.locator(`[data-field="${subField}"]`).first() : locator;
  return root.locator(sel).first();
}

const INPUT = 'input:not([type="checkbox"]):not([type="hidden"]), textarea';
const COMBO = 'button[role="combobox"], input[role="combobox"]';
const NONE = /^-+\s*None\s*-+$/i;

const text: FieldAdapter = {
  kind: 'text',
  async set(c, v) {
    await control(c, INPUT).fill(v, { timeout: c.timeoutMs });
  },
  async clear(c) {
    await control(c, INPUT).fill('', { timeout: c.timeoutMs });
  },
  async read(c) {
    const input = control(c, INPUT);
    if ((await input.count()) > 0) return input.inputValue({ timeout: c.timeoutMs });
    return readOnlyText(c);
  },
};

/** Read-mode fallback: the formatted output inside the layout item. */
async function readOnlyText(c: AdapterContext): Promise<string> {
  const out = c.resolved.locator
    .locator(
      'lightning-formatted-text, lightning-formatted-number, lightning-formatted-email, lightning-formatted-phone, lightning-formatted-url, lightning-formatted-rich-text, lightning-formatted-date-time, records-formula-output, .test-id__field-value',
    )
    .first();
  return ((await out.count()) > 0 ? await out.innerText() : '').trim();
}

/** Text of each match including open shadow roots (base-combobox items render labels in shadow DOM). */
export async function deepTexts(loc: Locator): Promise<string[]> {
  // Per element: evaluateAll() over role matches inside slotted content can come back empty.
  const out: string[] = [];
  for (let i = 0, n = await loc.count(); i < n; i++)
    out.push(
      await loc.nth(i).evaluate((e) => {
        const text = (n: Node): string => {
          if (n.nodeType === 3) return n.textContent ?? '';
          const el = n as Element;
          return [...(el.shadowRoot?.childNodes ?? []), ...n.childNodes].map(text).join(' ');
        };
        return text(e).replace(/\s+/g, ' ').trim();
      }),
    );
  return out;
}

/** Opens the dropdown; re-clicks if the listbox did not appear (form still hydrating). */
async function openCombo(c: AdapterContext): Promise<Locator> {
  const combo = control(c, COMBO);
  const until = Date.now() + c.timeoutMs;
  for (;;) {
    await combo.click({ timeout: c.timeoutMs });
    if ((await combo.getAttribute('aria-expanded')) === 'true') return combo;
    try {
      await options(c).first().waitFor({ state: 'visible', timeout: 1500 });
      return combo;
    } catch {
      if (Date.now() > until) return combo;
    }
  }
}

/** Options listbox belonging to the field (rendered inside the base combobox). */
function options(c: AdapterContext): Locator {
  const { locator, strategy, subField } = c.resolved;
  if (strategy === 'accessibleName' || strategy === 'pageObject') {
    // Control-level host: options live in the same combobox; scope via aria-controls when present.
    return c.page.locator('[role="listbox"]').filter({ visible: true }).last().getByRole('option');
  }
  const root = subField ? locator.locator(`[data-field="${subField}"]`).first() : locator;
  return root.getByRole('option');
}

/** Filterable combobox (an editable input) vs. select-only (button or readonly input). */
const typeable = (combo: Locator) =>
  combo.evaluate((e) => e instanceof HTMLInputElement && !e.readOnly && !e.disabled);

async function comboValue(combo: Locator): Promise<string> {
  const tag = await combo.evaluate((e) => e.tagName.toLowerCase());
  const raw = tag === 'input' ? await combo.inputValue() : await combo.innerText();
  const v = raw.trim();
  return NONE.test(v) ? '' : v;
}

const picklist: FieldAdapter = {
  kind: 'picklist',
  async set(c, label) {
    const combo = await openCombo(c);
    if (await typeable(combo)) await combo.fill(label);
    const opt = options(c).filter({ hasText: label });
    const exact = opt.filter({ has: c.page.getByText(label, { exact: true }) });
    await ((await exact.count()) > 0 ? exact : opt).first().click({ timeout: c.timeoutMs });
  },
  async options(c) {
    await openCombo(c);
    const opts = options(c);
    let labels: string[];
    const until = Date.now() + c.timeoutMs;
    do {
      labels = await deepTexts(opts);
      if (labels.some((t) => t && !NONE.test(t))) break;
      await c.page.waitForTimeout(150);
    } while (Date.now() < until);
    await topPage(c.page).keyboard.press('Escape');
    return labels.filter((t) => t && !NONE.test(t));
  },
  async selectByPosition(c, index) {
    await openCombo(c);
    const opts = options(c);
    // Options render asynchronously after the dropdown opens; wait until labels are populated.
    let labels: string[];
    const until = Date.now() + c.timeoutMs;
    do {
      labels = await deepTexts(opts);
      if (labels.some((t) => t && !NONE.test(t))) break;
      await c.page.waitForTimeout(150);
    } while (Date.now() < until);
    const real = labels.map((t, i) => [t, i] as const).filter(([t]) => t && !NONE.test(t));
    const pick = real[index];
    if (!pick)
      throw new Error(`Picklist has ${real.length} values; index ${index} is out of range`);
    await opts.nth(pick[1]).click({ timeout: c.timeoutMs });
    return pick[0];
  },
  async clear(c) {
    const combo = await openCombo(c);
    if (await typeable(combo)) {
      await combo.fill('');
      await topPage(c.page).keyboard.press('Escape');
      return;
    }
    const none = options(c).filter({ hasText: NONE });
    if ((await none.count()) > 0) await none.first().click({ timeout: c.timeoutMs });
    else await topPage(c.page).keyboard.press('Escape');
  },
  async read(c) {
    const combo = control(c, COMBO);
    if ((await combo.count()) === 0) return readOnlyText(c);
    return comboValue(combo);
  },
};

/** Move buttons: by title (Move selection to Chosen / Available), else by position. */
function moveButton(c: AdapterContext, i: 0 | 1): Locator {
  const byTitle = c.resolved.locator.locator(
    `button[title*="${i === 0 ? 'Chosen' : 'Available'}"]`,
  );
  const byPosition = c.resolved.locator
    .locator('lightning-button-icon button, button.slds-button_icon')
    .nth(i);
  return byTitle.or(byPosition).first();
}

/** `lightning-dual-listbox`: first listbox = available, second = chosen; first move button → chosen. */
/**
 * Clicking a dual-listbox option toggles it, and an item moved back keeps its selection,
 * so click until it reports `aria-selected="true"`.
 */
async function selectOption(c: AdapterContext, opt: Locator): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await opt.click({ timeout: c.timeoutMs });
    if ((await opt.getAttribute('aria-selected')) === 'true') return;
  }
}

/** Moves the selected option: the component's keyboard shortcut, falling back to the button. */
async function moveItem(c: AdapterContext, opt: Locator, button: Locator, arrow: string) {
  const name = (await opt.innerText()).trim();
  await opt.press(`ControlOrMeta+${arrow}`);
  const target = c.resolved.locator.getByRole('listbox').nth(arrow === 'ArrowRight' ? 1 : 0);
  const moved = target.getByRole('option', { name, exact: true });
  try {
    await moved.waitFor({ timeout: 1500 });
  } catch {
    await button.click({ timeout: c.timeoutMs });
  }
}

const multipicklist: FieldAdapter = {
  kind: 'multipicklist',
  async set(c, value) {
    await multipicklist.clear(c);
    const lists = c.resolved.locator.getByRole('listbox');
    const moveRight = moveButton(c, 0);
    for (const v of value
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const opt = lists.nth(0).getByRole('option', { name: v, exact: true });
      await selectOption(c, opt);
      await moveItem(c, opt, moveRight, 'ArrowRight');
    }
  },
  async clear(c) {
    const lists = c.resolved.locator.getByRole('listbox');
    const moveLeft = moveButton(c, 1);
    const chosen = lists.nth(1).getByRole('option');
    while ((await chosen.count()) > 0) {
      const before = await chosen.count();
      await selectOption(c, chosen.first());
      await moveItem(c, chosen.first(), moveLeft, 'ArrowLeft');
      if ((await chosen.count()) >= before) throw new Error('Dual listbox did not move the item');
    }
  },
  async read(c) {
    const lists = c.resolved.locator.getByRole('listbox');
    if ((await lists.count()) < 2) return readOnlyText(c);
    const chosen = lists.nth(1).getByRole('option');
    const out: string[] = [];
    for (let i = 0, n = await chosen.count(); i < n; i++)
      out.push((await chosen.nth(i).innerText()).trim());
    return out.join(';');
  },
};

const checkbox: FieldAdapter = {
  kind: 'checkbox',
  async set(c, v) {
    await control(c, 'input[type="checkbox"]').setChecked(/^(true|yes|1|on)$/i.test(v.trim()), {
      timeout: c.timeoutMs,
      force: true, // SLDS hides the native input behind a styled faux checkbox
    });
  },
  async clear(c) {
    await checkbox.set(c, 'false');
  },
  async read(c) {
    const box = control(c, 'input[type="checkbox"]');
    if ((await box.count()) === 0) return readOnlyText(c);
    return String(await box.isChecked());
  },
};

const DATE_INPUT = 'lightning-datepicker input, input';
const date: FieldAdapter = {
  kind: 'date',
  async set(c, v) {
    const input = control(c, DATE_INPUT);
    await input.fill(formatPattern(parseIso(v), c.locale.dateFormat), { timeout: c.timeoutMs });
    await input.press('Tab');
  },
  async clear(c) {
    await control(c, DATE_INPUT).fill('', { timeout: c.timeoutMs });
  },
  async read(c) {
    const raw = (await control(c, DATE_INPUT).inputValue({ timeout: c.timeoutMs })).trim();
    if (!raw) return '';
    const p = parsePattern(raw, c.locale.dateFormat);
    return p ? isoDate(p) : raw;
  },
};

const dateInput = (c: AdapterContext) => control(c, 'lightning-datepicker input');
const timeInput = (c: AdapterContext) => control(c, 'lightning-timepicker input');
const datetime: FieldAdapter = {
  kind: 'datetime',
  async set(c, v) {
    const p = parseIso(v);
    await dateInput(c).fill(formatPattern(p, c.locale.dateFormat), { timeout: c.timeoutMs });
    // The timepicker pre-fills a default time once a date is set; select-all and type over it.
    const t = timeInput(c);
    await t.click({ timeout: c.timeoutMs });
    await t.press('ControlOrMeta+a');
    await t.press('Backspace');
    await t.pressSequentially(formatPattern(p, c.locale.timeFormat));
    await t.press('Tab');
  },
  async clear(c) {
    await dateInput(c).fill('', { timeout: c.timeoutMs });
    await timeInput(c).fill('', { timeout: c.timeoutMs });
  },
  async read(c) {
    const d = (await dateInput(c).inputValue({ timeout: c.timeoutMs })).trim();
    const t = (await timeInput(c).inputValue({ timeout: c.timeoutMs })).trim();
    if (!d && !t) return '';
    const dp = parsePattern(d, c.locale.dateFormat);
    const tp = parsePattern(t, c.locale.timeFormat);
    return dp && tp ? `${isoDate(dp)}T${isoTime(tp)}` : `${d} ${t}`.trim();
  },
};

const LOOKUP_INPUT = 'input[role="combobox"], input';
const lookup: FieldAdapter = {
  kind: 'lookup',
  async set(c, label) {
    if (await lookup.read(c)) await lookup.clear(c);
    const input = control(c, LOOKUP_INPUT);
    await input.click({ timeout: c.timeoutMs });
    await input.fill(label);
    // Results arrive asynchronously; skip "Search…" / "New …" action rows (no record data-value).
    // Prefer a row whose title is exactly the label; "Show All Results for …" rows also contain it.
    const records = options(c)
      .filter({ hasText: label })
      .filter({ hasNotText: /^\s*(Show All Results|Search|New )/ })
      .and(c.page.locator(':not([data-value^="action"]):not([data-value="search"])'));
    const exact = records.filter({ has: c.page.getByText(label, { exact: true }) });
    await records.first().waitFor({ timeout: c.timeoutMs });
    await ((await exact.count()) > 0 ? exact : records).first().click({ timeout: c.timeoutMs });
  },
  async clear(c) {
    const x = c.resolved.locator
      .locator(
        'button[title^="Clear"], button[name="clear"], .slds-pill__remove, lightning-pill button',
      )
      .first();
    if ((await x.count()) > 0 && (await x.isVisible())) await x.click({ timeout: c.timeoutMs });
    else await control(c, LOOKUP_INPUT).fill('', { timeout: c.timeoutMs });
  },
  async read(c) {
    const pill = c.resolved.locator
      .locator('.slds-pill__label, lightning-pill .slds-pill__label, .pillText')
      .filter({ visible: true })
      .first();
    if ((await pill.count()) > 0) return (await pill.innerText()).trim();
    // Aura lookups announce the selection: "… - Current Selection: Name (User)".
    const sel = c.resolved.locator.locator('[aria-label*="Current Selection:"]').first();
    if ((await sel.count()) > 0) {
      const m = /Current Selection:\s*(.+?)(?:\s*\([^)]*\))?$/.exec(
        (await sel.getAttribute('aria-label')) ?? '',
      );
      if (m?.[1]) return m[1].trim();
    }
    const input = control(c, LOOKUP_INPUT);
    if ((await input.count()) === 0) return readOnlyText(c);
    return (await input.inputValue()).trim();
  },
};

const number: FieldAdapter = {
  kind: 'number',
  async set(c, v) {
    await control(c, INPUT).fill(formatNumber(v, c.locale), { timeout: c.timeoutMs });
  },
  async clear(c) {
    await control(c, INPUT).fill('', { timeout: c.timeoutMs });
  },
  async read(c) {
    const input = control(c, INPUT);
    const raw = (await input.count()) > 0 ? await input.inputValue() : await readOnlyText(c);
    return normalizeNumber(raw, c.locale);
  },
};

const RTE = '.ql-editor, [contenteditable="true"]';
/** The editor mounts lazily: click the text area to create the contenteditable, then use it. */
async function editor(c: AdapterContext): Promise<Locator> {
  const ed = control(c, RTE);
  if ((await ed.count()) === 0)
    await c.resolved.locator
      .locator('.slds-rich-text-editor__textarea, .slds-rich-text-area__content')
      .filter({ visible: true })
      .first()
      .click({ timeout: c.timeoutMs });
  await ed.waitFor({ timeout: c.timeoutMs });
  return ed;
}

const richtext: FieldAdapter = {
  kind: 'richtext',
  async set(c, v) {
    await (await editor(c)).fill(v, { timeout: c.timeoutMs });
  },
  async clear(c) {
    await (await editor(c)).fill('', { timeout: c.timeoutMs });
  },
  async read(c) {
    const ed = control(c, RTE);
    if ((await ed.count()) > 0) return (await ed.innerText({ timeout: c.timeoutMs })).trim();
    const out = control(c, 'lightning-formatted-rich-text');
    return (await out.count()) > 0 ? (await out.innerText()).trim() : readOnlyText(c);
  },
};

export const ADAPTERS: Record<AdapterKind, FieldAdapter> = {
  text,
  picklist,
  multipicklist,
  checkbox,
  date,
  datetime,
  lookup,
  number,
  richtext,
};

/** Adapter from the UI API data type; rich text is a TextArea whose DOM holds an editor. */
export async function adapterFor(
  field: FieldMeta | null,
  resolved: Resolved,
): Promise<FieldAdapter> {
  switch (field?.dataType) {
    case 'Picklist':
    case 'ComboBox':
      return picklist;
    case 'MultiPicklist':
      return multipicklist;
    case 'Boolean':
      return checkbox;
    case 'Date':
      return date;
    case 'DateTime':
      return datetime;
    case 'Reference':
      return lookup;
    case 'Currency':
    case 'Double':
    case 'Int':
    case 'Long':
    case 'Percent':
      return number;
    case 'TextArea':
      return (await resolved.locator.locator('lightning-input-rich-text, .ql-editor').count()) > 0
        ? richtext
        : text;
    default:
      return text;
  }
}
