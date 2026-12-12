import { useState, type FormEvent } from 'react';

/**
 * Password variables: store a value in the OS keychain under a key. Tests and environments
 * declare `{ type: password, key }`; the value never goes into a project file.
 */
export function PasswordVariables() {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const err = (e: unknown) =>
    setStatus({ text: e instanceof Error ? e.message : String(e), error: true });
  const save = (e: FormEvent) => {
    e.preventDefault();
    window.saral
      .setPasswordVariable(key.trim(), value)
      .then(() => {
        setValue('');
        setStatus({
          text: `Stored "${key.trim()}" in the keychain. Use { type: password, key: ${key.trim()} }.`,
        });
      })
      .catch(err);
  };
  return (
    <section aria-label="Password variables">
      <h3>Password variables</h3>
      <p className="muted small">
        Values stay in the OS keychain (CI: <code>SARAL_SECRET_VARIABLES_&lt;KEY&gt;</code>) and
        show as *** in logs and results.
      </p>
      <form onSubmit={save} className="inline-form">
        <label>
          Key
          <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="LeadPortal" />
        </label>
        <label>
          Value
          <input type="password" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <button type="submit" disabled={!key.trim() || !value}>
          Save to keychain
        </button>
        <button
          type="button"
          disabled={!key.trim()}
          onClick={() =>
            void window.saral
              .deletePasswordVariable(key.trim())
              .then(() => setStatus({ text: `Removed "${key.trim()}" from the keychain.` }))
              .catch(err)
          }
        >
          Remove
        </button>
      </form>
      {status && (
        <p role="status" className={status.error ? 'error' : 'muted'}>
          {status.text}
        </p>
      )}
    </section>
  );
}
