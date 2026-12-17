import type { Surface } from './frame';
import { activeScope } from './scope';

/** One field as the record page shows it. `required` is null where the page does not show it (view mode). */
export interface PageLayoutField {
  field: string;
  label: string;
  required: boolean | null;
  readOnly: boolean;
}

export interface PageLayoutSection {
  heading: string;
  fields: PageLayoutField[];
}

/** The sections and fields of the record page in the active scope, in page order. */
export interface PageLayout {
  /** `layout`: a page layout (record layout items); `dynamicForms`: a Lightning record page's field sections. */
  kind: 'layout' | 'dynamicForms';
  sections: PageLayoutSection[];
}

export interface ReadLayoutOptions {
  /** Page Context mode: `view` reads read-only from the inline edit buttons and skips required. */
  mode: string | undefined;
  /** Field label → API name, for items without a field id (Dynamic Forms). */
  labels?: Record<string, string>;
}

const SECTIONS = [
  'records-record-layout-section',
  'flexipage-field-section2',
  'force-record-layout-section',
] as const;
/** Per section kind, its layout items (Dynamic Forms fields may wrap a record layout item). */
const ITEMS = [
  'records-record-layout-item',
  'record_flexipage-record-field',
  'force-record-layout-item',
] as const;
const CONTROL =
  'input:not([type="hidden"]), textarea, select, [role="combobox"], [contenteditable="true"]';
const INLINE_EDIT = 'button[title^="Edit"], button.inline-edit-trigger';
const REQUIRED = 'abbr.slds-required, [required], [aria-required="true"]';

const clean = (t: string | null | undefined) =>
  (t ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\*\s*/, '')
    .trim();

/**
 * Reads the record page's layout from the DOM: section headings in page order, then the layout
 * items of each section with their field API name (`data-target-selection-name`, else the label
 * through `labels`), required marker and whether the field can be edited. Uses locators, which
 * reach into the Lightning components' shadow trees.
 */
export async function readPageLayout(page: Surface, opts: ReadLayoutOptions): Promise<PageLayout> {
  const scope = (await activeScope(page)).locator;
  const view = opts.mode === 'view';
  const labels = opts.labels ?? {};
  let kind: PageLayout['kind'] = 'layout';
  let sel: string | null = null;
  for (const s of SECTIONS)
    if ((await scope.locator(s).filter({ visible: true }).count()) > 0) {
      sel = s;
      break;
    }
  if (!sel) return { kind, sections: [] };
  if (sel.startsWith('flexipage-')) kind = 'dynamicForms';
  const sections = scope.locator(sel).filter({ visible: true });
  const out: PageLayoutSection[] = [];
  for (let i = 0; i < (await sections.count()); i++) {
    const sec = sections.nth(i);
    const head = sec.locator('h3, .slds-section__title').first();
    const heading = (await head.count())
      ? clean(await head.innerText({ timeout: 1000 }).catch(() => ''))
      : '';
    let items = sec.locator(ITEMS[0]);
    for (const it of kind === 'dynamicForms' ? [ITEMS[1], ITEMS[0]] : ITEMS) {
      const l = sec.locator(it);
      if ((await l.count()) > 0) {
        items = l;
        break;
      }
    }
    const fields: PageLayoutField[] = [];
    for (let j = 0; j < (await items.count()); j++) {
      const item = items.nth(j);
      if (!(await item.isVisible().catch(() => false))) continue;
      const idEl = item.locator('[data-target-selection-name^="sfdc:RecordField."]').first();
      const id = (await idEl.count())
        ? ((await idEl.getAttribute('data-target-selection-name').catch(() => null)) ?? '')
        : '';
      const fromId = id ? (id.split('.').pop() ?? '') : '';
      const labelEl = item.locator(
        'label, .slds-form-element__label, .test-id__field-label, legend',
      );
      const rawLabel = (await labelEl.count())
        ? await labelEl
            .first()
            .innerText({ timeout: 1000 })
            .catch(() => '')
        : '';
      const label = clean((await item.getAttribute('field-label').catch(() => null)) ?? rawLabel);
      if (!fromId && !label) continue; // blank space
      const required = (await item.locator(REQUIRED).count()) > 0 || /^\s*\*/.test(rawLabel);
      const editable = view
        ? (await item.locator(INLINE_EDIT).count()) > 0
        : (await item.locator(CONTROL).count()) > 0;
      fields.push({
        field: fromId || labels[label] || label,
        label,
        required: view ? null : required,
        readOnly: !editable,
      });
    }
    out.push({ heading, fields });
  }
  return { kind, sections: out };
}

/**
 * Tag names of the Lightning record pages rendered on the page (Lightning renders a page as
 * `forcegenerated-flexipage_<page>_<object>__<mode>_js___lmt___<n>`), looked up through shadow
 * roots. Lower case.
 */
export async function renderedLightningPages(page: Surface): Promise<string[]> {
  return page.evaluate(() => {
    const tags = new Set<string>();
    const walk = (root: Document | ShadowRoot) => {
      for (const el of Array.from(root.querySelectorAll('*'))) {
        const tag = el.tagName.toLowerCase();
        if (tag.startsWith('forcegenerated-flexipage_')) tags.add(tag);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    return [...tags];
  });
}

/**
 * Which of the named Lightning pages a rendered page tag belongs to (case-insensitive; the
 * longest name wins when one name is a prefix of another).
 */
export function matchLightningPage(
  tags: readonly string[],
  object: string,
  names: readonly string[],
): string | null {
  const obj = object.toLowerCase();
  const hits = names.filter((n) => {
    const key = `forcegenerated-flexipage_${n.toLowerCase()}_${obj}__`;
    return tags.some((t) => t.startsWith(key));
  });
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}
