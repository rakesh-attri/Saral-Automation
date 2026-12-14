import { createServer, type Server } from 'node:http';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemorySecretStore } from '@saral/metadata';
import { createProject, saveFile } from '@saral/model/node';
import { bypassed, createProxyService } from './proxies';

const temps: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

const listen = (s: Server) =>
  new Promise<number>((r) => {
    servers.push(s);
    s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port));
  });

/** A tiny HTTP CONNECT proxy; records the tunnels and the Proxy-Authorization header. */
async function proxyServer(seen: { target: string; auth: string | undefined }[]) {
  const s = createServer((_req, res) => res.writeHead(405).end());
  s.on('connect', (req, client) => {
    seen.push({ target: req.url ?? '', auth: req.headers['proxy-authorization'] });
    const [host, port] = (req.url ?? '').split(':');
    const up = netConnect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.pipe(client);
      client.pipe(up);
    });
    up.on('error', () => client.destroy());
  });
  return listen(s);
}

async function project() {
  const dir = await mkdtemp(join(tmpdir(), 'saral-proxy-'));
  temps.push(dir);
  await createProject(dir, 'Proxy');
  return dir;
}

describe('proxy profiles', () => {
  it('bypass patterns', () => {
    expect(bypassed('login.salesforce.com', ['*.salesforce.com'])).toBe(true);
    expect(bypassed('salesforce.com', ['.salesforce.com'])).toBe(true);
    expect(bypassed('localhost', ['localhost'])).toBe(true);
    expect(bypassed('example.com', ['localhost', '*.corp'])).toBe(false);
  });

  it('create, edit, select for the project, delete', async () => {
    const root = await project();
    const secrets = new MemorySecretStore();
    const svc = createProxyService({ secrets });
    expect(await svc.list(root)).toEqual({ proxies: [], selected: null });
    let l = await svc.save(root, {
      profile: {
        name: 'corp',
        kind: 'http',
        server: 'http://proxy:8080',
        bypass: ['localhost'],
        secretRef: 'corp-proxy',
      },
      secrets: { username: 'u1', password: 'p1' },
    });
    expect(l.proxies.map((p) => p.path)).toEqual(['proxies/corp.yaml']);
    expect(await secrets.get('corp-proxy', 'password')).toBe('p1');
    const text = await readFile(join(root, 'proxies', 'corp.yaml'), 'utf8');
    expect(text).not.toContain('p1');
    await expect(
      svc.save(root, { profile: { name: 'x', kind: 'http', server: 'proxy' }, secrets: {} }),
    ).rejects.toThrow();
    l = await svc.select(root, 'corp');
    expect(l.selected).toBe('corp');
    expect(await readFile(join(root, 'saral.project.yaml'), 'utf8')).toContain('proxy: corp');
    await expect(svc.select(root, 'nope')).rejects.toThrow();
    l = await svc.save(root, {
      profile: { name: 'pacs', kind: 'pac', pacUrl: 'http://wpad/proxy.pac' },
      secrets: {},
      previousName: 'corp',
    });
    expect(l.proxies.map((p) => p.path)).toEqual(['proxies/pacs.yaml']);
    expect((await svc.select(root, 'pacs')).selected).toBe('pacs');
    l = await svc.remove(root, 'pacs');
    expect(l).toEqual({ proxies: [], selected: null });
  });

  it('Test proxy: reaches the URL through an HTTP CONNECT proxy, with credentials', async () => {
    const root = await project();
    const target = await listen(createServer((_req, res) => res.writeHead(204).end()));
    const seen: { target: string; auth: string | undefined }[] = [];
    const port = await proxyServer(seen);
    const secrets = new MemorySecretStore();
    await secrets.set('p', 'username', 'alice');
    await secrets.set('p', 'password', 'pw');
    await saveFile(root, 'proxies/local.yaml', 'proxy', {
      name: 'local',
      kind: 'http',
      server: `http://127.0.0.1:${port}`,
      secretRef: 'p',
    });
    const svc = createProxyService({ secrets, timeoutMs: 5000 });
    const r = await svc.test(root, 'local', `http://127.0.0.1:${target}/`);
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/Reachable: HTTP 204/);
    expect(seen[0]).toEqual({
      target: `127.0.0.1:${target}`,
      auth: `Basic ${Buffer.from('alice:pw').toString('base64')}`,
    });
  });

  it('Test proxy: reports a proxy that is not there, and a bypassed host', async () => {
    const root = await project();
    const closed = await listen(createServer());
    await new Promise((r) => servers.pop()?.close(r));
    await saveFile(root, 'proxies/dead.yaml', 'proxy', {
      name: 'dead',
      kind: 'http',
      server: `http://127.0.0.1:${closed}`,
      bypass: ['*.internal'],
    });
    const svc = createProxyService({ secrets: new MemorySecretStore(), timeoutMs: 3000 });
    const r = await svc.test(root, 'dead', 'https://login.example.com');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/ECONNREFUSED/);
    const b = await svc.test(root, 'dead', 'https://app.internal');
    expect(b).toMatchObject({ ok: true, message: 'app.internal bypasses the proxy' });
  });
});
