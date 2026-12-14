import { useEffect, useState } from 'react';
import type { ProxyProfile } from '@saral/model';
import type { ProxyListDto, ProxyTestDto } from '../../../shared/ipc';

type Kind = ProxyProfile['kind'];

interface Draft {
  name: string;
  kind: Kind;
  server: string;
  bypass: string;
  secretRef: string;
  pacUrl: string;
  username: string;
  password: string;
}

const EMPTY: Draft = {
  name: '',
  kind: 'http',
  server: 'http://proxy.example.com:8080',
  bypass: '',
  secretRef: '',
  pacUrl: '',
  username: '',
  password: '',
};

function toDraft(p: ProxyProfile): Draft {
  return p.kind === 'pac'
    ? { ...EMPTY, name: p.name, kind: 'pac', server: '', pacUrl: p.pacUrl }
    : {
        ...EMPTY,
        name: p.name,
        kind: p.kind,
        server: p.server,
        bypass: p.bypass.join(', '),
        secretRef: p.secretRef ?? '',
      };
}

/** The profile to save (validated with ProxyProfileSchema in main). */
export function profileOf(d: Draft): unknown {
  if (d.kind === 'pac') return { name: d.name.trim(), kind: 'pac', pacUrl: d.pacUrl.trim() };
  const bypass = d.bypass
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    name: d.name.trim(),
    kind: d.kind,
    server: d.server.trim(),
    bypass,
    ...(d.secretRef.trim() ? { secretRef: d.secretRef.trim() } : {}),
  };
}

/**
 * Proxy profiles: `proxies/*.yaml` with create / edit, the project's proxy, and Test proxy (an
 * HTTPS request to the login URL through the proxy, made in main).
 */
export function ProxyDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const [list, setList] = useState<ProxyListDto | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [tests, setTests] = useState<Record<string, ProxyTestDto | 'running'>>({});

  useEffect(() => {
    window.saral
      .listProxies(root)
      .then(setList, (e: unknown) => setMsg({ text: String(e), error: true }));
  }, [root]);

  const fail = (e: unknown) => setMsg({ text: String((e as Error).message ?? e), error: true });
  const set = (patch: Partial<Draft>) => draft && setDraft({ ...draft, ...patch });

  return (
    <div className="dialog-backdrop">
      <div className="dialog proxy-dialog" role="dialog" aria-label="Proxy profiles">
        <strong>Proxy profiles</strong>
        {msg && (
          <p role={msg.error ? 'alert' : 'status'} className={msg.error ? 'error' : 'muted'}>
            {msg.text}
          </p>
        )}
        {list && (
          <>
            <label>
              Project proxy{' '}
              <select
                aria-label="Project proxy"
                value={list.selected ?? ''}
                onChange={(e) =>
                  window.saral.selectProxy(root, e.target.value || null).then((l) => {
                    setList(l);
                    setMsg({ text: `Project proxy: ${l.selected ?? 'none'}` });
                  }, fail)
                }
              >
                <option value="">(none)</option>
                {list.proxies.flatMap((p) =>
                  p.profile ? [<option key={p.path}>{p.profile.name}</option>] : [],
                )}
              </select>
            </label>
            <ul aria-label="Proxy profile list">
              {list.proxies.length === 0 && <li className="muted">No proxy profiles yet.</li>}
              {list.proxies.map((p) => {
                const name = p.profile?.name ?? p.path;
                const t = tests[name];
                return (
                  <li key={p.path} aria-label={`Proxy profile ${name}`}>
                    <code>{p.path}</code>{' '}
                    {p.profile ? (
                      <span className="muted">
                        {p.profile.kind}{' '}
                        {p.profile.kind === 'pac' ? p.profile.pacUrl : p.profile.server}
                      </span>
                    ) : (
                      <span className="error">{p.error}</span>
                    )}{' '}
                    {p.profile && (
                      <>
                        <button
                          onClick={() => {
                            if (!p.profile) return;
                            setDraft(toDraft(p.profile));
                            setEditing(p.profile.name);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          disabled={t === 'running'}
                          onClick={() => {
                            setTests((x) => ({ ...x, [name]: 'running' }));
                            window.saral.testProxy(root, name).then(
                              (r) => setTests((x) => ({ ...x, [name]: r })),
                              (e: unknown) =>
                                setTests((x) => ({
                                  ...x,
                                  [name]: { ok: false, url: '', message: String(e) },
                                })),
                            );
                          }}
                        >
                          Test proxy
                        </button>
                        <button
                          aria-label={`Delete proxy profile ${name}`}
                          onClick={() => window.saral.deleteProxy(root, name).then(setList, fail)}
                        >
                          Delete
                        </button>
                      </>
                    )}
                    {t && (
                      <div
                        role="status"
                        aria-label={`Test result of ${name}`}
                        className={t !== 'running' && !t.ok ? 'error' : 'muted'}
                      >
                        {t === 'running'
                          ? 'Testing…'
                          : `${t.ok ? 'Reachable' : 'Error'}: ${t.message}`}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {draft ? (
          <form
            aria-label="Proxy profile"
            onSubmit={(e) => {
              e.preventDefault();
              window.saral
                .saveProxy(root, {
                  profile: profileOf(draft),
                  secrets: {
                    ...(draft.username ? { username: draft.username } : {}),
                    ...(draft.password ? { password: draft.password } : {}),
                  },
                  ...(editing ? { previousName: editing } : {}),
                })
                .then((l) => {
                  setList(l);
                  setDraft(null);
                  setEditing(null);
                  setMsg({ text: `Saved proxies/${draft.name.trim()}.yaml` });
                }, fail);
            }}
          >
            <label>
              Name{' '}
              <input
                aria-label="Proxy name"
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <label>
              Kind{' '}
              <select
                aria-label="Proxy kind"
                value={draft.kind}
                onChange={(e) => set({ kind: e.target.value as Kind })}
              >
                <option value="http">http</option>
                <option value="socks">socks</option>
                <option value="pac">pac</option>
              </select>
            </label>
            {draft.kind === 'pac' ? (
              <label>
                PAC URL{' '}
                <input
                  aria-label="PAC URL"
                  value={draft.pacUrl}
                  onChange={(e) => set({ pacUrl: e.target.value })}
                />
              </label>
            ) : (
              <>
                <label>
                  Server{' '}
                  <input
                    aria-label="Proxy server"
                    placeholder="http://host:port"
                    value={draft.server}
                    onChange={(e) => set({ server: e.target.value })}
                  />
                </label>
                <label>
                  Bypass{' '}
                  <input
                    aria-label="Bypass"
                    placeholder="localhost, *.corp.local"
                    value={draft.bypass}
                    onChange={(e) => set({ bypass: e.target.value })}
                  />
                </label>
                <label>
                  Secret ref{' '}
                  <input
                    aria-label="Secret ref"
                    placeholder="corp-proxy"
                    value={draft.secretRef}
                    onChange={(e) => set({ secretRef: e.target.value })}
                  />
                </label>
                {draft.secretRef.trim() && (
                  <>
                    <label>
                      User name{' '}
                      <input
                        aria-label="Proxy user name"
                        autoComplete="off"
                        placeholder="unchanged"
                        value={draft.username}
                        onChange={(e) => set({ username: e.target.value })}
                      />
                    </label>
                    <label>
                      Password{' '}
                      <input
                        aria-label="Proxy password"
                        type="password"
                        autoComplete="off"
                        placeholder="unchanged"
                        value={draft.password}
                        onChange={(e) => set({ password: e.target.value })}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            <div className="dialog-buttons">
              <button type="button" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" disabled={!draft.name.trim()}>
                Save
              </button>
            </div>
          </form>
        ) : (
          <button
            onClick={() => {
              setDraft({ ...EMPTY });
              setEditing(null);
            }}
          >
            New proxy profile
          </button>
        )}
        <div className="dialog-buttons">
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
