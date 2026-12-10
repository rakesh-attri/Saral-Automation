import type { Frame, Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { framePath, matchingFrames, topPage } from './frame';

const frame = (url: string, detached = false) =>
  ({ url: () => url, isDetached: () => detached, page: () => 'top' }) as unknown as Frame;

describe('Frame scope matching', () => {
  it('stores only the URL path: the origin differs per org', () => {
    expect(framePath('https://a.my.salesforce-setup.com/setup/x/home?isdtp=p1#t')).toBe(
      '/setup/x/home',
    );
    expect(framePath('/apex/Page?id=1')).toBe('/apex/Page');
  });

  it('matches child frames by path, never the main frame or a detached frame', () => {
    const main = frame('https://org/setup/x/home');
    const a = frame('https://other-host/setup/x/home?y=1');
    const gone = frame('https://org/setup/x/home', true);
    const b = frame('https://org/apex/Other');
    const page = { mainFrame: () => main, frames: () => [main, a, gone, b] } as unknown as Page;
    expect(matchingFrames(page, { url: '/setup/x/home' })).toEqual([a]);
    expect(matchingFrames(page, { url: '/apex/None' })).toEqual([]);
  });

  it('keyboard belongs to the top page', () => {
    const page = { keyboard: {} } as unknown as Page;
    expect(topPage(page)).toBe(page);
    expect(topPage(frame('https://x/y'))).toBe('top');
  });
});
