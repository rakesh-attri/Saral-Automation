import type { Evidence } from '@saral/model';

/** Run options: Evidence switches for the next runs only; unset = the test / plan / project's. */
export interface RunToggles {
  screenshots?: boolean | undefined;
  video?: boolean | undefined;
  trace?: boolean | undefined;
}

const ROWS: { key: keyof RunToggles; label: string; title: string }[] = [
  {
    key: 'screenshots',
    label: 'Screenshots on failure',
    title: 'On: a screenshot of every failed step. Off: no screenshots (a step’s own setting wins)',
  },
  { key: 'video', label: 'Video', title: 'On: a video of every test. Off: no video' },
  {
    key: 'trace',
    label: 'Trace',
    title: 'On: a Playwright trace of every test. Off: no trace',
  },
];

/** The run options Evidence of the toggles (undefined when every toggle uses the settings). */
export function togglesEvidence(t: RunToggles): Evidence | undefined {
  const e: Evidence = {};
  if (t.screenshots !== undefined) e.screenshots = t.screenshots ? 'onFailure' : 'never';
  if (t.video !== undefined) e.video = t.video ? 'always' : 'off';
  if (t.trace !== undefined) e.trace = t.trace ? 'always' : 'off';
  return Object.keys(e).length ? e : undefined;
}

/** How many toggles override the settings (shown on the button). */
export const togglesSet = (t: RunToggles): number =>
  ROWS.filter((r) => t[r.key] !== undefined).length;

/** Screenshots on failure, Video, Trace: each Use settings / On / Off, for this session's runs. */
export function RunOptionsFields({
  value,
  onChange,
}: {
  value: RunToggles;
  onChange: (next: RunToggles) => void;
}) {
  return (
    <div className="run-options">
      <p className="run-options-hint">
        For runs started now; test, plan and project Evidence unchanged.
      </p>
      {ROWS.map((r) => {
        const v = value[r.key];
        return (
          <label key={r.key} title={r.title}>
            {r.label}
            <select
              aria-label={r.label}
              value={v === undefined ? '' : v ? 'on' : 'off'}
              onChange={(e) =>
                onChange({
                  ...value,
                  [r.key]: e.target.value === '' ? undefined : e.target.value === 'on',
                })
              }
            >
              <option value="">Use settings</option>
              <option value="on">On</option>
              <option value="off">Off</option>
            </select>
          </label>
        );
      })}
    </div>
  );
}
