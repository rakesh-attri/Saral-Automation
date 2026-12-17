import { useEffect, useState } from 'react';
import type { BrowserPermission, BrowserPermissions } from '@saral/model';

const ROWS: { key: keyof BrowserPermissions; label: string }[] = [
  { key: 'notifications', label: 'Notifications' },
  { key: 'geolocation', label: 'Location' },
  { key: 'clipboard', label: 'Clipboard' },
  { key: 'camera', label: 'Camera' },
  { key: 'microphone', label: 'Microphone' },
];

const VALUES: { value: BrowserPermission; label: string }[] = [
  { value: 'block', label: 'Block' },
  { value: 'allow', label: 'Allow' },
  { value: 'ask', label: 'Ask' },
];

/**
 * Browser permissions (`saral.project.yaml` `browser.permissions`): what the Saral Recorder and
 * run browsers answer when a page asks. Applies the next time a browser opens.
 */
export function BrowserPermissionsDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const [value, setValue] = useState<BrowserPermissions | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const fail = (e: unknown) => setMsg({ text: String((e as Error).message ?? e), error: true });

  useEffect(() => {
    window.saral.getBrowserPermissions(root).then(setValue, fail);
  }, [root]);

  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-label="Browser permissions">
        <strong>Browser permissions</strong>
        <p className="muted">
          What the browser answers when a page asks. Block: no prompt, the page is told no. Ask: the
          browser shows its own prompt. Applies the next time a browser opens.
        </p>
        {msg && (
          <p role={msg.error ? 'alert' : 'status'} className={msg.error ? 'error' : 'muted'}>
            {msg.text}
          </p>
        )}
        {value && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              window.saral.setBrowserPermissions(root, value).then((v) => {
                setValue(v);
                setMsg({ text: 'Browser permissions saved' });
              }, fail);
            }}
          >
            {ROWS.map((r) => (
              <label key={r.key} style={{ display: 'block' }}>
                {r.label}{' '}
                <select
                  aria-label={r.label}
                  value={value[r.key]}
                  onChange={(e) =>
                    setValue({ ...value, [r.key]: e.target.value as BrowserPermission })
                  }
                >
                  {VALUES.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button type="submit">Save</button>{' '}
            <button type="button" onClick={onClose}>
              Close
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
