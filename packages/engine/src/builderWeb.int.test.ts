import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { MemorySecretStore, type MetadataService } from '@saral/metadata';
import { ConnectionSchema } from '@saral/model';
import { recordViaMenu } from '@saral/recorder';
import { BuilderSession, ExecutorRegistry } from './index';

let site: Server;
let url = '';
beforeAll(async () => {
  site = createServer((_q, r) => {
    r.writeHead(200, { 'content-type': 'text/html' });
    r.end('<title>Orders</title><button id="place">Place order</button>');
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/orders`;
});
afterAll(() => site.close());

it('Saral Recorder on a web connection: opens the URL and drafts a right-clicked element', async () => {
  const fail = () => Promise.reject(new Error('no Salesforce metadata'));
  const metadata = new Proxy({} as MetadataService, {
    get: (_t, k) => (k === 'then' ? undefined : fail),
  });
  const drafts: unknown[] = [];
  const errors: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'saral-web-rec-'));
  const s = await BuilderSession.start({
    connection: ConnectionSchema.parse({ name: 'Web', auth: 'web', url }),
    secrets: new MemorySecretStore(),
    projectRoot: dir,
    registry: new ExecutorRegistry(),
    userDataDir: join(dir, 'profile'),
    metadata,
    headless: true,
    outDir: dir,
    onDraft: (d) => drafts.push(d),
    onError: (m) => errors.push(m),
  });
  try {
    const page = s.browser.page;
    expect(page.url()).toBe(url);
    await recordViaMenu(page.locator('#place'));
    await expect.poll(() => drafts.length + errors.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    expect((drafts[0] as { target: { kind: string } }).target.kind).toBe('unknown');
  } finally {
    await s.close();
  }
}, 120_000);
