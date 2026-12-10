import { useEffect, useState } from 'react';
import type { Connection } from '@saral/model';
import type { EnvironmentDto } from '../../../shared/ipc';

type Field = { key: string; label: string };

const LOGIN_URL: Field = { key: 'loginUrl', label: 'Login URL' };
const CLIENT_ID: Field = { key: 'clientId', label: 'Client ID' };
const SECRET_REF: Field = { key: 'secretRef', label: 'Secret ref' };

/** Settings an environment may replace, per auth type (same keys as the connection file). */
export const OVERRIDE_FIELDS: Record<Connection['auth'], Field[]> = {
  sfCli: [{ key: 'alias', label: 'CLI alias' }],
  oauthJwt: [
    { key: 'username', label: 'Username' },
    LOGIN_URL,
    CLIENT_ID,
    { key: 'certPath', label: 'Private key file' },
    SECRET_REF,
  ],
  oauthWeb: [LOGIN_URL, CLIENT_ID, SECRET_REF],
  oauthClientCredentials: [{ key: 'loginUrl', label: 'My Domain URL' }, CLIENT_ID, SECRET_REF],
};

const message = (e: unknown) =>
  String((e as Error).message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

type Values = Record<string, string>;

function valuesOf(env: EnvironmentDto, name: string): Values {
  const o = (env.environment.overrides?.[name] ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));
}

interface Props {
  root: string;
  connection: Connection;
  onClose: () => void;
}

/**
 * Environment overrides for one connection: per environment file, the values that replace the
 * connection's settings (user, alias, login URL…) for runs in that environment.
 */
export function EnvironmentOverrides({ root, connection, onClose }: Props) {
  const [envs, setEnvs] = useState<EnvironmentDto[] | null>(null);
  const [values, setValues] = useState<Record<string, Values>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const fields = OVERRIDE_FIELDS[connection.auth];
  const base = connection as unknown as Record<string, unknown>;

  useEffect(() => {
    window.saral.listEnvironments(root).then(
      (list) => {
        setEnvs(list);
        setValues(Object.fromEntries(list.map((e) => [e.path, valuesOf(e, connection.name)])));
      },
      (e) => setError(message(e)),
    );
  }, [root, connection.name]);

  const save = async (env: EnvironmentDto, clear = false) => {
    setError(null);
    setSaved(null);
    try {
      const raw = clear ? null : (values[env.path] ?? {});
      const next = await window.saral.saveEnvironmentOverride(root, env.path, connection.name, raw);
      setEnvs((list) => list?.map((e) => (e.path === next.path ? next : e)) ?? null);
      setValues((v) => ({ ...v, [env.path]: valuesOf(next, connection.name) }));
      setSaved(env.environment.name);
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <section className="env-overrides" aria-label={`Environment overrides for ${connection.name}`}>
      <h3>Per environment: {connection.name}</h3>
      <p className="muted">
        Leave a field empty to use the connection&apos;s own value (shown greyed out).
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {envs === null && !error && <p className="muted">Loading environments…</p>}
      {envs?.length === 0 && <p className="muted">This project has no environments yet.</p>}
      {envs?.map((env) => (
        <fieldset key={env.path} aria-label={`Environment ${env.environment.name}`}>
          <legend>{env.environment.name}</legend>
          {fields.map((f) => (
            <label key={f.key}>
              {f.label}{' '}
              <input
                value={values[env.path]?.[f.key] ?? ''}
                placeholder={base[f.key] === undefined ? '' : String(base[f.key])}
                onChange={(e) =>
                  setValues((v) => ({
                    ...v,
                    [env.path]: { ...v[env.path], [f.key]: e.target.value },
                  }))
                }
              />
            </label>
          ))}
          <div>
            <button type="button" onClick={() => void save(env)}>
              Save {env.environment.name}
            </button>
            {env.environment.overrides?.[connection.name] && (
              <button type="button" onClick={() => void save(env, true)}>
                Clear {env.environment.name}
              </button>
            )}
          </div>
        </fieldset>
      ))}
      {saved && (
        <p className="muted" role="status">
          Saved the {saved} override.
        </p>
      )}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </section>
  );
}
