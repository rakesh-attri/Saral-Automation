import { createServer, type Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { runTestCase, type ExecutorRegistry, type TestResult } from '@saral/engine';
import { MemorySecretStore } from '@saral/metadata';
import { TestCaseSchema } from '@saral/model';
import { builtinRegistry } from './index';

/** A local site for browser unit tests: every path returns a page naming that path. */
export interface TestSite {
  origin: string;
  /** Requests per path (reloads count). */
  hits: Map<string, number>;
  /** Extra HTML per path. */
  bodies: Map<string, string>;
  close(): Promise<void>;
}

export async function startSite(): Promise<TestSite> {
  const hits = new Map<string, number>();
  const bodies = new Map<string, string>();
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/favicon.ico') {
      res.writeHead(404).end();
      return;
    }
    hits.set(path, (hits.get(path) ?? 0) + 1);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      `<!doctype html><title>${path}</title><h1 id="path">${path}</h1>${bodies.get(path) ?? ''}`,
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    hits,
    bodies,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

export interface TestBrowser {
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export async function startBrowser(): Promise<TestBrowser> {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  return { browser, context, page };
}

/** Runs steps through the real engine in an open page, as connection `Local`. */
export async function runInPage(
  page: Page,
  steps: unknown[],
  registry: ExecutorRegistry = builtinRegistry(),
): Promise<TestResult> {
  return runTestCase(TestCaseSchema.parse({ id: 't_page', name: 'Page', steps }), {
    registry,
    projectRoot: await mkdtemp(join(tmpdir(), 'saral-page-')),
    secrets: new MemorySecretStore(),
    retryDelayMs: 1,
    actionTimeoutMs: 10_000,
    browser: { connection: 'Local', browser: { context: page.context(), page } },
  });
}
