import type { Locator, Page, Request } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  autoWait,
  lightningIdle,
  pendingLightningRequests,
  runWait,
  trackLightning,
} from './waits';

// Unit tests on a fake page and fake timers: no browser. The same waits against a real Chromium
// are in waits.int.test.ts (integration project).

type Handler = (arg: unknown) => void;

interface FakePage {
  page: Page;
  emit(event: string, arg: unknown): void;
  spinners: number;
  auraBusy: boolean;
  closed: boolean;
  /** Locators the page handed out, by how they were asked for. */
  asked: string[];
  waitFor: ReturnType<typeof vi.fn>;
  loadState: ReturnType<typeof vi.fn>;
}

function fakePage(): FakePage {
  const handlers = new Map<string, Handler[]>();
  const mainFrame = {};
  const waitFor = vi.fn(async () => undefined);
  const loadState = vi.fn(async () => undefined);
  const asked: string[] = [];
  const fake: FakePage = {
    spinners: 0,
    auraBusy: false,
    closed: false,
    asked,
    waitFor,
    loadState,
    emit(event, arg) {
      for (const h of handlers.get(event) ?? []) h(arg);
    },
    page: undefined as unknown as Page,
  };
  const chain = (name: string): unknown => {
    asked.push(name);
    const loc = {
      filter: () => loc,
      first: () => loc,
      or: (other: unknown) => (asked.push(`or ${String((other as { name?: string }).name)}`), loc),
      count: async () => fake.spinners,
      waitFor,
      name,
    };
    return loc;
  };
  const page = {
    on(event: string, h: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), h]);
    },
    mainFrame: () => mainFrame,
    isClosed: () => fake.closed,
    locator: (sel: string) => chain(`locator ${sel.split(',')[0]}`),
    evaluate: async () => fake.auraBusy,
    getByText: (v: string) => chain(`text ${v}`),
    getByLabel: (v: string) => chain(`label ${v}`),
    getByRole: (r: string, o: { name: string }) => chain(`${r} ${o.name}`),
    waitForLoadState: loadState,
  };
  fake.page = page as unknown as Page;
  return fake;
}

const request = (url: string) => ({ url: () => url }) as unknown as Request;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Lightning request tracking', () => {
  it('counts /aura and /webruntime requests until they finish or fail', () => {
    const f = fakePage();
    trackLightning(f.page);
    trackLightning(f.page); // idempotent: one set of listeners
    const a = request('https://x/aura?r=1');
    const w = request('https://x/webruntime/api');
    f.emit('request', a);
    f.emit('request', w);
    f.emit('request', request('https://x/img.png'));
    expect(pendingLightningRequests(f.page)).toBe(2);
    f.emit('requestfinished', a);
    f.emit('requestfailed', w);
    expect(pendingLightningRequests(f.page)).toBe(0);
  });
});

describe('lightningIdle', () => {
  it('waits for a pending /aura request, then for the quiet period', async () => {
    const f = fakePage();
    trackLightning(f.page);
    const r = request('https://x/aura');
    f.emit('request', r);
    let done: boolean | undefined;
    void lightningIdle(f.page, { quietMs: 300, pollMs: 50, timeoutMs: 5000 }).then(
      (v) => (done = v),
    );
    await vi.advanceTimersByTimeAsync(600);
    expect(done).toBeUndefined();
    f.emit('requestfinished', r);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBeUndefined(); // still inside the quiet period
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
  });

  it('waits for visible spinners and the Aura queue; gives up (false) at the timeout', async () => {
    const f = fakePage();
    f.spinners = 1;
    const idle = lightningIdle(f.page, { quietMs: 0, pollMs: 50, timeoutMs: 400 });
    await vi.advanceTimersByTimeAsync(500);
    expect(await idle).toBe(false);

    f.spinners = 0;
    f.auraBusy = true;
    let done: boolean | undefined;
    void lightningIdle(f.page, { quietMs: 0, pollMs: 50, timeoutMs: 5000 }).then((v) => (done = v));
    await vi.advanceTimersByTimeAsync(300);
    expect(done).toBeUndefined();
    f.auraBusy = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
  });

  it('a closed page counts as idle', async () => {
    const f = fakePage();
    f.spinners = 3;
    f.closed = true;
    expect(await lightningIdle(f.page, { quietMs: 0 })).toBe(true);
  });
});

/** A locator whose enabled state and box follow a script, one entry per poll. */
function scripted(states: { enabled: boolean; box: number }[]): Locator {
  let i = 0;
  const cur = () => states[Math.min(i, states.length - 1)] ?? { enabled: false, box: 0 };
  return {
    waitFor: async () => undefined,
    isEnabled: async () => cur().enabled,
    boundingBox: async () => {
      const s = cur();
      i++;
      return { x: s.box, y: 0, width: 10, height: 10 };
    },
  } as unknown as Locator;
}

describe('autoWait', () => {
  it('returns once the element is enabled and its box is the same on two polls', async () => {
    const loc = scripted([
      { enabled: false, box: 0 },
      { enabled: true, box: 5 },
      { enabled: true, box: 9 },
      { enabled: true, box: 9 },
    ]);
    let done = false;
    void autoWait(loc, { timeoutMs: 5000, pollMs: 100 }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(250);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
  });

  it('fails when the element never becomes enabled', async () => {
    const loc = scripted([{ enabled: false, box: 1 }]);
    const p = autoWait(loc, { timeoutMs: 400, pollMs: 100 });
    const check = expect(p).rejects.toThrow(/not enabled after 400 ms/);
    await vi.advanceTimersByTimeAsync(600);
    await check;
  });
});

describe('runWait', () => {
  it('none returns at once; sleep waits the custom time even without a page', async () => {
    await runWait(undefined, { mode: 'none', timeoutMs: 100 });
    let slept = false;
    void runWait(undefined, {
      mode: 'sleep',
      custom: { kind: 'sleep', ms: 150 },
      timeoutMs: 1000,
    }).then(() => (slept = true));
    await vi.advanceTimersByTimeAsync(149);
    expect(slept).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(slept).toBe(true);
  });

  it('text and element waits look the value up (after expressions) and wait for it', async () => {
    const f = fakePage();
    await runWait(f.page, {
      mode: 'custom',
      custom: { kind: 'text', value: '{msg}' },
      timeoutMs: 700,
      text: (e) => e.replace('{msg}', 'Saved'),
    });
    await runWait(f.page, {
      mode: 'custom',
      custom: { kind: 'element', value: 'Company' },
      timeoutMs: 700,
    });
    expect(f.asked).toEqual(['text Saved', 'label Company', 'button Company', 'or button Company']);
    expect(f.waitFor).toHaveBeenCalledWith({ state: 'visible', timeout: 700 });
    await expect(
      runWait(f.page, { mode: 'custom', custom: { kind: 'text' }, timeoutMs: 100 }),
    ).rejects.toThrow(/needs a value/);
  });

  it('pageLoad waits for the load event, then for Lightning idle', async () => {
    const f = fakePage();
    const p = runWait(f.page, { mode: 'pageLoad', timeoutMs: 2000, pollMs: 10 });
    await vi.advanceTimersByTimeAsync(400);
    await p;
    expect(f.loadState).toHaveBeenCalledWith('load', { timeout: 2000 });
  });
});
