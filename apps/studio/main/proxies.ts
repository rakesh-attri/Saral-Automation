import { readdir, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { join } from 'node:path';
import { ProxyProfileSchema, type ProxyProfile } from '@saral/model';
import { loadFile, loadProject, saveFile } from '@saral/model/node';
import type { SecretStore } from '@saral/metadata';
import type { ProxyDto, ProxyListDto, ProxyTestDto, SaveProxyInput } from '../shared/ipc';

const DEFAULT_LOGIN = 'https://login.salesforce.com';
const proxyPath = (name: string) => `proxies/${name}.yaml`;

export interface ProxyDeps {
  secrets: SecretStore;
  /** Time limit of Test proxy (ms). */
  timeoutMs?: number;
}

/** Whether a host matches a bypass entry (`*.corp.local`, `.corp.local`, `localhost`). */
export function bypassed(host: string, bypass: string[]): boolean {
  const h = host.toLowerCase();
  return bypass.some((b) => {
    const p = b.trim().toLowerCase();
    if (!p) return false;
    if (p === '*') return true;
    const suffix = p.replace(/^\*/, '');
    return suffix.startsWith('.') ? h.endsWith(suffix) || h === suffix.slice(1) : h === p;
  });
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${what}: no answer within ${ms / 1000} s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        res(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        rej(e as Error);
      },
    );
  });
}

/** Sends a HEAD request over an open tunnel and resolves with the status line's code. */
function headOver(socket: Socket, target: URL): Promise<number> {
  return new Promise<number>((res, rej) => {
    const go = (s: Socket) => {
      let buf = '';
      s.on('data', (d: Buffer) => {
        buf += d.toString('latin1');
        const m = /^HTTP\/1\.[01] (\d{3})/.exec(buf);
        if (m) {
          res(Number(m[1]));
          s.destroy();
        }
      });
      s.on('error', rej);
      s.write(
        `HEAD ${target.pathname || '/'} HTTP/1.1\r\nHost: ${target.host}\r\nUser-Agent: SaralAutomation\r\nConnection: close\r\n\r\n`,
      );
    };
    if (target.protocol === 'https:') {
      const t = tlsConnect({ socket, servername: target.hostname });
      t.once('secureConnect', () => go(t));
      t.once('error', rej);
    } else go(socket);
  });
}

function port(u: URL): number {
  if (u.port) return Number(u.port);
  return u.protocol === 'https:' ? 443 : 80;
}

/** HTTP proxy: CONNECT host:port, then a HEAD request through the tunnel. */
function viaHttpProxy(proxy: URL, target: URL, auth: string | null): Promise<number> {
  return new Promise<number>((res, rej) => {
    const req = httpRequest({
      host: proxy.hostname,
      port: Number(proxy.port || 80),
      method: 'CONNECT',
      path: `${target.hostname}:${port(target)}`,
      headers: {
        Host: `${target.hostname}:${port(target)}`,
        ...(auth ? { 'Proxy-Authorization': `Basic ${Buffer.from(auth).toString('base64')}` } : {}),
      },
    });
    req.once('connect', (r, socket) => {
      if (r.statusCode !== 200) {
        socket.destroy();
        rej(new Error(`Proxy refused the tunnel: HTTP ${r.statusCode ?? '?'}`));
        return;
      }
      headOver(socket, target).then(res, rej);
    });
    req.once('error', rej);
    req.end();
  });
}

/** SOCKS5 proxy (no auth or user/password): CONNECT to the host, then a HEAD request. */
function viaSocksProxy(
  proxy: URL,
  target: URL,
  creds: { username: string; password: string } | null,
): Promise<number> {
  return new Promise<number>((res, rej) => {
    const s = netConnect(Number(proxy.port || 1080), proxy.hostname);
    let stage: 'hello' | 'auth' | 'connect' = 'hello';
    const host = Buffer.from(target.hostname);
    const sendConnect = () => {
      stage = 'connect';
      const p = port(target);
      s.write(Buffer.from([5, 1, 0, 3, host.length, ...host, p >> 8, p & 255]));
    };
    s.once('connect', () => s.write(Buffer.from(creds ? [5, 2, 0, 2] : [5, 1, 0])));
    s.on('error', rej);
    const onData = (d: Buffer) => {
      if (stage === 'hello') {
        if (d[0] !== 5 || d[1] === 0xff) return rej(new Error('SOCKS proxy refused the login'));
        if (d[1] === 2 && creds) {
          stage = 'auth';
          const u = Buffer.from(creds.username);
          const pw = Buffer.from(creds.password);
          s.write(Buffer.from([1, u.length, ...u, pw.length, ...pw]));
        } else sendConnect();
      } else if (stage === 'auth') {
        if (d[1] !== 0) return rej(new Error('SOCKS proxy rejected the user name or password'));
        sendConnect();
      } else {
        s.off('data', onData);
        if (d[1] !== 0) return rej(new Error(`SOCKS proxy could not connect (code ${d[1]})`));
        headOver(s, target).then(res, rej);
      }
      return undefined;
    };
    s.on('data', onData);
  });
}

/** Login URL of the project's first connection that has one; else login.salesforce.com. */
async function loginUrlOf(root: string): Promise<string> {
  const p = await loadProject(root).catch(() => null);
  for (const c of Object.values(p?.connections ?? {}))
    if ('loginUrl' in c && typeof c.loginUrl === 'string') return c.loginUrl;
  return DEFAULT_LOGIN;
}

export function createProxyService(deps: ProxyDeps) {
  const timeoutMs = deps.timeoutMs ?? 20_000;
  const creds = async (p: ProxyProfile) => {
    if (p.kind === 'pac' || !p.secretRef) return null;
    const username = await deps.secrets.get(p.secretRef, 'username');
    const password = await deps.secrets.get(p.secretRef, 'password');
    return username ? { username, password: password ?? '' } : null;
  };

  async function list(root: string): Promise<ProxyListDto> {
    const out: ProxyDto[] = [];
    const names = await readdir(join(root, 'proxies')).catch(() => [] as string[]);
    for (const f of names.filter((n) => /\.ya?ml$/.test(n)).sort()) {
      const path = `proxies/${f}`;
      try {
        out.push({ path, profile: await loadFile(root, path, 'proxy'), error: null });
      } catch (e) {
        out.push({ path, profile: null, error: String((e as Error).message ?? e) });
      }
    }
    const project = await loadFile(root, 'saral.project.yaml', 'project');
    return { proxies: out, selected: project.proxy ?? null };
  }

  /** Test proxy: an HTTPS request to the login URL through the proxy. */
  async function test(root: string, name: string, url?: string | null): Promise<ProxyTestDto> {
    const profile = await loadFile(root, proxyPath(name), 'proxy');
    const target = new URL(url || (await loginUrlOf(root)));
    const started = Date.now();
    const done = (status: number): ProxyTestDto => ({
      ok: status < 500,
      url: target.toString(),
      message: `Reachable: HTTP ${status} from ${target.host} through ${name} (${Date.now() - started} ms)`,
    });
    try {
      if (profile.kind === 'pac') {
        const r = await withTimeout(fetch(profile.pacUrl), timeoutMs, 'PAC file');
        const text = await r.text();
        if (!r.ok) throw new Error(`PAC file: HTTP ${r.status}`);
        if (!text.includes('FindProxyForURL')) throw new Error('PAC file has no FindProxyForURL');
        return {
          ok: true,
          url: profile.pacUrl,
          message: `PAC file loaded (${text.length} bytes); the browser picks the proxy from it`,
        };
      }
      if (bypassed(target.hostname, profile.bypass))
        return { ok: true, url: target.toString(), message: `${target.host} bypasses the proxy` };
      const proxy = new URL(profile.server);
      const c = await creds(profile);
      const status =
        profile.kind === 'socks'
          ? await withTimeout(viaSocksProxy(proxy, target, c), timeoutMs, 'Proxy')
          : await withTimeout(
              viaHttpProxy(proxy, target, c ? `${c.username}:${c.password}` : null),
              timeoutMs,
              'Proxy',
            );
      return done(status);
    } catch (e) {
      return { ok: false, url: target.toString(), message: String((e as Error).message ?? e) };
    }
  }

  return {
    list,
    test,
    async save(root: string, input: SaveProxyInput): Promise<ProxyListDto> {
      const profile = ProxyProfileSchema.parse(input.profile);
      if (!/^[\w][\w.-]*$/.test(profile.name))
        throw new Error(`Proxy profile name "${profile.name}" is not valid`);
      if (input.previousName && input.previousName !== profile.name)
        await rm(join(root, proxyPath(input.previousName)), { force: true });
      await saveFile(root, proxyPath(profile.name), 'proxy', profile);
      if (profile.kind !== 'pac' && profile.secretRef) {
        for (const key of ['username', 'password'] as const) {
          const v = input.secrets[key];
          if (v === undefined) continue;
          if (v === '') await deps.secrets.delete(profile.secretRef, key);
          else await deps.secrets.set(profile.secretRef, key, v);
        }
      }
      return list(root);
    },
    async remove(root: string, name: string): Promise<ProxyListDto> {
      if (!/^[\w][\w.-]*$/.test(name)) throw new Error(`Proxy profile name "${name}" is not valid`);
      await rm(join(root, proxyPath(name)), { force: true });
      const project = await loadFile(root, 'saral.project.yaml', 'project');
      if (project.proxy === name) {
        delete project.proxy;
        await saveFile(root, 'saral.project.yaml', 'project', project);
      }
      return list(root);
    },
    /** Project-level proxy (`saral.project.yaml` `proxy`); null clears it. */
    async select(root: string, name: string | null): Promise<ProxyListDto> {
      const project = await loadFile(root, 'saral.project.yaml', 'project');
      if (name) await loadFile(root, proxyPath(name), 'proxy');
      if (name) project.proxy = name;
      else delete project.proxy;
      await saveFile(root, 'saral.project.yaml', 'project', project);
      return list(root);
    },
  };
}

export type ProxyService = ReturnType<typeof createProxyService>;
