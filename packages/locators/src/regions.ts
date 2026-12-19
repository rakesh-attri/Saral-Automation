import type { Locator } from 'playwright';
import type { Surface } from './frame';
import { CONSOLE_TAB_SELECTOR, PAGE_SELECTOR } from './scope';
import type { ScopeKind, StrategyName } from './types';

/**
 * Record page regions (M12a-5): the Record header title, Highlights fields, the Path and related
 * list headers. They are found by role and label inside the highlights panel / path / card, never
 * by a stored selector.
 */

/** The highlights panel (record header) of a Lightning record page. */
export const HIGHLIGHTS = 'records-highlights2';
/** A field of the highlights panel; its label is a `.slds-text-title` in its shadow root. */
export const HIGHLIGHTS_ITEM = 'records-highlights-details-item';
export const PATH = '.slds-path';

const css = (s: string) => s.replace(/["\\]/g, '\\$&');

/**
 * Where the record page itself is: the active console sub-tab or page, ignoring open modals (the
 * header stays under an edit modal and is still the record's header).
 */
export async function recordScope(page: Surface): Promise<{ kind: ScopeKind; locator: Locator }> {
  const sub = page.locator(CONSOLE_TAB_SELECTOR).filter({ visible: true });
  if ((await sub.count()) > 0) return { kind: 'consoleTab', locator: sub.last() };
  const active = page.locator(PAGE_SELECTOR).filter({ visible: true });
  if ((await active.count()) > 0) return { kind: 'page', locator: active.first() };
  return { kind: 'page', locator: page.locator('body') };
}

export type RegionCandidate = (scope: Locator) => Locator;

/** Record header title: the primary field slot, then the page header's level-1 heading. */
export const HEADER_CHAIN: [StrategyName, RegionCandidate[]][] = [
  [
    'recordHeader',
    [
      (s) => s.locator(`${HIGHLIGHTS} [slot="primaryField"]`),
      (s) => s.locator(`${HIGHLIGHTS} h1`),
      (s) => s.locator('.slds-page-header_record-home').getByRole('heading', { level: 1 }),
    ],
  ],
];

/** A highlights field by its label (compact layout item label, else the field label). */
export function highlightsChain(label: string): [StrategyName, RegionCandidate[]][] {
  return [
    [
      'highlightsLabel',
      [
        (s) =>
          s
            .locator(HIGHLIGHTS_ITEM)
            .filter({ has: s.page().locator(`.slds-text-title[title="${css(label)}"]`) }),
        (s) =>
          s.locator(HIGHLIGHTS_ITEM).filter({ has: s.page().getByText(label, { exact: true }) }),
      ],
    ],
  ];
}

/** A path stage by name, or the current stage when no name is given. */
export function pathChain(stage: string | undefined): [StrategyName, RegionCandidate[]][] {
  if (stage)
    return [
      [
        'pathStage',
        [
          (s) => s.locator(PATH).getByRole('option', { name: stage, exact: true }),
          (s) => s.locator(PATH).getByRole('tab', { name: stage, exact: true }),
          (s) =>
            s.locator(`${PATH} .slds-path__item`).filter({
              has: s.page().locator('.slds-path__title').getByText(stage, { exact: true }),
            }),
        ],
      ],
    ];
  return [
    [
      'pathStage',
      [
        (s) => s.locator(`${PATH} .slds-path__item.slds-is-current`),
        (s) => s.locator(PATH).locator('[aria-selected="true"]'),
      ],
    ],
  ];
}

/** A related list's header link, by relationship name (View All link) or by its title. */
export function relatedListHeaderChain(relationship: string): [StrategyName, RegionCandidate[]][] {
  return [
    [
      'relatedListHeader',
      [
        (s) => s.locator(`.slds-card__header-title a[href*="/related/${css(relationship)}/view"]`),
        (s) =>
          s
            .locator('article.slds-card')
            .filter({
              has: s.page().locator(`.slds-card__header-title [title="${css(relationship)}"]`),
            })
            .locator('.slds-card__header-title a')
            .first(),
      ],
    ],
  ];
}

/** Text of every element `loc` matches, through shadow roots (innerText skips them). */
export async function flatTexts(loc: Locator): Promise<string[]> {
  return loc.evaluateAll((els: Element[]) => {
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
      if (e instanceof HTMLElement && e.hidden) return '';
      const kids: Node[] =
        e instanceof HTMLSlotElement && e.assignedNodes({ flatten: true }).length
          ? e.assignedNodes({ flatten: true })
          : Array.from((e.shadowRoot ?? e).childNodes);
      const inner = kids.map(flat).join('');
      return /^(p|div|li|br|h\d|strong|ul|label|legend)$/i.test(e.tagName) ? ` ${inner} ` : inner;
    };
    return els.map((e) => flat(e).replace(/\s+/g, ' ').trim());
  });
}

/**
 * The value a region element shows: a highlights item's value (its light-DOM children, without
 * the label), a path item's stage title, otherwise the element's text.
 */
export async function readRegionValue(loc: Locator): Promise<string> {
  return loc.evaluate((el: Element) => {
    const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
    // Text of the flat tree: shadow roots and slotted content included (innerText skips them).
    const flat = (n: Node): string => {
      if (n.nodeType === 3) return n.textContent ?? '';
      if (n.nodeType !== 1) return '';
      const e = n as Element;
      if (
        /^(style|script|template)$/i.test(e.tagName) ||
        e.classList.contains('slds-assistive-text') ||
        e.classList.contains('assistiveText')
      )
        return '';
      const kids: Node[] =
        e instanceof HTMLSlotElement
          ? e.assignedNodes({ flatten: true }).length
            ? e.assignedNodes({ flatten: true })
            : Array.from(e.childNodes)
          : e.shadowRoot
            ? Array.from(e.shadowRoot.childNodes)
            : Array.from(e.childNodes);
      const inner = kids.map(flat).join('');
      return /^(p|div|li|br|h\d|label|legend)$/i.test(e.tagName) ? ` ${inner} ` : inner;
    };
    const text = (e: Element) => clean(flat(e));
    const tag = el.tagName.toLowerCase();
    if (tag === 'records-highlights-details-item')
      return clean(Array.from(el.children).map(text).join(' '));
    const title =
      el.querySelector('.slds-path__title') ??
      el.closest('.slds-path__item')?.querySelector('.slds-path__title');
    if (title) return text(title);
    return text(el);
  });
}
