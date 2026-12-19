import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BuilderLaunchOptions, NewTestInput } from '../../../shared/ipc';

export interface NewTestLaunch extends BuilderLaunchOptions {
  connection: string;
}

/** Values the dialog opens with (*Record your first test*: Sales app, Lead New). */
export interface NewTestPreset {
  name?: string;
  folder?: string;
  connection?: string;
  /** App API name; when the org has none by that name, an app with this label is used. */
  app?: string;
  appLabel?: string;
  startKind?: StartKind;
  object?: string;
}

/** An app name without the `standard__` prefix some orgs report. */
const bareApp = (n: string) => n.replace(/^standard__/, '');

/** *Record your first test* (Setup guide): a new Lead in the Sales app. */
export const FIRST_TEST_PRESET: NewTestPreset = {
  name: 'My first test',
  folder: 'lead',
  app: 'LightningSales',
  appLabel: 'Sales',
  startKind: 'new',
  object: 'Lead',
};

interface Props {
  root: string;
  onCreated: (relPath: string, launch: NewTestLaunch | null) => void;
  onCancel: () => void;
  /** No connection yet: *Connect to Salesforce* opens the Connections panel. */
  onConnect?: () => void;
  initial?: NewTestPreset | undefined;
}

export type StartKind = '' | 'new' | 'list' | 'record';

const DOCK_KEY = 'saral.recorderDocked';

/** The main process's message without Electron's "Error invoking remote method …" prefix. */
const errText = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/**
 * New Test dialog (M13a): name, folder (pick one or create it inline), connection, the
 * Salesforce app, an optional start page and *Launch Saral Recorder*. With a connection the test
 * starts with UI Connect and UI Navigate steps to the app and the start page; the Recorder opens
 * there (docked beside the browser unless *Docked Recorder* is off).
 */
export function NewTestDialog({ root, onCreated, onCancel, onConnect, initial }: Props) {
  const [name, setName] = useState(initial?.name ?? '');
  const [folder, setFolder] = useState(initial?.folder ?? '');
  const [folders, setFolders] = useState<string[]>([]);
  const [connections, setConnections] = useState<string[] | null>(null);
  const [connection, setConnection] = useState(initial?.connection ?? '');
  const [apps, setApps] = useState<{ name: string; label: string }[] | null>(null);
  const [app, setApp] = useState('');
  /** The preset app, applied once the org's apps are read (then dropped). */
  const presetApp = useRef(initial?.app ? { name: initial.app, label: initial.appLabel } : null);
  const [objects, setObjects] = useState<{ apiName: string; label: string }[]>([]);
  const [startKind, setStartKind] = useState<StartKind>(initial?.startKind ?? '');
  const [object, setObject] = useState(initial?.object ?? '');
  const [recordId, setRecordId] = useState('');
  const [launch, setLaunch] = useState(true);
  const [docked, setDocked] = useState(() => localStorage.getItem(DOCK_KEY) !== 'false');
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  /** The app list could not be read: the dialog offers *Retry*. */
  const [appsFailed, setAppsFailed] = useState(false);
  const [appsTry, setAppsTry] = useState(0);

  useEffect(() => {
    window.saral
      .listConnections(root)
      .then((cs) => {
        const names = cs.map((c) => c.connection.name);
        setConnections(names);
        setConnection((c) => c || names[0] || '');
      })
      .catch((e: unknown) => setError(String(e)));
    window.saral
      .listTestFolders(root)
      .then(setFolders)
      .catch(() => setFolders([]));
  }, [root]);

  // The org's apps and objects from the Metadata Cache (fetched once when not cached yet).
  useEffect(() => {
    if (!connection) return;
    let live = true;
    window.saral
      .metadataComponents(root, connection, 'app')
      .then((cs) => {
        if (!live) return;
        const list = cs
          .map((c) => ({ name: c.name, label: c.label }))
          .sort((a, b) => a.label.localeCompare(b.label));
        setApps(list);
        const want = presetApp.current;
        presetApp.current = null;
        const found =
          want &&
          (list.find((a) => bareApp(a.name) === bareApp(want.name)) ??
            list.find((a) => want.label && a.label === want.label));
        if (found) setApp(found.name);
        if (!list.length) setHint('No apps in the Metadata Cache: run Sync Metadata first.');
      })
      .catch((e: unknown) => {
        if (!live) return;
        setApps([]);
        setAppsFailed(true);
        setHint(`Apps could not be read: ${errText(e)}`);
      });
    window.saral
      .metadataObjects(root, connection)
      .then((os) => {
        if (!live) return;
        setObjects(
          os
            .filter((o) => o.layoutable)
            .map((o) => ({ apiName: o.apiName, label: o.label }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        );
      })
      .catch(() => live && setObjects([]));
    return () => {
      live = false;
    };
  }, [root, connection, appsTry]);

  /** Back to "Loading apps…" before the list is read again (other connection, or *Retry*). */
  const resetApps = () => {
    setApps(null);
    setAppsFailed(false);
    setHint(null);
  };

  const addFolder = async () => {
    setError(null);
    try {
      const f = await window.saral.createTestFolder(root, folder);
      setFolders((fs) => [...new Set([...fs, f])].sort());
      setFolder(f);
    } catch (err) {
      setError(String((err as Error).message ?? err));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (startKind && !object) throw new Error('Choose the object of the start page');
      if (startKind === 'record' && !recordId.trim())
        throw new Error('Enter the record id of the start page');
      const input: NewTestInput = {
        name,
        folder,
        connection: connection || null,
        ...(connection && app ? { app } : {}),
        ...(connection && startKind
          ? {
              startPage: {
                object,
                kind: startKind,
                ...(startKind === 'record' ? { recordId: recordId.trim() } : {}),
              },
            }
          : {}),
      };
      const rel = await window.saral.createTest(root, input);
      localStorage.setItem(DOCK_KEY, String(docked));
      onCreated(
        rel,
        launch && connection ? { connection, replay: true, docked, autoNav: docked } : null,
      );
    } catch (err) {
      setError(String((err as Error).message ?? err));
    }
  };

  const noConnection = connections !== null && connections.length === 0;

  return (
    <div className="dialog-backdrop">
      <form
        className="dialog new-test-dialog"
        aria-label="New test"
        onSubmit={(e) => void submit(e)}
      >
        <h3>New test</h3>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </label>
        <div className="field-row">
          <label>
            Folder under tests/
            <input value={folder} placeholder="lead" onChange={(e) => setFolder(e.target.value)} />
          </label>
          <label>
            Existing folder
            <select
              aria-label="Existing folder"
              value=""
              onChange={(e) => setFolder(e.target.value)}
            >
              <option value="">Choose…</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!folder.trim() || folders.includes(folder.trim())}
            title="Create this folder under tests/ now"
            onClick={() => void addFolder()}
          >
            New folder
          </button>
        </div>
        {noConnection ? (
          <div className="connect-prompt" role="note" aria-label="No connection">
            <span>This project has no Salesforce connection yet.</span>
            {onConnect && (
              <button type="button" className="primary" onClick={onConnect}>
                Connect to Salesforce
              </button>
            )}
          </div>
        ) : (
          <label>
            Connection
            <select
              aria-label="Connection"
              value={connection}
              onChange={(e) => {
                setConnection(e.target.value);
                resetApps();
                setApp('');
                setObjects([]);
              }}
            >
              <option value="">(none)</option>
              {(connections ?? []).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
        {connection && (
          <>
            <label>
              App
              <select aria-label="App" value={app} onChange={(e) => setApp(e.target.value)}>
                <option value="">{apps === null ? 'Loading apps…' : '(the default app)'}</option>
                {(apps ?? []).map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="start-page">
              <legend>Start page (optional)</legend>
              <select
                aria-label="Start page"
                value={startKind}
                onChange={(e) => setStartKind(e.target.value as StartKind)}
              >
                <option value="">(app home)</option>
                <option value="new">New record</option>
                <option value="list">List view</option>
                <option value="record">Record</option>
              </select>
              {startKind && (
                <select
                  aria-label="Start page object"
                  value={object}
                  onChange={(e) => setObject(e.target.value)}
                >
                  <option value="">Object…</option>
                  {objects.map((o) => (
                    <option key={o.apiName} value={o.apiName}>
                      {o.label} ({o.apiName})
                    </option>
                  ))}
                </select>
              )}
              {startKind === 'record' && (
                <input
                  aria-label="Start page record id"
                  placeholder="Record id or {Variable}"
                  value={recordId}
                  onChange={(e) => setRecordId(e.target.value)}
                />
              )}
            </fieldset>
            {hint && (
              <p className="muted" role="note" aria-label="Apps">
                {hint}{' '}
                {appsFailed && (
                  <button
                    type="button"
                    onClick={() => {
                      resetApps();
                      setAppsTry((n) => n + 1);
                    }}
                  >
                    Retry
                  </button>
                )}
              </p>
            )}
          </>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={launch}
            disabled={!connection}
            onChange={(e) => setLaunch(e.target.checked)}
          />{' '}
          Launch Saral Recorder
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={docked}
            disabled={!connection || !launch}
            onChange={(e) => setDocked(e.target.checked)}
          />{' '}
          Docked Recorder (browser left, Recorder right)
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button type="submit" className="primary">
            Create
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </footer>
      </form>
    </div>
  );
}
