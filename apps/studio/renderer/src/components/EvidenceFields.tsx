import { createContext, useEffect, useState } from 'react';
import {
  EVIDENCE_SOURCE_LABEL,
  EVIDENCE_VALUE_LABEL,
  cleanEvidence,
  resolveEvidence,
  type Evidence,
  type EvidenceKey,
  type EvidenceLayers,
  type ResolvedEvidence,
} from '@saral/model';

const FIELDS: { key: EvidenceKey; label: string; values: readonly string[] }[] = [
  {
    key: 'screenshots',
    label: 'Screenshots',
    values: ['never', 'onFailure', 'always', 'beforeAfter'],
  },
  { key: 'screenshotArea', label: 'Screenshot area', values: ['viewport', 'fullPage', 'element'] },
  { key: 'video', label: 'Video', values: ['off', 'onFailure', 'always'] },
  { key: 'trace', label: 'Trace', values: ['off', 'onFailure', 'always'] },
];

/** "On failure · from project": an inherited Evidence value and where it comes from. */
export function inheritedLabel(value: string, source: keyof typeof EVIDENCE_SOURCE_LABEL): string {
  const v = EVIDENCE_VALUE_LABEL[value] ?? value;
  return source === 'default' ? `${v} · default` : `${v} · from ${EVIDENCE_SOURCE_LABEL[source]}`;
}

/**
 * Evidence: Screenshots, Screenshot area, Video and Trace of a test, plan or the project. Each
 * select's first option is Inherit, showing the value the layers below give and where it comes
 * from (`below`: the layers under this one).
 */
export function EvidenceFields({
  value,
  below,
  onChange,
  idPrefix = 'evidence',
}: {
  value: Evidence | undefined;
  below: EvidenceLayers;
  onChange: (next: Evidence | undefined) => void;
  idPrefix?: string;
}) {
  const inherited = resolveEvidence(below);
  return (
    <div className="evidence-fields">
      {FIELDS.map((f) => {
        const id = `${idPrefix}-${f.key}`;
        const own = value?.[f.key];
        const inh = inherited[f.key];
        return (
          <div key={f.key} className="field">
            <label htmlFor={id}>{f.label}</label>
            <select
              id={id}
              aria-label={f.label}
              value={own ?? ''}
              onChange={(e) =>
                onChange(cleanEvidence({ ...value, [f.key]: e.target.value || undefined }))
              }
            >
              <option value="">Inherit ({inheritedLabel(inh.value, inh.source)})</option>
              {f.values.map((v) => (
                <option key={v} value={v}>
                  {EVIDENCE_VALUE_LABEL[v] ?? v}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}

/** The open project's Evidence (`saral.project.yaml`), reloaded when `root` changes. */
export function useProjectEvidence(root: string | null | undefined): Evidence | undefined {
  const [value, setValue] = useState<Evidence | undefined>(undefined);
  useEffect(() => {
    if (!root) return;
    let live = true;
    // Only a hint: a missing or unreadable project file shows the defaults.
    const load = () =>
      Promise.resolve()
        .then(() => window.saral.getProjectEvidence(root))
        .then(
          (v) => live && setValue(v ?? undefined),
          () => live && setValue(undefined),
        );
    void load();
    const refresh = () => void load();
    window.addEventListener(PROJECT_EVIDENCE_EVENT, refresh);
    return () => {
      live = false;
      window.removeEventListener(PROJECT_EVIDENCE_EVENT, refresh);
    };
  }, [root]);
  return value;
}

/** Fired on `window` after the project's Evidence is saved, so open editors refresh their hints. */
export const PROJECT_EVIDENCE_EVENT = 'saral:project-evidence';

/** Project Evidence (`saral.project.yaml` `evidence`): defaults for every test and plan. */
export function EvidenceDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const [value, setValue] = useState<Evidence | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const fail = (e: unknown) => setMsg({ text: String((e as Error).message ?? e), error: true });

  useEffect(() => {
    window.saral.getProjectEvidence(root).then(setValue, fail);
  }, [root]);

  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-label="Project evidence">
        <strong>Evidence</strong>
        <p className="muted">
          What runs keep besides results, for every test of the project. A plan&apos;s or
          test&apos;s own Evidence wins, and a step&apos;s Behaviour wins for its screenshots.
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
              window.saral.setProjectEvidence(root, value).then((v) => {
                setValue(v);
                setMsg({ text: 'Evidence saved' });
                window.dispatchEvent(new Event(PROJECT_EVIDENCE_EVENT));
              }, fail);
            }}
          >
            <EvidenceFields
              idPrefix="project-evidence"
              value={value}
              below={{}}
              onChange={(v) => setValue(v ?? {})}
            />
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

/**
 * The Evidence the open test runs with (test > project > defaults), for the step Behaviour
 * section's Inherit hint. Null outside a test: the defaults are shown.
 */
export const EffectiveEvidenceContext = createContext<ResolvedEvidence | null>(null);

/** The saved test's Evidence and the project's, resolved (the Saral Recorder's panel). */
export function useTestEvidence(root: string, relPath: string): ResolvedEvidence {
  const project = useProjectEvidence(root);
  const [test, setTest] = useState<Evidence | undefined>(undefined);
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => window.saral.readTest(root, relPath))
      .then(
        (r) => live && setTest(r?.ok ? r.test.evidence : undefined),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [root, relPath]);
  return resolveEvidence({ test, project });
}
