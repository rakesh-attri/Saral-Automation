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

interface RawItem {
  field: string | null;
  label: string;
  required: boolean;
  hasControl: boolean;
  hasInlineEdit: boolean;
}
interface RawSection {
  heading: string;
  dynamic: boolean;
  items: RawItem[];
}

/**
 * Reads the record page's layout from the DOM: section headings in document order, then the
 * layout items of each section with their field API name (`data-target-selection-name`, else the
 * label through `labels`), required marker and whether the field can be edited.
 */
export async function readPageLayout(page: Surface, opts: ReadLayoutOptions): Promise<PageLayout> {
  const scope = (await activeScope(page)).locator;
  const raw: RawSection[] = await scope.evaluate((root) => {
    const SECTION =
      'records-record-layout-section, flexipage-field-section2, force-record-layout-section';
    const ITEM =
      'records-record-layout-item, record_flexipage-record-field, force-record-layout-item';
    const clean = (t: string | null | undefined) =>
      (t ?? '')
        .replace(/\s+/g, ' ')
        .replace(/^\*\s*/, '')
        .trim();
    // Every element under `node`, through open shadow roots, in document order.
    const all = (node: Element, sel: string): Element[] => {
      const out: Element[] = [];
      const walk = (n: Element | ShadowRoot) => {
        for (const el of Array.from(n.children)) {
          if (el.matches(sel)) out.push(el);
          walk(el);
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      };
      walk(node);
      return out;
    };
    const first = (node: Element, sel: string) => all(node, sel)[0] ?? null;
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    };
    const sections = all(root, SECTION).filter(visible);
    // Nested section components (a section inside a section's shadow tree): keep the outer one.
    const outer = sections.filter((s) => !sections.some((o) => o !== s && o.contains(s)));
    return outer.map((sec) => {
      const head =
        first(sec, 'h3 .test-id__section-header-title') ??
        first(sec, 'h3') ??
        first(sec, '.slds-section__title');
      const items = all(sec, ITEM).filter(visible);
      const top = items.filter((i) => !items.some((o) => o !== i && o.contains(i)));
      return {
        heading: clean(head?.textContent),
        dynamic: sec.tagName.toLowerCase().startsWith('flexipage-'),
        items: top
          .map((item) => {
            const selEl = item.matches('[data-target-selection-name]')
              ? item
              : first(item, '[data-target-selection-name^="sfdc:RecordField."]');
            const sel = selEl?.getAttribute('data-target-selection-name') ?? '';
            const field = sel.startsWith('sfdc:RecordField.')
              ? (sel.split('.').pop() ?? null)
              : null;
            const labelEl = first(
              item,
              'label, .slds-form-element__label, .test-id__field-label, legend',
            );
            const label = clean(item.getAttribute('field-label') ?? labelEl?.textContent);
            const required =
              !!first(item, 'abbr.slds-required, [required], [aria-required="true"]') ||
              /^\s*\*/.test(labelEl?.textContent ?? '');
            const hasControl = !!first(
              item,
              'input:not([type="hidden"]), textarea, select, [role="combobox"], [contenteditable="true"]',
            );
            const hasInlineEdit = !!first(
              item,
              'button[title^="Edit"], button.inline-edit-trigger, button[class*="inline-edit"]',
            );
            return { field, label, required, hasControl, hasInlineEdit };
          })
          .filter((i) => i.field || i.label),
      };
    });
  });
  const view = opts.mode === 'view';
  const labels = opts.labels ?? {};
  return {
    kind: raw.some((s) => s.dynamic) ? 'dynamicForms' : 'layout',
    sections: raw.map((s) => ({
      heading: s.heading,
      fields: s.items.map((i) => ({
        field: i.field ?? labels[i.label] ?? i.label,
        label: i.label,
        required: view ? null : i.required,
        readOnly: view ? !i.hasInlineEdit : !i.hasControl,
      })),
    })),
  };
}
