// Runs inside the recorded page (every frame) via addInitScript. Must stay self-contained: it is
// serialised with Function.prototype.toString, so it may not reference anything outside itself.

export interface RecorderMenuItem {
  action: string;
  label: string;
}

/** In-page recorder: hover highlight, right-click menu, capture → `window.__saralCapture`. */
export function recorderMain(): void {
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
  const MENU: RecorderMenuItem[] = [
    { action: 'addStep', label: 'Add to test' },
    { action: 'addAssertion', label: 'Add assertion' },
    { action: 'refreshLocators', label: 'Refresh locators' },
    { action: 'inspect', label: 'Inspect' },
  ];

  /* eslint-disable @typescript-eslint/no-explicit-any -- DOM nodes, see above */
  let enabled = true;
  let recordClicks = false;
  let host: any = null;
  let box: any = null;
  let menu: any = null;
  let menuTarget: any = null;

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
    const item = closest(el, LAYOUT);
    if (item && !(selectionName && selectionName.startsWith('sfdc:RecordField.'))) {
      const m = deepFind(item, '[data-target-selection-name^="sfdc:RecordField."]');
      if (m) selectionName = m.getAttribute('data-target-selection-name');
    }
    let label: string | null = null;
    if (item) {
      const l = deepFind(
        item,
        '.test-id__field-label, span.slds-form-element__label, label, legend',
      );
      label = item.getAttribute('field-label') || clean(l && l.textContent) || null;
    }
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
    const modalEl = closest(el, MODAL);
    const modalTitle = modalEl ? deepFind(modalEl, 'h2, .slds-modal__title') : null;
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
      value: valueOf(el),
      button,
      relatedList: rl ? { title: clean(rlTitle && rlTitle.textContent) } : null,
      modal: modalEl ? { title: clean(modalTitle && modalTitle.textContent) } : null,
      inTableRow: !item && !!closest(el, 'tr[data-row-key-value], tbody tr, [role="row"]'),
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
    </style><div class="box"></div><div class="menu" role="menu"></div>`;
    box = root.querySelector('.box');
    menu = root.querySelector('.menu');
    for (const m of MENU) {
      const b = doc.createElement('button');
      b.textContent = m.label;
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', (e: any) => {
        e.stopPropagation();
        const t = menuTarget;
        hideMenu();
        if (!t) return;
        const c = capture(t, m.action);
        if (m.action === 'inspect') g.console.log('[saral] capture', c);
      });
      menu.appendChild(b);
    }
    doc.documentElement.appendChild(host);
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
      menuTarget = t;
      menu.style.display = 'block';
      menu.style.left = `${Math.max(0, Math.min(e.clientX, g.innerWidth - 180))}px`;
      menu.style.top = `${Math.max(0, Math.min(e.clientY, g.innerHeight - 150))}px`;
    },
    true,
  );
  g.addEventListener(
    'mousedown',
    (e: any) => {
      if (menu && menu.style.display === 'block' && !isOurs(e)) hideMenu();
    },
    true,
  );
  g.addEventListener('keydown', (e: any) => e.key === 'Escape' && hideMenu(), true);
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
        if (s.enabled === false) g.__saralRecorder.enable(false);
      })
      .catch(() => undefined);
  /* eslint-enable @typescript-eslint/no-explicit-any */

  g.__saralRecorder = {
    enable(on: boolean) {
      enabled = on;
      if (!on) {
        hideMenu();
        if (box) box.style.display = 'none';
      }
    },
    isEnabled: () => enabled,
    setRecordClicks(on: boolean) {
      recordClicks = on;
    },
    isRecordingClicks: () => recordClicks,
    capture,
  };
}

/** The recorder as a script string for `addInitScript` / `evaluate`. */
export const RECORDER_SCRIPT = `(${recorderMain.toString()})();`;
