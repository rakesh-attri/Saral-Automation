import { useEffect, useState, type FormEvent } from 'react';
import type { Connection } from '@saral/model';
import type { ConnectionDto, OrgInfoDto } from '../../../shared/ipc';
import type { Usage } from '@saral/model';
import { UsageList } from './MetadataExplorer';
import { PasswordVariables } from './PasswordVariables';
import { EnvironmentOverrides } from './EnvironmentOverrides';

type Auth = Connection['auth'];

interface Draft {
  name: string;
  auth: Auth;
  loginUrl: string;
  apiVersion: string;
  username: string;
  clientId: string;
  callbackPort: string;
  certPath: string;
  alias: string;
  /** Run as user: admin connection and user. */
  via: string;
  user: string;
  /** Run as user into an Experience Cloud site (site name); empty = the Lightning app. */
  site: string;
  /** Web connection URL. */
  url: string;
  /** Classic mode: which Salesforce UI the browser opens. */
  ui: 'lightning' | 'classic';
}

const SECRET_FIELDS: Record<Auth, { key: string; label: string }[]> = {
  oauthWeb: [{ key: 'clientSecret', label: 'Consumer secret (only if the app requires it)' }],
  oauthJwt: [{ key: 'privateKey', label: 'Private key (PEM, optional; else read from key file)' }],
  oauthClientCredentials: [{ key: 'clientSecret', label: 'Consumer secret' }],
  sfCli: [],
  runAs: [],
  web: [],
};

const AUTH_LABEL: Record<Auth, string> = {
  oauthWeb: 'OAuth web (browser sign-in)',
  oauthJwt: 'OAuth JWT (certificate)',
  oauthClientCredentials: 'OAuth client credentials',
  sfCli: 'Salesforce CLI alias',
  runAs: 'Run as user (through an admin connection)',
  web: 'Web site (non-Salesforce, no sign-in)',
};

const empty: Draft = {
  name: '',
  auth: 'sfCli',
  loginUrl: 'https://login.salesforce.com',
  apiVersion: '62.0',
  username: '',
  clientId: '',
  callbackPort: '1717',
  certPath: '',
  alias: '',
  via: '',
  user: '',
  site: '',
  url: '',
  ui: 'lightning',
};

function toDraft(d: ConnectionDto): Draft {
  const c = d.connection;
  return {
    ...empty,
    name: c.name,
    auth: c.auth,
    loginUrl: c.loginUrl,
    apiVersion: c.apiVersion,
    username: 'username' in c ? c.username : '',
    clientId: 'clientId' in c ? c.clientId : '',
    callbackPort: c.auth === 'oauthWeb' ? String(c.callbackPort) : '1717',
    certPath: c.auth === 'oauthJwt' ? c.certPath : '',
    alias: c.auth === 'sfCli' ? c.alias : '',
    via: c.auth === 'runAs' ? c.runAs.via : '',
    user: c.auth === 'runAs' ? c.runAs.user : '',
    site: c.auth === 'runAs' ? (c.runAs.site ?? '') : '',
    url: c.auth === 'web' ? c.url : '',
    ui: c.ui,
  };
}

function toConnection(d: Draft): Record<string, unknown> {
  const base = {
    name: d.name.trim(),
    auth: d.auth,
    loginUrl: d.loginUrl,
    apiVersion: d.apiVersion,
    ...(d.ui === 'classic' ? { ui: 'classic' } : {}),
  };
  switch (d.auth) {
    case 'web':
      return { name: base.name, auth: 'web', url: d.url.trim() };
    case 'sfCli':
      return { ...base, alias: d.alias };
    case 'runAs':
      return {
        name: base.name,
        auth: d.auth,
        apiVersion: d.apiVersion,
        runAs: {
          via: d.via,
          user: d.user.trim(),
          ...(d.site.trim() ? { site: d.site.trim() } : {}),
        },
      };
    case 'oauthClientCredentials':
      return { ...base, clientId: d.clientId };
    case 'oauthWeb':
      return { ...base, clientId: d.clientId, callbackPort: Number(d.callbackPort) };
    case 'oauthJwt':
      return { ...base, clientId: d.clientId, username: d.username, certPath: d.certPath };
  }
}

const message = (e: unknown) =>
  String((e as Error).message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

interface Props {
  root: string;
  /** Called after a connection file is added, renamed or deleted, so the explorer can refresh. */
  onFilesChanged?: () => void;
  /** Find Usages result clicked: open that file, with the step selected. */
  onOpenStep?: (path: string, stepId: string | null) => void;
}

export function ConnectionsPanel({ root, onFilesChanged, onOpenStep }: Props) {
  const [usages, setUsages] = useState<{ title: string; list: Usage[] | null } | null>(null);
  const [items, setItems] = useState<ConnectionDto[]>([]);
  const [editing, setEditing] = useState<{
    draft: Draft;
    previous?: string;
    stored: string[];
  } | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<{ name: string; org: OrgInfoDto } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [overridesFor, setOverridesFor] = useState<Connection | null>(null);

  const refresh = () =>
    window.saral.listConnections(root).then(setItems, (e) => setError(message(e)));
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the project changes
  }, [root]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const save = (ev: FormEvent) => {
    ev.preventDefault();
    if (!editing) return;
    void run('save', async () => {
      const filled = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== ''));
      await window.saral.saveConnection(root, {
        connection: toConnection(editing.draft),
        secrets: filled,
        ...(editing.previous ? { previousName: editing.previous } : {}),
      });
      setEditing(null);
      setSecrets({});
      await refresh();
      onFilesChanged?.();
    });
  };

  const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
    setEditing((s) => (s ? { ...s, draft: { ...s.draft, [k]: e.target.value } } : s));

  const d = editing?.draft;
  return (
    <div className="connections" role="region" aria-label="Connections">
      <h2>Connections</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ul className="conn-list">
        {items.map((it) => {
          const c = it.connection;
          return (
            <li key={c.name}>
              <strong>{c.name}</strong> <span className="muted">{AUTH_LABEL[c.auth]}</span>
              {'username' in c && <span className="muted"> · {c.username}</span>}
              {c.auth === 'runAs' && (
                <span className="muted">
                  {' '}
                  · {c.runAs.user} via {c.runAs.via}
                </span>
              )}
              <span className="spacer" />
              <button
                disabled={!!busy}
                onClick={() =>
                  void run(`test:${c.name}`, async () => {
                    setInfo({ name: c.name, org: await window.saral.testConnection(root, c.name) });
                  })
                }
              >
                {busy === `test:${c.name}` ? 'Testing…' : 'Test connection'}
              </button>
              {c.auth === 'oauthWeb' && (
                <button
                  disabled={!!busy}
                  onClick={() =>
                    void run(`auth:${c.name}`, async () => {
                      await window.saral.authorizeConnection(root, c.name);
                      await refresh();
                    })
                  }
                >
                  {it.storedSecrets.includes('refreshToken') ? 'Re-authorize…' : 'Authorize…'}
                </button>
              )}
              <button
                disabled={!!busy}
                onClick={() =>
                  void run(`open:${c.name}`, async () => {
                    const r = await window.saral.openMetadataExplorer(root, c.name);
                    setOpened(`${c.name}: browser open at ${r.url}`);
                  })
                }
              >
                Open browser
              </button>
              <button
                disabled={!!busy}
                onClick={() => {
                  setSecrets({});
                  setEditing({ draft: toDraft(it), previous: c.name, stored: it.storedSecrets });
                }}
              >
                Edit
              </button>
              <button disabled={!!busy} onClick={() => setOverridesFor(c)}>
                Per environment
              </button>
              <button
                disabled={!!busy}
                onClick={() => {
                  setUsages({ title: c.name, list: null });
                  window.saral
                    .findUsages(root, { kind: 'connection', name: c.name })
                    .then((list) => setUsages({ title: c.name, list }))
                    .catch((e: unknown) => setError(message(e)));
                }}
              >
                Find Usages
              </button>
              <button
                disabled={!!busy}
                onClick={() =>
                  void run(`del:${c.name}`, async () => {
                    if (!window.confirm(`Delete connection ${c.name} and its keychain entries?`))
                      return;
                    await window.saral.deleteConnection(root, c.name);
                    await refresh();
                    onFilesChanged?.();
                  })
                }
              >
                Delete
              </button>
            </li>
          );
        })}
        {items.length === 0 && <li className="muted">No connections yet.</li>}
      </ul>
      <PasswordVariables />
      {usages && (
        <UsageList
          title={usages.title}
          list={usages.list}
          onClose={() => setUsages(null)}
          onOpen={onOpenStep}
        />
      )}
      {!editing && (
        <button onClick={() => setEditing({ draft: { ...empty }, stored: [] })}>
          Add connection
        </button>
      )}

      {info && (
        <dl className="org-info" aria-label="Connection result">
          <dt>Connection</dt>
          <dd>{info.name}</dd>
          <dt>Org name</dt>
          <dd>{info.org.orgName}</dd>
          <dt>Org ID</dt>
          <dd>{info.org.orgId}</dd>
          <dt>User</dt>
          <dd>{info.org.username}</dd>
          <dt>API version</dt>
          <dd>{info.org.apiVersion}</dd>
        </dl>
      )}
      {opened && <p className="muted">{opened}</p>}
      {overridesFor && (
        <EnvironmentOverrides
          root={root}
          connection={overridesFor}
          onClose={() => setOverridesFor(null)}
        />
      )}

      {editing && d && (
        <form className="conn-form" onSubmit={save} aria-label="Connection form">
          <label>
            Name <input value={d.name} onChange={set('name')} required />
          </label>
          <label>
            Type{' '}
            <select value={d.auth} onChange={set('auth')}>
              {(Object.keys(AUTH_LABEL) as Auth[]).map((a) => (
                <option key={a} value={a}>
                  {AUTH_LABEL[a]}
                </option>
              ))}
            </select>
          </label>
          {d.auth === 'web' && (
            <label>
              URL <input value={d.url} onChange={set('url')} required placeholder="https://…" />
            </label>
          )}
          {d.auth !== 'web' && (
            <label>
              Salesforce UI{' '}
              <select value={d.ui} onChange={set('ui')} aria-label="Salesforce UI">
                <option value="lightning">Lightning</option>
                <option value="classic">Classic</option>
              </select>
            </label>
          )}
          {d.auth !== 'sfCli' && d.auth !== 'runAs' && d.auth !== 'web' && (
            <label>
              {d.auth === 'oauthClientCredentials' ? 'My Domain URL' : 'Login URL'}{' '}
              <input value={d.loginUrl} onChange={set('loginUrl')} required />
            </label>
          )}
          {d.auth !== 'web' && (
            <label>
              API version <input value={d.apiVersion} onChange={set('apiVersion')} required />
            </label>
          )}
          {d.auth === 'sfCli' && (
            <label>
              CLI alias <input value={d.alias} onChange={set('alias')} required />
              <span className="muted">
                Uses the session from: sf org login web --alias {d.alias || '<alias>'}
              </span>
            </label>
          )}
          {d.auth === 'oauthJwt' && (
            <label>
              Username <input value={d.username} onChange={set('username')} required />
            </label>
          )}
          {d.auth === 'runAs' && (
            <>
              <label>
                Admin connection{' '}
                <select value={d.via} onChange={set('via')} required>
                  <option value="">Choose…</option>
                  {items
                    .map((i) => i.connection)
                    .filter((c) => c.auth !== 'runAs' && c.name !== d.name)
                    .map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                User (username or user ID) <input value={d.user} onChange={set('user')} required />
                <span className="muted">
                  Signs in as this user through the admin connection. The org must allow
                  administrators to log in as any user.
                </span>
              </label>
              <label>
                Experience Cloud site (optional) <input value={d.site} onChange={set('site')} />
                <span className="muted">
                  Site name: opens the site as this member (customer or partner user) instead of the
                  Lightning app.
                </span>
              </label>
            </>
          )}
          {d.auth !== 'sfCli' && d.auth !== 'runAs' && d.auth !== 'web' && (
            <label>
              Client ID (consumer key){' '}
              <input value={d.clientId} onChange={set('clientId')} required />
            </label>
          )}
          {d.auth === 'oauthWeb' && (
            <label>
              Callback port <input value={d.callbackPort} onChange={set('callbackPort')} required />
            </label>
          )}
          {d.auth === 'oauthJwt' && (
            <label>
              Private key file <input value={d.certPath} onChange={set('certPath')} required />
            </label>
          )}
          {SECRET_FIELDS[d.auth].map((f) => (
            <label key={f.key}>
              {f.label}{' '}
              {f.key === 'privateKey' ? (
                <textarea
                  value={secrets[f.key] ?? ''}
                  onChange={(e) => setSecrets((s) => ({ ...s, [f.key]: e.target.value }))}
                />
              ) : (
                <input
                  type="password"
                  autoComplete="off"
                  value={secrets[f.key] ?? ''}
                  placeholder={
                    editing.stored.includes(f.key) ? 'Stored in keychain — leave blank to keep' : ''
                  }
                  onChange={(e) => setSecrets((s) => ({ ...s, [f.key]: e.target.value }))}
                />
              )}
            </label>
          ))}
          <p className="muted">
            Secrets are saved only in the OS keychain, never in project files.
          </p>
          <div>
            <button type="submit" disabled={!!busy}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
