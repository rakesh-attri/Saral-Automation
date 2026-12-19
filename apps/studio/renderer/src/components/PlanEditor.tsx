import { useEffect, useState } from 'react';
import {
  cleanEvidence,
  type PlanFolder,
  type PlanSettings,
  type TestInstance,
  type TestPlan,
} from '@saral/model';
import { EvidenceFields, useProjectEvidence } from './EvidenceFields';
import type { BrowserChoice } from '../../../shared/ipc';

const BROWSERS: BrowserChoice[] = ['chromium', 'chrome', 'edge', 'firefox'];
type Sla = NonNullable<PlanSettings['sla']>;

// ---- pure helpers (exported for tests) --------------------------------------------------------

/** Folder at `path` (indexes from the plan's top-level folders). */
export function updateFolder(
  folders: PlanFolder[],
  path: number[],
  fn: (f: PlanFolder) => PlanFolder | null,
): PlanFolder[] {
  const [i, ...rest] = path;
  if (i === undefined) return folders;
  return folders.flatMap((f, k) => {
    if (k !== i) return [f];
    if (rest.length === 0) {
      const next = fn(f);
      return next ? [next] : [];
    }
    return [{ ...f, folders: updateFolder(f.folders, rest, fn) }];
  });
}

export const newFolder = (name: string): PlanFolder => ({
  name,
  tests: [],
  folders: [],
  setup: [],
  teardown: [],
});

const num = (v: string): number | undefined => {
  const t = v.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
};

/** Settings without empty values; undefined when nothing is set. */
export function cleanSettings(s: PlanSettings | undefined): PlanSettings | undefined {
  if (!s) return undefined;
  const sla = s.sla && (s.sla.expectedMs || s.sla.maxMs) ? cleanSla(s.sla) : undefined;
  const out: PlanSettings = {
    ...(s.environment ? { environment: s.environment } : {}),
    ...(s.browser ? { browser: s.browser } : {}),
    ...(s.retries !== undefined ? { retries: s.retries } : {}),
    ...(sla ? { sla } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

function cleanSla(s: Sla | undefined): Sla | undefined {
  if (!s) return undefined;
  const out: Sla = {
    ...(s.expectedMs ? { expectedMs: s.expectedMs } : {}),
    ...(s.maxMs ? { maxMs: s.maxMs } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

function cleanInstance(t: string | TestInstance): string | TestInstance {
  if (typeof t === 'string') return t;
  const settings = cleanSettings(t.settings);
  const name = t.name?.trim();
  const rows = t.rows?.trim();
  if (!settings && !name && !rows) return t.test;
  return {
    test: t.test,
    ...(name ? { name } : {}),
    ...(settings ? { settings } : {}),
    ...(rows ? { rows } : {}),
  };
}

function cleanFolder(f: PlanFolder): PlanFolder {
  const settings = cleanSettings(f.settings);
  return {
    name: f.name.trim(),
    tests: f.tests.map(cleanInstance),
    folders: f.folders.map(cleanFolder),
    ...(settings ? { settings } : {}),
    setup: f.setup,
    teardown: f.teardown,
  };
}

/** The plan as saved: empty optional values dropped (main validates with TestPlanSchema). */
export function cleanPlan(p: TestPlan): TestPlan {
  const sla = cleanSla(p.sla);
  const out: TestPlan = {
    ...p,
    folders: p.folders.map(cleanFolder),
    tagDefinitions: Object.fromEntries(
      Object.entries(p.tagDefinitions)
        .filter(([k]) => k.trim())
        .map(([k, d]) => {
          const s = cleanSla(d.sla);
          return [
            k.trim(),
            {
              ...(d.owner?.trim() ? { owner: d.owner.trim() } : {}),
              ...(d.area?.trim() ? { area: d.area.trim() } : {}),
              ...(d.description?.trim() ? { description: d.description.trim() } : {}),
              ...(s ? { sla: s } : {}),
            },
          ];
        }),
    ),
  };
  if (!sla) delete out.sla;
  else out.sla = sla;
  if (!out.environment) delete out.environment;
  if (!out.browser) delete out.browser;
  if (!out.description) delete out.description;
  if (out.retries === undefined) delete out.retries;
  if (out.headless === undefined) delete out.headless;
  if (!out.watchdog?.idleMs) delete out.watchdog;
  const evidence = cleanEvidence(out.evidence);
  if (evidence) out.evidence = evidence;
  else delete out.evidence;
  return out;
}

const csv = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

// ---- small controls ---------------------------------------------------------------------------

function NumberField({
  label,
  value,
  onChange,
  min,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  min?: number;
}) {
  return (
    <label>
      {label}{' '}
      <input
        type="number"
        aria-label={label}
        min={min}
        value={value ?? ''}
        onChange={(e) => onChange(num(e.target.value))}
      />
    </label>
  );
}

function SlaFields({
  label,
  sla,
  onChange,
}: {
  label: string;
  sla: Sla | undefined;
  onChange: (s: Sla | undefined) => void;
}) {
  return (
    <span className="plan-sla" role="group" aria-label={label}>
      <NumberField
        label={`${label} expected ms`}
        value={sla?.expectedMs}
        min={1}
        onChange={(v) => onChange({ ...sla, expectedMs: v })}
      />
      <NumberField
        label={`${label} max ms`}
        value={sla?.maxMs}
        min={1}
        onChange={(v) => onChange({ ...sla, maxMs: v })}
      />
    </span>
  );
}

function SettingsFields({
  label,
  settings,
  environments,
  onChange,
}: {
  label: string;
  settings: PlanSettings | undefined;
  environments: string[];
  onChange: (s: PlanSettings) => void;
}) {
  const s = settings ?? {};
  return (
    <div className="plan-settings" role="group" aria-label={label}>
      <label>
        Environment{' '}
        <select
          aria-label={`${label} environment`}
          value={s.environment ?? ''}
          onChange={(e) => onChange({ ...s, environment: e.target.value || undefined })}
        >
          <option value="">(inherit)</option>
          {environments.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        Browser{' '}
        <select
          aria-label={`${label} browser`}
          value={s.browser ?? ''}
          onChange={(e) =>
            onChange({ ...s, browser: (e.target.value || undefined) as BrowserChoice | undefined })
          }
        >
          <option value="">(inherit)</option>
          {BROWSERS.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <NumberField
        label={`${label} retries`}
        value={s.retries}
        min={0}
        onChange={(v) => onChange({ ...s, retries: v })}
      />
      <SlaFields label={`${label} SLA`} sla={s.sla} onChange={(sla) => onChange({ ...s, sla })} />
    </div>
  );
}

/** Test paths (setup, teardown, include): remove, or add one from the project. */
function PathList({
  label,
  paths,
  tests,
  onChange,
}: {
  label: string;
  paths: string[];
  tests: string[];
  onChange: (p: string[]) => void;
}) {
  const [pick, setPick] = useState('');
  return (
    <div className="plan-paths" role="group" aria-label={label}>
      <strong>{label}</strong>
      <ul>
        {paths.map((p, i) => (
          <li key={`${p}:${i}`}>
            <code>{p}</code>{' '}
            <button
              aria-label={`Remove ${p} from ${label}`}
              onClick={() => onChange(paths.filter((_, k) => k !== i))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <select
        aria-label={`${label}: test to add`}
        value={pick}
        onChange={(e) => setPick(e.target.value)}
      >
        <option value="">Choose a test…</option>
        {tests.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
      <button
        disabled={!pick}
        onClick={() => {
          onChange([...paths, pick]);
          setPick('');
        }}
      >
        Add to {label.toLowerCase()}
      </button>
    </div>
  );
}

function InstanceRow({
  t,
  environments,
  onChange,
  onRemove,
}: {
  t: string | TestInstance;
  environments: string[];
  onChange: (t: TestInstance) => void;
  onRemove: () => void;
}) {
  const inst: TestInstance = typeof t === 'string' ? { test: t } : t;
  const title = inst.name ? `${inst.name} (${inst.test})` : inst.test;
  return (
    <li className="plan-instance" aria-label={`Test Instance ${title}`}>
      <details>
        <summary>
          <code>{title}</code>{' '}
          <button aria-label={`Remove ${title}`} onClick={onRemove}>
            ×
          </button>
        </summary>
        <label>
          Instance name{' '}
          <input
            aria-label={`Instance name of ${inst.test}`}
            value={inst.name ?? ''}
            onChange={(e) => onChange({ ...inst, name: e.target.value || undefined })}
          />
        </label>
        <label>
          Row filter{' '}
          <input
            aria-label={`Row filter of ${inst.test}`}
            placeholder="{row.Country} == 'IN'"
            value={inst.rows ?? ''}
            onChange={(e) => onChange({ ...inst, rows: e.target.value || undefined })}
          />
        </label>
        <SettingsFields
          label={`Settings of ${title}`}
          settings={inst.settings}
          environments={environments}
          onChange={(settings) => onChange({ ...inst, settings })}
        />
      </details>
    </li>
  );
}

function FolderNode({
  folder,
  path,
  tests,
  environments,
  onChange,
}: {
  folder: PlanFolder;
  path: number[];
  tests: string[];
  environments: string[];
  onChange: (path: number[], fn: (f: PlanFolder) => PlanFolder | null) => void;
}) {
  const [pick, setPick] = useState('');
  const set = (fn: (f: PlanFolder) => PlanFolder | null) => onChange(path, fn);
  return (
    <li role="treeitem" aria-selected={false} aria-label={`Plan Folder ${folder.name}`}>
      <div className="plan-folder-head">
        ▾{' '}
        <input
          aria-label={`Name of Plan Folder ${folder.name}`}
          value={folder.name}
          onChange={(e) => set((f) => ({ ...f, name: e.target.value }))}
        />
        <button
          onClick={() =>
            set((f) => ({
              ...f,
              folders: [...f.folders, newFolder(`Folder${f.folders.length + 1}`)],
            }))
          }
        >
          Add folder
        </button>
        <button aria-label={`Remove Plan Folder ${folder.name}`} onClick={() => set(() => null)}>
          Remove
        </button>
      </div>
      <details>
        <summary>Folder settings, setup and teardown</summary>
        <SettingsFields
          label={`Settings of ${folder.name}`}
          settings={folder.settings}
          environments={environments}
          onChange={(settings) => set((f) => ({ ...f, settings }))}
        />
        <PathList
          label={`Setup of ${folder.name}`}
          paths={folder.setup}
          tests={tests}
          onChange={(setup) => set((f) => ({ ...f, setup }))}
        />
        <PathList
          label={`Teardown of ${folder.name}`}
          paths={folder.teardown}
          tests={tests}
          onChange={(teardown) => set((f) => ({ ...f, teardown }))}
        />
      </details>
      <ul role="group">
        {folder.tests.map((t, i) => (
          <InstanceRow
            key={i}
            t={t}
            environments={environments}
            onChange={(inst) =>
              set((f) => ({ ...f, tests: f.tests.map((x, k) => (k === i ? inst : x)) }))
            }
            onRemove={() => set((f) => ({ ...f, tests: f.tests.filter((_, k) => k !== i) }))}
          />
        ))}
        {folder.folders.map((sub, i) => (
          <FolderNode
            key={i}
            folder={sub}
            path={[...path, i]}
            tests={tests}
            environments={environments}
            onChange={onChange}
          />
        ))}
      </ul>
      <div className="plan-add-test">
        <select
          aria-label={`Test to add to ${folder.name}`}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">Choose a test…</option>
          {tests.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button
          disabled={!pick}
          onClick={() => {
            set((f) => ({ ...f, tests: [...f.tests, pick] }));
            setPick('');
          }}
        >
          Add test
        </button>
      </div>
    </li>
  );
}

// ---- editor ------------------------------------------------------------------------------------

/**
 * Plan editor: a form over a Test Plan (`plans/*.plan.yaml`) — Plan Folders with Test Instances,
 * plan settings, Test Cycles, SLA, Tag definitions, setup / teardown. Save validates in main.
 */
export function PlanEditor({
  root,
  path,
  tests,
  environments,
  onRun,
}: {
  root: string;
  path: string;
  /** Project test files (Add test). */
  tests: string[];
  environments: string[];
  /** Run plan (saved first). */
  onRun: (path: string) => void;
}) {
  const [plan, setPlan] = useState<TestPlan | null>(null);
  const projectEvidence = useProjectEvidence(root);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [newTag, setNewTag] = useState('');

  useEffect(() => {
    let live = true;
    window.saral.readPlan(root, path).then(
      (d) => {
        if (!live) return;
        setPlan(d.plan);
        setLoadError(d.error);
      },
      (e: unknown) => live && setLoadError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [root, path]);

  if (loadError && !plan)
    return (
      <section aria-label="Plan editor">
        <p role="alert" className="error">
          {path}: {loadError}
        </p>
      </section>
    );
  if (!plan) return <p className="muted">Loading {path}…</p>;

  const edit = (fn: (p: TestPlan) => TestPlan) => {
    setPlan(fn(plan));
    setDirty(true);
  };
  const onFolder = (p: number[], fn: (f: PlanFolder) => PlanFolder | null) =>
    edit((x) => ({ ...x, folders: updateFolder(x.folders, p, fn) }));
  const save = async (): Promise<boolean> => {
    try {
      const d = await window.saral.savePlan(root, path, cleanPlan(plan));
      if (d.plan) setPlan(d.plan);
      setDirty(false);
      setMsg({ text: `Saved ${path}` });
      return true;
    } catch (e) {
      setMsg({ text: String((e as Error).message ?? e), error: true });
      return false;
    }
  };

  return (
    <section className="plan-editor" aria-label="Plan editor">
      <div className="run-toolbar" role="toolbar" aria-label="Plan actions">
        <strong>
          Test Plan {plan.name}
          {dirty ? ' ●' : ''}
        </strong>
        <button onClick={() => void save()}>Save plan</button>
        <button
          onClick={() =>
            void (async () => {
              if (dirty && !(await save())) return;
              onRun(path);
            })()
          }
        >
          Run plan
        </button>
      </div>
      {msg && (
        <p role={msg.error ? 'alert' : 'status'} className={msg.error ? 'error' : 'muted'}>
          {msg.text}
        </p>
      )}

      <fieldset aria-label="Plan settings">
        <legend>Plan settings</legend>
        <label>
          Description{' '}
          <input
            aria-label="Description"
            value={plan.description ?? ''}
            onChange={(e) => edit((p) => ({ ...p, description: e.target.value }))}
          />
        </label>
        <label>
          Environment{' '}
          <select
            aria-label="Plan environment"
            value={plan.environment ?? ''}
            onChange={(e) => edit((p) => ({ ...p, environment: e.target.value || undefined }))}
          >
            <option value="">(project default)</option>
            {environments.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Browser{' '}
          <select
            aria-label="Plan browser"
            value={plan.browser ?? ''}
            onChange={(e) =>
              edit((p) => ({
                ...p,
                browser: (e.target.value || undefined) as BrowserChoice | undefined,
              }))
            }
          >
            <option value="">(project browser)</option>
            {BROWSERS.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <label>
          Headless{' '}
          <select
            aria-label="Headless"
            value={plan.headless === undefined ? '' : String(plan.headless)}
            onChange={(e) =>
              edit((p) => ({
                ...p,
                headless: e.target.value === '' ? undefined : e.target.value === 'true',
              }))
            }
          >
            <option value="">(project setting)</option>
            <option value="true">yes</option>
            <option value="false">no</option>
          </select>
        </label>
        <NumberField
          label="Workers"
          min={1}
          value={plan.workers}
          onChange={(v) => edit((p) => ({ ...p, workers: v ?? 1 }))}
        />
        <NumberField
          label="Retries"
          min={0}
          value={plan.retries}
          onChange={(v) => edit((p) => ({ ...p, retries: v }))}
        />
        <NumberField
          label="Watchdog idle ms"
          min={10000}
          value={plan.watchdog?.idleMs}
          onChange={(v) =>
            edit((p) => ({ ...p, watchdog: v === undefined ? undefined : { idleMs: v } }))
          }
        />
        <label>
          Include tags{' '}
          <input
            aria-label="Include tags"
            placeholder="smoke, lead"
            defaultValue={plan.tags.include.join(', ')}
            onBlur={(e) =>
              edit((p) => ({ ...p, tags: { ...p.tags, include: csv(e.target.value) } }))
            }
          />
        </label>
        <label>
          Exclude tags{' '}
          <input
            aria-label="Exclude tags"
            defaultValue={plan.tags.exclude.join(', ')}
            onBlur={(e) =>
              edit((p) => ({ ...p, tags: { ...p.tags, exclude: csv(e.target.value) } }))
            }
          />
        </label>
        <SlaFields label="SLA" sla={plan.sla} onChange={(sla) => edit((p) => ({ ...p, sla }))} />
      </fieldset>

      <fieldset aria-label="Evidence">
        <legend>Evidence</legend>
        <p className="muted small">
          Screenshots, video and trace of the plan&apos;s tests. A test&apos;s own Evidence wins.
        </p>
        <EvidenceFields
          idPrefix="plan-evidence"
          value={plan.evidence}
          below={{ project: projectEvidence }}
          onChange={(evidence) => edit((p) => ({ ...p, evidence }))}
        />
      </fieldset>

      <fieldset aria-label="Test Cycles">
        <legend>Test Cycles</legend>
        <NumberField
          label="Cycles"
          min={0}
          value={plan.cycles.count}
          onChange={(v) => edit((p) => ({ ...p, cycles: { ...p.cycles, count: v ?? 0 } }))}
        />
        <label>
          Rerun{' '}
          <select
            aria-label="Rerun"
            value={plan.cycles.rerun}
            onChange={(e) =>
              edit((p) => ({
                ...p,
                cycles: { ...p.cycles, rerun: e.target.value as 'failed' | 'failedAndSkipped' },
              }))
            }
          >
            <option value="failed">failed tests</option>
            <option value="failedAndSkipped">failed and not run tests</option>
          </select>
        </label>
      </fieldset>

      <fieldset aria-label="Plan tests">
        <legend>Tests</legend>
        <PathList
          label="Include"
          paths={plan.include}
          tests={tests}
          onChange={(include) => edit((p) => ({ ...p, include }))}
        />
        <PathList
          label="Setup"
          paths={plan.setup}
          tests={tests}
          onChange={(setup) => edit((p) => ({ ...p, setup }))}
        />
        <PathList
          label="Teardown"
          paths={plan.teardown}
          tests={tests}
          onChange={(teardown) => edit((p) => ({ ...p, teardown }))}
        />
        <strong>Plan Folders</strong>
        <ul role="tree" aria-label="Plan Folders" className="tree">
          {plan.folders.map((f, i) => (
            <FolderNode
              key={i}
              folder={f}
              path={[i]}
              tests={tests}
              environments={environments}
              onChange={onFolder}
            />
          ))}
        </ul>
        <button
          onClick={() =>
            edit((p) => ({
              ...p,
              folders: [...p.folders, newFolder(`Folder${p.folders.length + 1}`)],
            }))
          }
        >
          Add Plan Folder
        </button>
      </fieldset>

      <fieldset aria-label="Tag definitions">
        <legend>Tag definitions</legend>
        <table>
          <thead>
            <tr>
              <th>Tag</th>
              <th>Owner</th>
              <th>Area</th>
              <th>SLA</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {Object.entries(plan.tagDefinitions).map(([tag, d]) => {
              const setDef = (next: typeof d) =>
                edit((p) => ({ ...p, tagDefinitions: { ...p.tagDefinitions, [tag]: next } }));
              return (
                <tr key={tag} aria-label={`Tag definition ${tag}`}>
                  <td>
                    <code>{tag}</code>
                  </td>
                  <td>
                    <input
                      aria-label={`Owner of ${tag}`}
                      value={d.owner ?? ''}
                      onChange={(e) => setDef({ ...d, owner: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Area of ${tag}`}
                      value={d.area ?? ''}
                      onChange={(e) => setDef({ ...d, area: e.target.value })}
                    />
                  </td>
                  <td>
                    <SlaFields
                      label={`SLA of ${tag}`}
                      sla={d.sla}
                      onChange={(sla) => setDef({ ...d, sla })}
                    />
                  </td>
                  <td>
                    <button
                      aria-label={`Remove tag definition ${tag}`}
                      onClick={() =>
                        edit((p) => {
                          const rest = Object.fromEntries(
                            Object.entries(p.tagDefinitions).filter(([k]) => k !== tag),
                          );
                          return { ...p, tagDefinitions: rest };
                        })
                      }
                    >
                      ×
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <input
          aria-label="New tag"
          placeholder="tag"
          value={newTag}
          onChange={(e) => setNewTag(e.target.value)}
        />
        <button
          disabled={!newTag.trim() || newTag.trim() in plan.tagDefinitions}
          onClick={() => {
            edit((p) => ({ ...p, tagDefinitions: { ...p.tagDefinitions, [newTag.trim()]: {} } }));
            setNewTag('');
          }}
        >
          Add tag definition
        </button>
      </fieldset>
    </section>
  );
}
