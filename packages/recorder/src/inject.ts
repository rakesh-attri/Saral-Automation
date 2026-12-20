// Runs inside the recorded page (every frame) via addInitScript. Must stay self-contained: it is
// serialised with Function.prototype.toString, so it may not reference anything outside itself.
// The aim guard comes in as a parameter (serialised the same way, see RECORDER_SCRIPT).
import { aimMismatch, type AimCheck } from './aim';

export interface RecorderMenuItem {
  action: string;
  label: string;
  /** Tooltip. */
  tip: string;
}

/**
 * In-page recorder: hover highlight, right-click menu, capture → `window.__saralCapture`.
 * A right-click whose field does not match what was aimed at is refused with a warning
 * (`window.__saralWarn` and an in-page notice) instead of being captured.
 */
export function recorderMain(checkAim: (c: AimCheck) => string | null): void {
  // Browser globals typed loosely on purpose: this file is compiled against Node types only.
  const g = globalThis as any; // eslint-disable-line @typescript-eslint/no-explicit-any -- DOM is not in lib
  const doc = g.document;
  if (!doc || g.__saralRecorder) return;

  const LAYOUT =
    'records-record-layout-item, record_flexipage-record-field, force-record-layout-item, lightning-input-field';
  const MODAL =
    '.uiModal.open .modal-container, section[role="dialog"], div.slds-modal.slds-fade-in-open';
  const RELATED =
    'lst-related-list-single-container, article.forceRelatedListCard, lst-related-list-view-manager, .forceRelatedListSingleContainer';
  const HEADER =
    'records-highlights2, records-lwc-highlights-panel, runtime_platform_actions-actions-ribbon, .forceActionsContainer, .slds-page-header, lst-list-view-manager-header, force-list-view-manager-header';
  // Global navigation (nav bar, App Launcher, utility bar): never recorded as button clicks.
  const GLOBAL_NAV =
    'one-app-nav-bar, .slds-context-bar, one-app-launcher-header, one-appnav, .oneGlobalNav, .slds-global-header, one-utility-bar';
  const FOOTER = '.modal-footer, footer, .slds-modal__footer, .forceModalActionContainer';
  const MENU: (RecorderMenuItem | null)[] = [
    { action: 'setValue', label: 'Set value…', tip: 'Record a step that fills in this field' },
    {
      action: 'addAssertion',
      label: 'Assert value…',
      tip: 'Record a check of the value this field shows now',
    },
    { action: 'clickElement', label: 'Click', tip: 'Record a click on this element' },
    null,
    {
      action: 'addStep',
      label: 'Open in Recorder',
      tip: 'Open this element in the Saral Recorder with every option',
    },
    {
      action: 'checkLayout',
      label: 'Check page layout',
      tip: 'Add a step that checks this page against its layout',
    },
    { action: 'refreshLocators', label: 'Refresh locators', tip: 'Find this element again' },
    { action: 'inspect', label: 'Inspect', tip: 'Log what was captured to the console' },
  ];
  const QUICK = ['setValue', 'addAssertion', 'clickElement'];
  const ACTION_WORD: Record<string, string> = {
    set: 'Set',
    select: 'Select',
    assert: 'Assert',
    click: 'Click',
  };

  /* eslint-disable @typescript-eslint/no-explicit-any -- DOM nodes, see above */
  let enabled = true;
  let recordClicks = false;
  /**
   * The Engine is running a step in this browser: its clicks are real input events (a picklist
   * set clicks the combobox, then an option), so they must not close the Quick add popover or
   * the menu as if the user clicked elsewhere.
   */
  let driving = false;
  let host: any = null;
  let box: any = null;
  let menu: any = null;
  let warnEl: any = null;
  let warnTimer: any = null;
  let menuTarget: any = null;
  /** Element of the last menu pick: the capture badge goes there. */
  let menuTargetLast: any = null;
  /** Field label of `menuTarget` when it was right-clicked, re-checked when a menu item is picked. */
  let menuTargetField: string | null = null;
  /** Element highlighted by the last hover: what the user (or a test) aimed at. */
  let hovered: any = null;
  /** Capture badge, Quick add popover, result chip and Recording markers (M12a-2). */
  let badgeEl: any = null;
  let badgeTarget: any = null;
  let badgeTimer: any = null;
  let pop: any = null;
  let popTarget: any = null;
  let chipEl: any = null;
  let chipTimer: any = null;
  let marks: { el: any; node: any }[] = [];
  let placeTimer: any = null;

  const parentOf = (el: any): any => {
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode && el.getRootNode();
    return root && root.host ? root.host : null;
  };
  const ancestors = (el: any): any[] => {
    const out: any[] = [];
    for (let e = el; e; e = parentOf(e)) out.push(e);
    return out;
  };
  const closest = (el: any, sel: string): any => {
    for (const e of ancestors(el)) if (e.matches && e.matches(sel)) return e;
    return null;
  };
  const deepFind = (root: any, sel: string): any =>
    root.querySelector(sel) || (root.shadowRoot ? root.shadowRoot.querySelector(sel) : null);
  const clean = (s: any): string =>
    String(s || '')
      .replace(/\s+/g, ' ')
      .trim();
  const attrs = (el: any): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const a of Array.from(el.attributes || []) as any[]) {
      if (a.name === 'style' || a.name.startsWith('on')) continue;
      out[a.name] = String(a.value).slice(0, 200);
    }
    return out;
  };
  const valueOf = (el: any): string | null => {
    if (el.matches('input, textarea, select')) {
      if (el.type === 'checkbox' || el.type === 'radio') return String(!!el.checked);
      return el.value ?? null;
    }
    const combo = el.closest('[role="combobox"]') || (el.matches('button') ? el : null);
    if (combo) return clean(combo.textContent) || clean(combo.getAttribute('data-value')) || null;
    if (el.isContentEditable) return clean(el.textContent);
    return null;
  };
  const topUrl = (): string => {
    try {
      return g.top.location.href;
    } catch {
      return g.location.href;
    }
  };

  /** The enclosing layout item and its label: the field the element belongs to. */
  const fieldOf = (el: any): { item: any; label: string | null } => {
    const item = closest(el, LAYOUT);
    if (!item) return { item: null, label: null };
    const l = deepFind(item, '.test-id__field-label, span.slds-form-element__label, label, legend');
    return { item, label: item.getAttribute('field-label') || clean(l && l.textContent) || null };
  };
  /** Element under a viewport point, through open shadow roots; our own UI is click-through. */
  const deepAt = (x: number, y: number): any => {
    let el = doc.elementFromPoint(x, y);
    while (el && el.shadowRoot && el !== host) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el === host ? null : el;
  };

  /** Text of the toast the element is in (a success / error message that closes by itself). */
  const toastText = (el: any): string | null => {
    const t = closest(el, '.forceToastMessage, .slds-notify_toast');
    if (!t) return null;
    const msg = deepFind(t, '.toastMessage, .slds-text-heading_small') || t;
    return clean(msg.innerText || msg.textContent) || null;
  };
  /** An item of the app's navigation bar (the Leads tab): its label and link. */
  const navItemOf = (el: any): { label: string; href: string } | null => {
    const item = closest(el, 'one-app-nav-bar-item-root, .slds-context-bar__item');
    if (!item) return null;
    const a = item.matches('a') ? item : deepFind(item, 'a[href]');
    const href = a && a.getAttribute('href');
    if (!href) return null;
    return {
      label: clean(a.getAttribute('title') || item.getAttribute('data-label') || a.textContent),
      href,
    };
  };
  /** Text of the flat tree (shadow roots and slotted content; innerText skips them). */
  const flatText = (n: any): string => {
    if (n.nodeType === 3) return n.textContent || '';
    if (n.nodeType !== 1 || /^(style|script|template)$/i.test(n.tagName)) return '';
    if (
      n.classList &&
      (n.classList.contains('slds-assistive-text') || n.classList.contains('assistiveText'))
    )
      return '';
    const kids: any[] =
      n.tagName === 'SLOT' && n.assignedNodes({ flatten: true }).length
        ? n.assignedNodes({ flatten: true })
        : Array.from((n.shadowRoot || n).childNodes);
    const inner = kids.map(flatText).join('');
    return /^(p|div|li|br|h\d|label|legend)$/i.test(n.tagName) ? ` ${inner} ` : inner;
  };
  /** Text of a highlights item's value: its light-DOM children (the label is in its shadow root). */
  const lightText = (el: any): string =>
    clean(
      Array.from(el.children || [])
        .map(flatText)
        .join(' '),
    );
  /**
   * Record page region of the element (M12a-5): Record header title, Highlights field, Path
   * stage, tab, related list header. Null elsewhere (and on buttons of the header's actions).
   */
  const regionOf = (el: any): unknown => {
    const path = closest(el, '.slds-path');
    if (path) {
      const item = closest(el, '.slds-path__item');
      const title = (i: any) => {
        const t = i && deepFind(i, '.slds-path__title');
        const a = i && deepFind(i, 'a');
        return clean((t && t.textContent) || (a && a.getAttribute('title')) || '') || null;
      };
      const cur =
        deepFind(path, '.slds-path__item.slds-is-current') ||
        deepFind(path, '[aria-selected="true"]');
      return {
        kind: 'path',
        label: title(item),
        value: title(cur && closest(cur, '.slds-path__item')),
      };
    }
    const hi = closest(el, 'records-highlights2');
    if (
      hi &&
      !closest(
        el,
        'button, a[role="button"], lightning-button, runtime_platform_actions-actions-ribbon, .forceActionsContainer',
      )
    ) {
      const det = closest(el, 'records-highlights-details-item');
      if (det) {
        const l = deepFind(det, '.slds-text-title');
        const label = l ? l.getAttribute('title') || clean(l.textContent) : null;
        return { kind: 'highlights', label: label || null, value: lightText(det) || null };
      }
      const title = closest(el, '[slot="primaryField"]');
      if (title)
        return {
          kind: 'header',
          label: null,
          value: clean(flatText(title)) || null,
        };
    }
    const tab = closest(el, '[role="tab"]');
    if (tab && !closest(el, GLOBAL_NAV) && !closest(el, '.slds-path'))
      return {
        kind: 'tab',
        label:
          tab.getAttribute('data-label') ||
          tab.getAttribute('title') ||
          clean(tab.textContent) ||
          null,
        value: null,
      };
    const rlHead = closest(el, '.slds-card__header, lst-list-view-manager-header');
    const rl = rlHead && closest(rlHead, RELATED);
    if (rl && !closest(el, 'button, a[role="button"], lightning-button, [role="menuitem"]')) {
      const t = deepFind(rl, '.slds-card__header-title [title], .slds-card__header-title, h2');
      return {
        kind: 'relatedListHeader',
        label: clean(t && (t.getAttribute('title') || t.textContent)) || null,
        value: null,
      };
    }
    return null;
  };
  // ---- Role, accessible name, container (M12a-5) ----
  const INTERACTIVE =
    'button, a[href], input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="combobox"], [role="textbox"], [role="switch"], [role="radio"], [role="treeitem"]';
  /** Platform component tags: everything else with a dash is a custom component. */
  const PLATFORM =
    /^(lightning|force|records|record_flexipage|one|lst|flexipage|runtime_|laf|forcegenerated|ui|aura|emailui|sfa|sales_|support|forcechatter|saral-recorder)/;
  const roleOf = (e: any): string | null => {
    const r = e.getAttribute('role');
    if (r) return r.split(' ')[0];
    const t = e.tagName.toLowerCase();
    if (t === 'button') return 'button';
    if (t === 'a' && e.hasAttribute('href')) return 'link';
    if (t === 'select') return e.multiple ? 'listbox' : 'combobox';
    if (t === 'textarea') return 'textbox';
    if (t === 'input') {
      const ty = (e.getAttribute('type') || 'text').toLowerCase();
      if (ty === 'checkbox') return 'checkbox';
      if (ty === 'radio') return 'radio';
      if (['button', 'submit', 'reset'].includes(ty)) return 'button';
      if (ty === 'search') return 'searchbox';
      if (ty === 'hidden') return null;
      return 'textbox';
    }
    if (/^h[1-6]$/.test(t)) return 'heading';
    return null;
  };
  /** Accessible name: aria-labelledby, aria-label, a label, content (buttons, links), title. */
  const nameOf = (e: any): string => {
    const root = e.getRootNode ? e.getRootNode() : doc;
    const ids = (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    if (ids.length) {
      const t = clean(
        ids
          .map((id: string) => {
            const x = root.getElementById ? root.getElementById(id) : doc.getElementById(id);
            return x ? flatText(x) : '';
          })
          .join(' '),
      );
      if (t) return t;
    }
    const aria = clean(e.getAttribute('aria-label'));
    if (aria) return aria;
    if (e.matches('input, textarea, select')) {
      const id = e.getAttribute('id');
      const forLabel = id && root.querySelector ? root.querySelector(`label[for="${id}"]`) : null;
      const wrap = closest(e, 'label');
      const l = forLabel || wrap;
      if (l) return clean(flatText(l));
      // Lightning base components keep the label beside the input in their own shadow root.
      const host = closest(e, 'lightning-input, lightning-textarea, lightning-combobox');
      const hl = host && (host.getAttribute('label') || '');
      if (hl) return clean(hl);
      return clean(e.getAttribute('title') || e.getAttribute('placeholder'));
    }
    const text = clean(flatText(e));
    if (text) return text.slice(0, 120);
    return clean(e.getAttribute('title') || e.getAttribute('alt'));
  };
  const controlOf = (el: any): { role: string; name: string } | null => {
    const e = closest(el, INTERACTIVE) || el;
    const role = roleOf(e);
    const name = role ? nameOf(e) : '';
    return role && name ? { role, name } : null;
  };
  const errorDialogOf = (el: any): any => {
    for (const e of ancestors(el)) {
      if (!e.matches) continue;
      if (
        e.matches(
          'records-record-edit-error, records-record-edit-error-header, .pageLevelErrors, .forceFormPageError',
        )
      )
        return closest(e, '[role="dialog"]') || e;
      if (
        e.matches('[role="dialog"]') &&
        e.querySelector &&
        e.querySelector('records-record-edit-error')
      )
        return e;
    }
    return null;
  };
  const containerOf = (el: any): { kind: string; label: string | null } | null => {
    const err = errorDialogOf(el);
    if (err) return { kind: 'errorDialog', label: null };
    if (closest(el, '.forceToastMessage, .slds-notify_toast'))
      return { kind: 'toast', label: null };
    const modal = closest(el, MODAL);
    if (modal) {
      const h = deepFind(modal, 'h2, .slds-modal__title');
      return { kind: 'modal', label: clean(h && flatText(h)) || null };
    }
    const card = closest(el, 'article.slds-card, lightning-card');
    if (card) {
      const h = deepFind(card, '.slds-card__header-title, h2');
      return {
        kind: 'card',
        label: clean(h && flatText(h)) || card.getAttribute('aria-label') || null,
      };
    }
    const section = closest(
      el,
      '.slds-section, records-record-layout-section, flexipage-field-section2',
    );
    if (section) {
      const h = deepFind(section, '.slds-section__title, h3');
      return { kind: 'section', label: clean(h && flatText(h)) || null };
    }
    return null;
  };
  const pageErrorOf = (el: any): string | null => {
    const d = errorDialogOf(el);
    if (!d) return null;
    const body = d.matches('records-record-edit-error')
      ? d
      : deepFind(d, 'records-record-edit-error') || d;
    return clean(flatText(body)) || null;
  };
  const customHostOf = (path: any[]): string | null => {
    for (const e of path) {
      const t = e.tagName ? e.tagName.toLowerCase() : '';
      if (t.includes('-') && !PLATFORM.test(t)) return t;
    }
    return null;
  };
  /** Every element matching `sel` in the document and its open shadow roots (at most `max`). */
  const deepAll = (sel: string, max = 200): any[] => {
    const out: any[] = [];
    const walk = (root: any) => {
      if (out.length >= max) return;
      for (const e of root.querySelectorAll('*')) {
        if (out.length >= max) return;
        if (e.matches(sel)) out.push(e);
        if (e.shadowRoot) walk(e.shadowRoot);
      }
    };
    walk(doc);
    return out;
  };
  /** Record values on the page (header, highlights, layout items): never in a Smart locator. */
  const recordValuesOf = (): string[] => {
    const vals = new Set<string>();
    const add = (s: string) => {
      const v = clean(s);
      if (v && v.length < 200) vals.add(v);
    };
    for (const e of deepAll('[slot="primaryField"]', 5)) add(flatText(e));
    for (const e of deepAll('records-highlights-details-item', 30)) add(lightText(e));
    for (const item of deepAll(LAYOUT, 120)) {
      const input = deepFind(item, 'input, textarea');
      if (input && input.value) add(input.value);
      const out = deepFind(
        item,
        '.test-id__field-value, lightning-formatted-text, lightning-formatted-name, records-formula-output',
      );
      if (out) add(flatText(out));
    }
    return [...vals].slice(0, 200);
  };
  const capture = (el: any, action: string) => {
    const path = ancestors(el);
    let selectionName: string | null = null;
    let fieldName: string | null = null;
    let subField: string | null = null;
    for (const e of path) {
      if (!e.getAttribute) continue;
      selectionName = selectionName || e.getAttribute('data-target-selection-name');
      fieldName = fieldName || e.getAttribute('field-name') || e.getAttribute('data-field-name');
      subField = subField || e.getAttribute('data-field');
    }
    const { item, label: fieldLabel } = fieldOf(el);
    if (item && !(selectionName && selectionName.startsWith('sfdc:RecordField.'))) {
      const m = deepFind(item, '[data-target-selection-name^="sfdc:RecordField."]');
      if (m) selectionName = m.getAttribute('data-target-selection-name');
    }
    let label: string | null = fieldLabel;
    if (!label) label = el.getAttribute('aria-label') || null;

    let button: unknown = null;
    // Classic pages (Setup, Visualforce) in frames use <input type="button|submit">.
    const btnEl = closest(
      el,
      'button, a[role="button"], lightning-button, [role="menuitem"], input[type="button"], input[type="submit"]',
    );
    if (btnEl && !item) {
      const b = btnEl.matches('lightning-button') ? deepFind(btnEl, 'button') || btnEl : btnEl;
      const inMenu =
        b.matches('[role="menuitem"]') && closest(b, '.slds-dropdown, lightning-button-menu');
      const area = closest(b, GLOBAL_NAV)
        ? 'other'
        : closest(b, HEADER) || inMenu
          ? 'header'
          : closest(b, MODAL) && closest(b, FOOTER)
            ? 'modalFooter'
            : closest(b, 'form, records-lwc-record-layout, records-record-layout-event-broker')
              ? 'form'
              : 'other';
      button = {
        // Visualforce generates names like `page:form:newBtn`: not an API name, use the label.
        name: /^[A-Za-z]\w*$/.test(b.getAttribute('name') || '') ? b.getAttribute('name') : null,
        label:
          clean(b.textContent) ||
          (b.matches('input') ? clean(b.getAttribute('value')) : '') ||
          b.getAttribute('title') ||
          b.getAttribute('aria-label') ||
          '',
        area,
      };
    }
    const rl = closest(el, RELATED);
    const rlTitle = rl ? deepFind(rl, '.slds-card__header-title, h2') : null;
    // Row Scope: the clicked row's column labels and cell texts (grid or related-list tile).
    let row: unknown = null;
    const tr = !item ? closest(el, 'tbody tr, tr[data-row-key-value]') : null;
    const tileEl = !item ? closest(el, 'lst-related-preview-card') : null;
    if (tr) {
      const table = closest(tr, 'table');
      const ths = table ? [...table.querySelectorAll('thead th')] : [];
      const cells = [...tr.children];
      const cell = closest(el, 'td, th');
      const headLabel = (th: any) =>
        th.getAttribute('aria-label') ||
        clean(th.textContent)
          .replace(/^Sort by:\s*/i, '')
          .split(/\s{2,}|Sorted/)[0] ||
        '';
      row = {
        columns: ths.map(headLabel),
        cells: cells.map((c: any) => clean(c.innerText || c.textContent).split('\n')[0] || ''),
        column: cell ? cells.indexOf(cell) : -1,
        tiles: false,
      };
    } else if (tileEl) {
      const dts = [...tileEl.querySelectorAll('dt')];
      const dds = [...tileEl.querySelectorAll('dd')];
      const title = tileEl.querySelector('.slds-tile__title');
      const dd = closest(el, 'dd');
      row = {
        columns: ['Name', ...dts.map((d: any) => clean(d.textContent).replace(/:$/, ''))],
        cells: [clean(title && title.textContent), ...dds.map((d: any) => clean(d.textContent))],
        column: dd ? dds.indexOf(dd) + 1 : title && title.contains(el) ? 0 : -1,
        tiles: true,
      };
    }
    const rlLink = rl ? deepFind(rl, 'a[href*="/related/"]') : null;
    const rlRel = rlLink ? /\/related\/(\w+)\/view/.exec(rlLink.getAttribute('href') || '') : null;
    const modalEl = closest(el, MODAL);
    const modalTitle = modalEl ? deepFind(modalEl, 'h2, .slds-modal__title') : null;
    const region = regionOf(el) as { kind: string; value: string | null } | null;
    const shown =
      region && (region.kind === 'header' || region.kind === 'highlights') ? region.value : null;
    const data = {
      action,
      url: topUrl(),
      frameUrl: g.location.href,
      tag: el.tagName.toLowerCase(),
      attrs: attrs(el),
      text: clean(el.textContent).slice(0, 200),
      path: path.slice(0, 25).map((e: any) => ({ tag: e.tagName.toLowerCase(), attrs: attrs(e) })),
      hosts: path.map((e: any) => e.tagName.toLowerCase()).filter((t: string) => t.includes('-')),
      selectionName,
      fieldName,
      label,
      subField,
      // Assert value… on text outside a field (a heading, a component's text): the text it shows,
      // so the Quick add offers it as the expected value (B13).
      value:
        shown ??
        valueOf(el) ??
        (action === 'addAssertion' && !fieldOf(el).item
          ? clean(flatText(el)).slice(0, 500) || null
          : null),
      button,
      relatedList: rl
        ? { title: clean(rlTitle && rlTitle.textContent), relationship: rlRel ? rlRel[1] : null }
        : null,
      row,
      modal: modalEl ? { title: clean(modalTitle && modalTitle.textContent) } : null,
      inTableRow: !item && !!closest(el, 'tr[data-row-key-value], tbody tr, [role="row"]'),
      toast: toastText(el),
      navItem: navItemOf(el),
      region,
      control: controlOf(el),
      container: containerOf(el),
      pageError: pageErrorOf(el),
      customHost: customHostOf(path),
      recordValues: action === 'click' ? [] : recordValuesOf(),
    };
    // Left-click recording: only record-page / list / modal buttons, never global navigation.
    const btn = button as { area: string } | null;
    if (action === 'click' && (!btn || btn.area === 'other')) return null;
    if (typeof g.__saralCapture === 'function') g.__saralCapture(data);
    return data;
  };

  const hideMenu = () => {
    if (menu) menu.style.display = 'none';
    menuTarget = null;
    menuTargetField = null;
  };
  /** Refuses a capture: tells the host and shows a notice near the pointer for a few seconds. */
  const warn = (message: string, x: number, y: number) => {
    ensureUi();
    if (typeof g.__saralWarn === 'function') g.__saralWarn(message);
    if (!warnEl) return;
    warnEl.textContent = message;
    warnEl.style.display = 'block';
    warnEl.style.left = `${Math.max(0, Math.min(x, g.innerWidth - 320))}px`;
    warnEl.style.top = `${Math.max(0, Math.min(y, g.innerHeight - 80))}px`;
    if (warnTimer) g.clearTimeout(warnTimer);
    warnTimer = g.setTimeout(() => {
      if (warnEl) warnEl.style.display = 'none';
    }, 5000);
  };
  const hideWarn = () => {
    if (warnEl) warnEl.style.display = 'none';
  };
  /** Where the anchored UI goes: below the element, kept inside the viewport. */
  const placeNear = (node: any, el: any, w: number, h: number, above = false) => {
    const r = el.getBoundingClientRect();
    const left = Math.max(4, Math.min(r.left, g.innerWidth - w - 4));
    let top = above ? r.top - h - 4 : r.bottom + 6;
    if (!above && top + h > g.innerHeight - 4) top = Math.max(4, r.top - h - 6);
    if (above && top < 4) top = r.bottom + 4;
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  };
  /** Re-places the badge, popover and markers (the page scrolls and Lightning re-renders). */
  const place = () => {
    if (badgeEl && badgeEl.style.display === 'block') {
      if (!badgeTarget || !badgeTarget.isConnected) hideBadge();
      else {
        const r = badgeTarget.getBoundingClientRect();
        const ring = badgeEl.parentNode.querySelector('.badge-ring');
        Object.assign(ring.style, {
          display: 'block',
          left: `${r.left - 3}px`,
          top: `${r.top - 3}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
        });
        placeNear(badgeEl, badgeTarget, badgeEl.offsetWidth || 120, 20, true);
      }
    }
    // Lightning redraws fields (picklists after a change): the popover stays where it was.
    if (pop && pop.style.display === 'block' && popTarget && popTarget.isConnected)
      placeNear(pop, popTarget, 280, pop.offsetHeight || 160);
    marks = marks.filter((m) => {
      if (!m.el.isConnected) {
        m.node.remove();
        return false;
      }
      const r = m.el.getBoundingClientRect();
      const hidden = r.width === 0 && r.height === 0;
      m.node.style.display = hidden ? 'none' : 'block';
      m.node.style.left = `${Math.max(0, r.left - 10)}px`;
      m.node.style.top = `${Math.max(0, r.top - 8)}px`;
      return true;
    });
    const anchored =
      marks.length > 0 ||
      (badgeEl && badgeEl.style.display === 'block') ||
      (pop && pop.style.display === 'block');
    if (anchored && !placeTimer) placeTimer = g.setInterval(place, 250);
    if (!anchored && placeTimer) {
      g.clearInterval(placeTimer);
      placeTimer = null;
    }
  };
  const hideBadge = () => {
    if (!badgeEl) return;
    badgeEl.style.display = 'none';
    const ring = badgeEl.parentNode && badgeEl.parentNode.querySelector('.badge-ring');
    if (ring) ring.style.display = 'none';
    badgeTarget = null;
  };
  /** Capture badge: what was captured (`Last Name · Set`) on the right-clicked element. */
  const showBadge = (el: any, text: string, ms = 6000) => {
    ensureUi();
    if (!badgeEl || !el) return;
    badgeTarget = el;
    badgeEl.textContent = text;
    badgeEl.style.display = 'block';
    if (badgeTimer) g.clearTimeout(badgeTimer);
    badgeTimer = g.setTimeout(hideBadge, ms);
    place();
  };
  /** Result chip near the element (or the top right corner) for a few seconds. */
  const showChip = (el: any, text: string, kind: 'ok' | 'fail' | 'info', autoHide = true) => {
    ensureUi();
    if (!chipEl) return;
    chipEl.textContent = `${kind === 'ok' ? '✓ ' : kind === 'fail' ? '✗ ' : ''}${text}`.slice(
      0,
      300,
    );
    chipEl.className = `chip ${kind}`;
    chipEl.style.display = 'block';
    if (el && el.isConnected) placeNear(chipEl, el, chipEl.offsetWidth || 200, 26, true);
    else {
      chipEl.style.left = `${Math.max(4, g.innerWidth - 340)}px`;
      chipEl.style.top = '12px';
    }
    if (chipTimer) g.clearTimeout(chipTimer);
    chipTimer = autoHide
      ? g.setTimeout(() => {
          if (chipEl) chipEl.style.display = 'none';
        }, 4000)
      : null;
  };
  const hidePop = () => {
    if (!pop) return;
    pop.style.display = 'none';
    pop.textContent = '';
    popTarget = null;
    place();
  };
  /** Quick add, step 1: the popover opens at once while the host reads the field. */
  const openPop = (el: any, what: string) => {
    ensureUi();
    if (!pop) return;
    popTarget = el;
    pop.textContent = '';
    const t = doc.createElement('p');
    t.className = 't';
    t.textContent = `${what}: reading the field…`;
    pop.appendChild(t);
    pop.style.display = 'block';
    place();
  };
  /** Quick add, step 2: the host's offer (field title, actions, value input). */
  // `offer` is a QuickAddOffer (capture.ts), typed loosely like the rest of this file.
  const fillPop = (offer: any) => {
    ensureUi();
    // Closed meanwhile (Esc, a click elsewhere): the offer is not shown.
    if (!pop || !popTarget) return;
    let interaction: string = offer.interaction;
    pop.textContent = '';
    const title = doc.createElement('p');
    title.className = 't';
    title.textContent = offer.title;
    pop.appendChild(title);
    const chips = doc.createElement('div');
    chips.className = 'chips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Action');
    pop.appendChild(chips);
    const slot = doc.createElement('div');
    pop.appendChild(slot);
    const msg = doc.createElement('p');
    msg.className = 'msg';
    msg.setAttribute('role', 'status');
    let input: any = null;
    const valueOfInput = (): string =>
      !input ? '' : input.type === 'checkbox' ? String(!!input.checked) : String(input.value);
    const drawInput = () => {
      slot.textContent = '';
      input = null;
      if (interaction === 'click') {
        const h = doc.createElement('p');
        h.className = 'hint';
        h.textContent = 'Save & Run clicks it now and records the step.';
        slot.appendChild(h);
        return;
      }
      // Variable suggestion: start from {Name} when a variable holds the value (M12a-5).
      const suggested = offer.suggestion ? `{${offer.suggestion}}` : null;
      const start = suggested ?? (interaction === 'assert' ? offer.current : offer.value);
      const label = interaction === 'assert' ? 'Expected value' : 'Value';
      if (offer.input === 'picklist' && offer.options.length && interaction !== 'assert') {
        input = doc.createElement('select');
        for (const o of ['', ...offer.options]) {
          const opt = doc.createElement('option');
          opt.value = o;
          opt.textContent = o || '--None--';
          input.appendChild(opt);
        }
        input.value = offer.options.includes(start) ? start : '';
      } else if (offer.input === 'boolean') {
        const wrap = doc.createElement('label');
        wrap.className = 'cb';
        input = doc.createElement('input');
        input.type = 'checkbox';
        input.checked = start === 'true';
        wrap.appendChild(input);
        wrap.appendChild(doc.createTextNode(label === 'Value' ? 'Checked' : 'Expected: checked'));
        slot.appendChild(wrap);
      } else {
        input = doc.createElement('input');
        input.type = 'text';
        input.value = start ?? '';
        input.placeholder = interaction === 'assert' ? 'Expected value' : 'Value or {Variable}';
      }
      input.setAttribute('aria-label', label);
      if (offer.input !== 'boolean') slot.appendChild(input);
      if (interaction === 'assert') {
        const h = doc.createElement('p');
        h.className = 'hint';
        h.textContent = offer.current ? `On page now: ${offer.current}` : 'The field is empty now.';
        slot.appendChild(h);
      }
      if (suggested && offer.input !== 'boolean') {
        const h = doc.createElement('p');
        h.className = 'hint';
        h.textContent = `Same value as ${suggested}. `;
        const back = doc.createElement('button');
        back.type = 'button';
        back.className = 'link';
        back.textContent = 'Use the text instead';
        back.addEventListener('click', () => {
          if (input) input.value = offer.current;
          h.remove();
        });
        h.appendChild(back);
        slot.appendChild(h);
      }
      input.addEventListener('keydown', (e: any) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void submit(false);
        }
      });
      g.setTimeout(() => input && input.focus(), 0);
    };
    for (const i of offer.interactions) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = ACTION_WORD[i] || i;
      b.title =
        i === 'assert'
          ? 'Check the value the field shows'
          : i === 'click'
            ? 'Click the element'
            : 'Fill in the field';
      b.setAttribute('aria-pressed', String(i === interaction));
      b.addEventListener('click', () => {
        interaction = i;
        for (const c of chips.children) c.setAttribute('aria-pressed', String(c === b));
        drawInput();
      });
      chips.appendChild(b);
    }
    const row = doc.createElement('div');
    row.className = 'row';
    const run = doc.createElement('button');
    run.type = 'button';
    run.className = 'primary';
    run.textContent = 'Save & Run';
    run.title = 'Save the step and run it in this browser (Enter)';
    const more = doc.createElement('button');
    more.type = 'button';
    more.textContent = 'More options';
    more.title = 'Open the step in the Saral Recorder with every option';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.title = 'Close without recording (Esc)';
    row.append(run, more, cancel);
    pop.appendChild(row);
    pop.appendChild(msg);
    const submit = async (asMore: boolean) => {
      if (typeof g.__saralQuickAdd !== 'function') return;
      const el = popTarget;
      const ask = { id: offer.id, interaction, value: valueOfInput(), more: asMore };
      // The popover closes at once and the chip follows the step: a step still running never
      // touches the popover of the next right-click.
      hidePop();
      showChip(el, asMore ? 'Opening in the Saral Recorder…' : 'Running · 0.0 s', 'info', false);
      // Running indicator (M12a-5): elapsed time and Stop while the step runs.
      let tick: any = null;
      if (!asMore && chipEl) {
        const started = Date.now();
        const label = doc.createElement('span');
        label.textContent = 'Running · 0.0 s';
        const stop = doc.createElement('button');
        stop.type = 'button';
        stop.className = 'chip-stop';
        stop.textContent = 'Stop';
        stop.title = 'Stop this step';
        stop.addEventListener('click', () => {
          stop.disabled = true;
          if (typeof g.__saralStopStep === 'function') void g.__saralStopStep();
        });
        chipEl.textContent = '';
        chipEl.append(label, ' ', stop);
        tick = g.setInterval(() => {
          label.textContent = `Running · ${((Date.now() - started) / 1000).toFixed(1)} s`;
        }, 100);
      }
      let answer: any;
      try {
        answer = await g.__saralQuickAdd(ask);
      } catch (e) {
        answer = { ok: false, message: String((e && (e as any).message) || e) };
      } finally {
        if (tick) g.clearInterval(tick);
      }
      if (answer)
        showChip(
          el,
          answer.message,
          answer.ok === true ? 'ok' : answer.ok === false ? 'fail' : 'info',
        );
    };
    run.addEventListener('click', () => void submit(false));
    more.addEventListener('click', () => void submit(true));
    cancel.addEventListener('click', () => hidePop());
    drawInput();
    place();
  };
  const clearMarks = () => {
    for (const m of marks) m.node.remove();
    marks = [];
    place();
  };
  /** Recording marker: number `n` on an element that already has a step. */
  const mark = (el: any, n: number, title: string, flash?: string) => {
    ensureUi();
    if (!host || !el) return;
    const layer = host.shadowRoot.querySelector('.marks');
    const node = doc.createElement('div');
    node.className = `mark${flash ? ` ${flash} flash` : ''}`;
    node.textContent = flash === 'ok' ? '✓' : flash === 'fail' ? '✗' : String(n);
    node.setAttribute('data-n', String(n));
    node.setAttribute('aria-label', `Step ${n}: ${title}`);
    layer.appendChild(node);
    marks.push({ el, node });
    if (flash)
      g.setTimeout(() => {
        node.className = 'mark';
        node.textContent = String(n);
      }, 2500);
    place();
  };

  const ensureUi = () => {
    if (host || !doc.documentElement) return;
    host = doc.createElement('saral-recorder');
    host.style.cssText =
      'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      .box{position:fixed;border:2px solid #0b7a75;background:rgba(11,122,117,.08);pointer-events:none;display:none;border-radius:2px}
      .menu{position:fixed;display:none;pointer-events:auto;background:#fff;border:1px solid #c9c9c9;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.2);font:13px system-ui,sans-serif;min-width:160px;padding:4px 0}
      .menu button{all:unset;display:block;width:100%;box-sizing:border-box;padding:6px 12px;cursor:pointer;color:#181818}
      .menu button:hover{background:#e6f2f1}
      .warn{position:fixed;display:none;pointer-events:none;max-width:300px;background:#fef1ee;border:1px solid #ba0517;color:#3e3e3c;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.2);font:13px system-ui,sans-serif;padding:8px 10px}
      .menu hr{border:none;border-top:1px solid #e5e0d5;margin:4px 0}
      .menu button[data-quick]{font-weight:600}
      .badge{position:fixed;display:none;pointer-events:none;background:#e08a1e;color:#2a2620;font:600 12px system-ui,sans-serif;padding:2px 8px;border-radius:4px;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.2)}
      .badge-ring{position:fixed;display:none;pointer-events:none;border:2px solid #e08a1e;border-radius:4px}
      .mark{position:fixed;pointer-events:none;width:18px;height:18px;border-radius:50%;background:#2e3470;color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.3)}
      .mark.ok{background:#276a4c}.mark.fail{background:#a8352a}
      .mark.flash{animation:saralflash 1.4s ease-out}
      @keyframes saralflash{0%{transform:scale(1.8)}60%{transform:scale(1)}}
      .chip-stop{pointer-events:auto;font:inherit;border:1px solid currentColor;background:transparent;color:inherit;border-radius:999px;padding:0 8px;cursor:pointer}
      .chip{position:fixed;display:none;pointer-events:none;max-width:320px;font:13px system-ui,sans-serif;padding:4px 10px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.2)}
      .chip.ok{background:#e1efe6;color:#276a4c}.chip.fail{background:#f8e3df;color:#a8352a}.chip.info{background:#e6e7f4;color:#2e3470}
      .pop{position:fixed;display:none;pointer-events:auto;width:280px;box-sizing:border-box;background:#fffdf8;border:1px solid #ddd5c5;border-radius:10px;box-shadow:0 4px 12px rgba(42,38,32,.18);font:13px system-ui,sans-serif;color:#2a2620;padding:10px}
      .pop .t{font-weight:600;margin:0 0 8px}
      .pop .chips{display:flex;gap:4px;margin:0 0 8px}
      .pop .chips button{all:unset;cursor:pointer;padding:3px 10px;border-radius:999px;border:1px solid #8a7f6c;font-size:12px}
      .pop .chips button[aria-pressed="true"]{background:#2e3470;border-color:#2e3470;color:#fff}
      .pop input,.pop select{box-sizing:border-box;width:100%;font:14px system-ui,sans-serif;padding:6px 8px;border:1px solid #8a7f6c;border-radius:6px;background:#fff;color:#2a2620}
      .pop label.cb{display:flex;gap:6px;align-items:center}
      .pop label.cb input{width:auto}
      .pop .hint{color:#62594b;font-size:12px;margin:4px 0 0}
      .pop .row{display:flex;gap:6px;margin-top:10px;align-items:center}
      .pop .row button{all:unset;cursor:pointer;padding:5px 10px;border-radius:6px;border:1px solid #8a7f6c;font-size:12px}
      .pop .row button.primary{background:#e08a1e;border-color:#e08a1e;color:#2a2620;font-weight:600}
      .pop .row button:focus-visible,.pop .chips button:focus-visible{outline:2px solid #2e3470;outline-offset:1px}
      .pop .msg{color:#62594b;font-size:12px;margin:6px 0 0}
    </style><div class="box"></div><div class="badge-ring"></div><div class="badge" role="status" aria-label="Captured"></div><div class="marks"></div><div class="menu" role="menu"></div><div class="warn" role="alert"></div><div class="pop" role="dialog" aria-label="Quick add"></div><div class="chip" role="status" aria-label="Step result"></div>`;
    box = root.querySelector('.box');
    menu = root.querySelector('.menu');
    warnEl = root.querySelector('.warn');
    badgeEl = root.querySelector('.badge');
    pop = root.querySelector('.pop');
    chipEl = root.querySelector('.chip');
    for (const m of MENU) {
      if (!m) {
        menu.appendChild(doc.createElement('hr'));
        continue;
      }
      const b = doc.createElement('button');
      b.textContent = m.label;
      b.title = m.tip;
      b.setAttribute('role', 'menuitem');
      b.setAttribute('data-action', m.action);
      if (QUICK.includes(m.action)) b.setAttribute('data-quick', '');
      b.addEventListener('click', (e: any) => {
        e.stopPropagation();
        const t = menuTarget;
        const aimed = menuTargetField;
        hideMenu();
        menuTargetLast = t;
        if (!t) return;
        // Lightning may have re-rendered the form since the right-click: never capture a node
        // that left the page or now belongs to another field.
        const now = t.isConnected ? fieldOf(t).label : null;
        const stale = !t.isConnected
          ? 'The element you right-clicked was redrawn by the page. Nothing was recorded; right-click again.'
          : checkAim({ aimed, target: now });
        if (stale) {
          const r = menu.getBoundingClientRect();
          warn(stale, r.left, r.top);
          return;
        }
        if (QUICK.includes(m.action)) openPop(t, m.label.replace('…', ''));
        const c = capture(t, m.action);
        if (m.action === 'inspect') g.console.log('[saral] capture', c);
      });
      menu.appendChild(b);
    }
    doc.documentElement.appendChild(host);
  };
  /**
   * The quick actions for what was right-clicked (M12a-3): a field or input leads with Set
   * value…, Assert value…, Click; anything else (a nav tab, a link, a toast) with Click and
   * Assert value…, without Set value….
   */
  const arrangeMenu = (t: any) => {
    const tag = String(t.tagName || '').toLowerCase();
    // In a record form's layout item (its label may not be readable), or a form control.
    const isField =
      !!fieldOf(t).item ||
      /^(input|select|textarea)$/.test(tag) ||
      /^lightning-(input|textarea|combobox|base-combobox|picklist|lookup)/.test(tag) ||
      !!t.isContentEditable ||
      (t.getAttribute && t.getAttribute('role') === 'combobox');
    const btn = (a: string) => menu.querySelector(`[data-action="${a}"]`);
    const hr = menu.querySelector('hr');
    const order = isField
      ? ['setValue', 'addAssertion', 'clickElement']
      : ['clickElement', 'addAssertion', 'setValue'];
    for (const a of order) if (btn(a)) menu.insertBefore(btn(a), hr);
    if (btn('setValue')) btn('setValue').style.display = isField ? '' : 'none';
    if (btn('addAssertion'))
      btn('addAssertion').title = isField
        ? 'Record a check of the value this field shows now'
        : 'Record a check of the text this element shows now';
  };
  const deepTarget = (e: any): any => {
    for (const n of e.composedPath()) if (n && n.nodeType === 1 && n !== host) return n;
    return null;
  };
  const isOurs = (e: any) => !!host && e.composedPath().includes(host);

  g.addEventListener(
    'mousemove',
    (e: any) => {
      if (!enabled || isOurs(e)) return;
      ensureUi();
      const t = deepTarget(e);
      if (!t || !box) return;
      hovered = t;
      const r = t.getBoundingClientRect();
      Object.assign(box.style, {
        display: 'block',
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    },
    true,
  );
  g.addEventListener(
    'contextmenu',
    (e: any) => {
      if (!enabled || isOurs(e)) return;
      const t = deepTarget(e);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      ensureUi();
      hideMenu();
      hideWarn();
      const field = fieldOf(t).label;
      // A pointer right-click (not the keyboard menu key): the target must be the field that was
      // highlighted, and still the one under the pointer now. Otherwise the form moved in between.
      const byPointer = e.button === 2;
      const problem = byPointer
        ? checkAim({
            aimed: hovered && hovered.isConnected ? fieldOf(hovered).label : undefined,
            target: field,
            underPointer: fieldOf(deepAt(e.clientX, e.clientY) || t).label,
          })
        : null;
      if (problem) {
        hovered = null; // the next mousemove re-aims
        warn(problem, e.clientX, e.clientY);
        return;
      }
      menuTarget = t;
      menuTargetField = field;
      arrangeMenu(t);
      menu.style.display = 'block';
      menu.style.left = `${Math.max(0, Math.min(e.clientX, g.innerWidth - 180))}px`;
      menu.style.top = `${Math.max(0, Math.min(e.clientY, g.innerHeight - 250))}px`;
    },
    true,
  );
  g.addEventListener(
    'mousedown',
    (e: any) => {
      if (isOurs(e)) return;
      if (driving) return;
      if (menu && menu.style.display === 'block') hideMenu();
      if (pop && pop.style.display === 'block') hidePop();
    },
    true,
  );
  g.addEventListener(
    'keydown',
    (e: any) => {
      if (e.key !== 'Escape') return;
      hideMenu();
      hidePop();
    },
    true,
  );
  g.addEventListener('scroll', () => place(), true);
  g.addEventListener('resize', () => place());
  g.addEventListener(
    'click',
    (e: any) => {
      // Records, never blocks: the click goes on to the page.
      if (!enabled || !recordClicks || e.button !== 0 || isOurs(e)) return;
      const t = deepTarget(e);
      if (t) capture(t, 'click');
    },
    true,
  );
  // Switches survive navigation: every new document asks the host for them.
  if (typeof g.__saralState === 'function')
    Promise.resolve(g.__saralState())
      .then((s: any) => {
        if (!s) return;
        recordClicks = !!s.recordClicks;
        driving = !!s.driving;
        if (s.enabled === false) g.__saralRecorder.enable(false);
      })
      .catch(() => undefined);
  /* eslint-enable @typescript-eslint/no-explicit-any */

  g.__saralRecorder = {
    enable(on: boolean) {
      enabled = on;
      if (!on) {
        hideMenu();
        hidePop();
        hideBadge();
        if (box) box.style.display = 'none';
      }
    },
    isEnabled: () => enabled,
    setRecordClicks(on: boolean) {
      recordClicks = on;
    },
    isRecordingClicks: () => recordClicks,
    setDriving(on: boolean) {
      driving = on;
    },
    capture,
    /** Capture badge on the element of the last right-click. */
    badge(text: string) {
      showBadge(menuTargetLast, text);
    },
    /**
     * Test locator / Refresh locators: outlines `el` with a short label for a moment (replaces
     * Playwright's highlight, which showed the selector and stayed on the page; M12a-3).
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- DOM node, see above
    spot(el: any, text: string) {
      showBadge(el, text, 2500);
    },
    /** Quick add popover next to the element of the last quick right-click. */
    quickAdd: fillPop,
    /** The host could not offer a Quick add (unknown element, error): close it with a message. */
    quickAddFailed(message: string) {
      const el = popTarget;
      hidePop();
      showChip(el, message, 'fail');
    },
    /** The step continues in the step card (a table row): close with a neutral hint (M12a-5). */
    quickAddHint(message: string) {
      const el = popTarget;
      hidePop();
      showChip(el, message, 'info');
    },
    /** The host handled the quick action itself (a toast check, a nav item): close with a result. */
    quickAddResult(message: string, ok: boolean) {
      const el = popTarget;
      hidePop();
      showChip(el, message, ok ? 'ok' : 'fail');
    },
    mark,
    clearMarks,
    chip: (text: string, kind: 'ok' | 'fail' | 'info') => showChip(null, text, kind),
  };
}

/** The recorder as a script string for `addInitScript` / `evaluate`. */
export const RECORDER_SCRIPT = `(${recorderMain.toString()})(${aimMismatch.toString()});`;
