import type { FrameScope } from '@saral/model';
import type { Frame, Page } from 'playwright';

/**
 * Where locators look: the page itself, or one of its frames (Frame scope on a step). Both
 * offer the same query API; keyboard and mouse belong to the page (`topPage`).
 */
export type Surface = Page | Frame;

export function topPage(s: Surface): Page {
  return 'keyboard' in s ? s : s.page();
}

/** Path of a frame URL as stored in a Frame scope: no origin (it differs per org), query or hash. */
export function framePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
}

/** Child frames of the page whose URL path equals the scope's (all of them, in DOM order). */
export function matchingFrames(
  page: Pick<Page, 'frames' | 'mainFrame'>,
  scope: FrameScope,
): Frame[] {
  const want = framePath(scope.url);
  const main = page.mainFrame();
  return page.frames().filter((f) => f !== main && !f.isDetached() && framePath(f.url()) === want);
}

export class FrameNotFoundError extends Error {
  constructor(scope: FrameScope, seen: string[]) {
    super(
      `Frame ${framePath(scope.url)} is not on the page` +
        (seen.length ? ` (frames: ${seen.join(', ')})` : ' (the page has no frames)'),
    );
    this.name = 'FrameNotFoundError';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The frame a step was recorded in, matched by URL path. Polls until it is attached (Setup pages
 * load their frame after the page). With several matches, the last one wins: Lightning keeps
 * frames of earlier Setup pages in hidden cached tabs, and the newest is the one showing.
 */
export async function findFrame(page: Page, scope: FrameScope, timeoutMs = 15_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const hits = matchingFrames(page, scope);
    const visible: Frame[] = [];
    for (const f of hits) {
      const el = await f.frameElement().catch(() => null);
      if (el && (await el.isVisible().catch(() => false))) visible.push(f);
    }
    const pick = visible.at(-1) ?? (hits.length === 1 ? hits[0] : undefined);
    if (pick) return pick;
    if (Date.now() >= deadline)
      throw new FrameNotFoundError(
        scope,
        page
          .frames()
          .filter((f) => f !== page.mainFrame())
          .map((f) => framePath(f.url())),
      );
    await sleep(250);
  }
}
