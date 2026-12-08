import type { ElementHandle, Locator, Page } from 'playwright';

/**
 * Edge-case helper for DOM Playwright's CSS engine cannot reach (e.g. elements behind a closed
 * shadow root exposed through `element.shadowRoot`-like private fields, or iframes of the same
 * origin rendered inside shadow trees). Walks open shadow roots and same-origin iframes
 * breadth-first and returns the first element matching `selector`.
 */
export async function deepQuery(
  root: Page | Locator,
  selector: string,
): Promise<ElementHandle<Element> | null> {
  const start: ElementHandle<Node> | null =
    'mainFrame' in root
      ? ((await root.mainFrame().evaluateHandle(() => document)) as unknown as ElementHandle<Node>)
      : await root.elementHandle();
  if (!start) return null;
  const handle = await start.evaluateHandle((node: Node, sel: string): Element | null => {
    const queue: (Document | Element | ShadowRoot)[] = [node as Document | Element];
    for (let n = queue.shift(); n; n = queue.shift()) {
      if (n instanceof Element && n.matches(sel)) return n;
      const kids =
        n instanceof Element || n instanceof Document || n instanceof ShadowRoot
          ? [...n.children]
          : [];
      for (const k of kids) {
        queue.push(k);
        if (k.shadowRoot) queue.push(k.shadowRoot);
        if (k instanceof HTMLIFrameElement) {
          try {
            if (k.contentDocument) queue.push(k.contentDocument);
          } catch {
            // cross-origin frame: not reachable
          }
        }
      }
    }
    return null;
  }, selector);
  const el = handle.asElement();
  if (!el) {
    await handle.dispose();
    return null;
  }
  return el as ElementHandle<Element>;
}
