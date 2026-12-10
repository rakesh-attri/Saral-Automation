import { useEffect, useState, type FormEvent } from 'react';

interface Props {
  root: string;
  onCreated: (relPath: string, launch: { connection: string } | null) => void;
  onCancel: () => void;
}

/** New Test: name, folder, connection, and "Launch Saral Recorder" (spec §6.1 step 1). */
export function NewTestDialog({ root, onCreated, onCancel }: Props) {
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [connections, setConnections] = useState<string[]>([]);
  const [connection, setConnection] = useState('');
  const [launch, setLaunch] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.saral
      .listConnections(root)
      .then((cs) => {
        const names = cs.map((c) => c.connection.name);
        setConnections(names);
        setConnection((c) => c || names[0] || '');
      })
      .catch((e: unknown) => setError(String(e)));
  }, [root]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const rel = await window.saral.createTest(root, {
        name,
        folder,
        connection: connection || null,
      });
      onCreated(rel, launch && connection ? { connection } : null);
    } catch (err) {
      setError(String((err as Error).message ?? err));
    }
  };

  return (
    <form className="dialog" aria-label="New test" onSubmit={(e) => void submit(e)}>
      <h3>New test</h3>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label>
        Folder under tests/
        <input value={folder} placeholder="lead" onChange={(e) => setFolder(e.target.value)} />
      </label>
      <label>
        Connection
        <select
          aria-label="Connection"
          value={connection}
          onChange={(e) => setConnection(e.target.value)}
        >
          <option value="">(none)</option>
          {connections.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={launch}
          disabled={!connection}
          onChange={(e) => setLaunch(e.target.checked)}
        />{' '}
        Launch Saral Recorder
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <footer>
        <button type="submit">Create</button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </footer>
    </form>
  );
}
