import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { LocatorCandidate } from '@saral/locators';
import type { AssertOp, FieldMeta, Interaction, PageContext, TestCase } from '@saral/model';
import type { DraftStep, ValueType } from '@saral/recorder';
import {
  VALUE_INTERACTIONS,
  editsFromDraft,
  interactionsFor,
  isEditable,
  stepFromEdits,
  type BuilderEdits,
} from '@saral/steps/builder';
import type { BuilderStateDto } from '../../../shared/ipc';
import { describePage } from './TestViewer';

interface Props {
  builder: BuilderStateDto;
  draft: DraftStep | null;
  selectedStepId: string | null;
  onAdded: (test: TestCase, stepId: string) => void;
  onClose: () => void;
  /** Recording controls (Record clicks, proposals, save offers) kept across draft remounts. */
  recording?: ReactNode;
}

const INTERACTION_LABEL: Record<Interaction, string> = {
  set: 'Set',
  setByIndex: 'Set by index',
  clear: 'Clear',
  read: 'Read',
  assert: 'Assert',
  click: 'Click',
  clickAndConfirm: 'Click and confirm',
  clickAndCancel: 'Click and cancel',
  doubleClick: 'Double click',
  rightClick: 'Right click / context menu',
  hover: 'Hover',
  select: 'Select',
  deselect: 'Deselect',
  upload: 'Upload file',
  dragTo: 'Drag to',
  readAttribute: 'Read attribute',
  assertState: 'Assert state',
};
const VALUE_TYPES: ValueType[] = [
  'text',
  'picklist',
  'number',
  'boolean',
  'date',
  'lookup',
  'list',
  'file',
];
const ASSERT_OPS: AssertOp[] = [
  'equals',
  'contains',
  'matches',
  'notEquals',
  'notContains',
  'empty',
  'notEmpty',
];
const FUNCTIONS = ['{UniqueId()}', '{TODAY}', '{DateAdd(TODAY, 3)}', '{TestCaseName()}'];
const MODES = ['new', 'edit', 'view', 'clone'] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="builder-section">
      <summary>{title}</summary>
      <div className="builder-section-body">{children}</div>
    </details>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{' '}
      {label}
    </label>
  );
}

/**
 * Builder side panel (spec §6.3): five sections and Add / Add & Do.
 * Remount it (React `key`) for each new draft: the form state starts from the draft.
 */
export function BuilderPanel({
  builder,
  draft,
  selectedStepId,
  onAdded,
  onClose,
  recording,
}: Props) {
  const [edits, setEdits] = useState<BuilderEdits | null>(() =>
    draft ? editsFromDraft(draft) : null,
  );
  const [fields, setFields] = useState<FieldMeta[]>([]);
  const [fieldQuery, setFieldQuery] = useState('');
  const [candidates, setCandidates] = useState<LocatorCandidate[]>(
    () => draft?.locatorCandidates ?? [],
  );
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(() =>
    draft && draft.target.kind === 'unknown'
      ? {
          text: `No Salesforce metadata match for ${draft.target.description}. Page object fields arrive in M10.`,
          error: true,
        }
      : null,
  );
  const [busy, setBusy] = useState(false);

  const object = edits?.target.kind === 'sfField' ? edits.target.object : null;
  useEffect(() => {
    if (!object) return;
    let live = true;
    window.saral
      .metadataObject(builder.root, builder.connection, object)
      .then((o) => live && setFields(o.fields))
      .catch(() => live && setFields([]));
    return () => {
      live = false;
    };
  }, [builder.root, builder.connection, object]);

  const fieldMeta = useMemo(
    () =>
      edits?.target.kind === 'sfField'
        ? (fields.find((f) => f.apiName === (edits.target as { field: string }).field) ??
          draft?.field ??
          null)
        : null,
    [edits, fields, draft],
  );

  if (!draft)
    return (
      <aside className="builder-panel" aria-label="Builder">
        <header>
          <strong>Builder</strong>
          <span className="spacer" />
          <button onClick={onClose}>Close Builder</button>
        </header>
        {recording}
        <p className="muted">
          Builder is running on <code>{builder.connection}</code>, recording into{' '}
          <code>{builder.relPath}</code>. Right-click an element in the browser and choose{' '}
          <em>Add to test</em>. Page changes show up above as proposals; turn on{' '}
          <em>Record clicks</em> to record button clicks.
        </p>
      </aside>
    );

  const set = <K extends keyof BuilderEdits>(k: K, v: BuilderEdits[K]) =>
    setEdits((e) => (e ? { ...e, [k]: v } : e));
  const editable = isEditable({
    field: fieldMeta,
    pageContext: edits?.pageContext ?? draft.pageContext,
  });
  const interactions = edits ? interactionsFor(edits.target, edits.valueType, editable) : [];
  const picklistValues =
    fieldMeta && draft.field?.apiName !== fieldMeta.apiName ? [] : draft.picklistValues;

  const submit = async (run: boolean) => {
    if (!edits || busy) return;
    setBusy(true);
    setStatus({ text: run ? 'Adding and running…' : 'Adding…' });
    try {
      const r = await window.saral.builderAdd({
        step: stepFromEdits(edits),
        pageContext: edits.pageContext,
        wrap: edits.wrap,
        selectedId: selectedStepId,
        run,
      });
      setStatus({ text: r.status, error: r.passed === false });
      onAdded(r.test, r.stepId);
    } catch (e) {
      setStatus({ text: String((e as Error).message ?? e), error: true });
    } finally {
      setBusy(false);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(true); // Enter = Add & Do
  };
  const target = edits?.target;
  const locatorTarget = target && (target.kind === 'sfField' || target.kind === 'sfButton');

  return (
    <aside className="builder-panel" aria-label="Builder">
      <header>
        <strong>Builder</strong>
        <span className="muted">{builder.relPath}</span>
        <span className="spacer" />
        <button onClick={onClose}>Close Builder</button>
      </header>
      {recording}
      <form onSubmit={onSubmit}>
        <Section title="Page Structure">
          <PageStructure
            page={edits?.pageContext ?? draft.pageContext}
            sub={draft.subContext}
            wrap={edits?.wrap ?? false}
            onPage={(p) => set('pageContext', p)}
            onWrap={(w) => set('wrap', w)}
          />
        </Section>

        <Section title="Field Details">
          {target?.kind === 'sfField' ? (
            <>
              <label>
                Find field
                <input
                  value={fieldQuery}
                  placeholder="Search label or API name"
                  onChange={(e) => setFieldQuery(e.target.value)}
                />
              </label>
              <label>
                Field name
                <select
                  aria-label="Field name"
                  value={target.field}
                  onChange={(e) => {
                    const f = fields.find((x) => x.apiName === e.target.value);
                    setEdits((x) =>
                      x && x.target.kind === 'sfField'
                        ? {
                            ...x,
                            target: { ...x.target, field: e.target.value },
                            valueType: f ? valueTypeOf(f) : x.valueType,
                          }
                        : x,
                    );
                  }}
                >
                  {!fields.some((f) => f.apiName === target.field) && (
                    <option value={target.field}>{target.field}</option>
                  )}
                  {fields
                    .filter((f) =>
                      `${f.label} ${f.apiName}`.toLowerCase().includes(fieldQuery.toLowerCase()),
                    )
                    .map((f) => (
                      <option key={f.apiName} value={f.apiName}>
                        {f.label} ({f.apiName})
                      </option>
                    ))}
                </select>
              </label>
              {fieldMeta && (
                <p className="chips" aria-label="Field metadata">
                  <span className="chip">{fieldMeta.dataType}</span>
                  {fieldMeta.required && <span className="chip">required</span>}
                  <span className="chip">{fieldMeta.updateable ? 'updateable' : 'read-only'}</span>
                  {fieldMeta.length ? (
                    <span className="chip">length {fieldMeta.length}</span>
                  ) : null}
                  {picklistValues.length > 0 && (
                    <span className="chip">{picklistValues.length} picklist values</span>
                  )}
                </p>
              )}
            </>
          ) : target?.kind === 'sfButton' ? (
            <label>
              Button name
              <input
                value={target.name}
                onChange={(e) => set('target', { ...target, name: e.target.value })}
              />
            </label>
          ) : (
            <p className="muted">{target ? `${target.kind}` : 'Unknown element'}</p>
          )}
          <label>
            Value type
            <select
              aria-label="Value type"
              value={edits?.valueType ?? draft.valueType}
              onChange={(e) => set('valueType', e.target.value as ValueType)}
            >
              {VALUE_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          {locatorTarget && edits && (
            <details className="locator">
              <summary>Locator</summary>
              <table aria-label="Locator candidates">
                <tbody>
                  {candidates.map((c, i) => (
                    <tr key={i} className={c.count === 1 ? 'hit' : undefined}>
                      <td>{c.strategy}</td>
                      <td>
                        <code>{c.query}</code>
                      </td>
                      <td>{c.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button
                type="button"
                onClick={() =>
                  void window.saral
                    .builderRefreshLocators(edits.target, edits.pageContext)
                    .then(setCandidates)
                    .catch((e: unknown) => setStatus({ text: String(e), error: true }))
                }
              >
                Refresh locators
              </button>{' '}
              <button
                type="button"
                onClick={() =>
                  void window.saral
                    .builderTestLocator(edits.target, edits.pageContext)
                    .then((r) => setStatus({ text: r.message, error: r.count !== 1 }))
                    .catch((e: unknown) => setStatus({ text: String(e), error: true }))
                }
              >
                Test locator
              </button>
            </details>
          )}
        </Section>

        {edits && (
          <Section title="Interaction Type">
            <label>
              Interaction
              <select
                aria-label="Interaction"
                value={edits.interaction}
                onChange={(e) => set('interaction', e.target.value as Interaction)}
              >
                {interactions.map((i) => (
                  <option key={i} value={i}>
                    {INTERACTION_LABEL[i]}
                  </option>
                ))}
              </select>
            </label>
            {VALUE_INTERACTIONS.includes(edits.interaction) && (
              <ValueEditor
                label={edits.interaction === 'setByIndex' ? 'Index' : 'Value'}
                value={edits.value}
                options={picklistValues}
                onChange={(v) => set('value', v)}
              />
            )}
            {edits.interaction === 'assert' && (
              <>
                <label>
                  Check
                  <select
                    aria-label="Assertion"
                    value={edits.assertOp}
                    onChange={(e) => set('assertOp', e.target.value as AssertOp)}
                  >
                    {ASSERT_OPS.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </label>
                {edits.assertOp !== 'empty' && edits.assertOp !== 'notEmpty' && (
                  <ValueEditor
                    label="Expected"
                    value={edits.expected}
                    options={picklistValues}
                    onChange={(v) => set('expected', v)}
                  />
                )}
              </>
            )}
            {(edits.interaction === 'readAttribute' || edits.interaction === 'assertState') && (
              <label>
                Attribute / state
                <input value={edits.attribute} onChange={(e) => set('attribute', e.target.value)} />
              </label>
            )}
            {edits.interaction === 'rightClick' && (
              <label>
                Menu item
                <input value={edits.menuItem} onChange={(e) => set('menuItem', e.target.value)} />
              </label>
            )}
            <div className="checks">
              <Check
                label="Tab off field"
                checked={edits.flags.tabOff}
                onChange={(v) => set('flags', { ...edits.flags, tabOff: v })}
              />
              <Check
                label="Press Enter after"
                checked={edits.flags.pressEnter}
                onChange={(v) => set('flags', { ...edits.flags, pressEnter: v })}
              />
              <Check
                label="Type slowly"
                checked={edits.flags.typeSlowly}
                onChange={(v) => set('flags', { ...edits.flags, typeSlowly: v })}
              />
              <Check
                label="Clear before set"
                checked={edits.flags.clearBeforeSet}
                onChange={(v) => set('flags', { ...edits.flags, clearBeforeSet: v })}
              />
            </div>
          </Section>
        )}

        {edits && (
          <Section title="Waits">
            <label>
              Before
              <select
                aria-label="Wait before"
                value={edits.waits.before}
                onChange={(e) =>
                  set('waits', { ...edits.waits, before: e.target.value as 'auto' | 'none' })
                }
              >
                <option value="auto">Auto (recommended)</option>
                <option value="none">None</option>
              </select>
            </label>
            <label>
              After
              <select
                aria-label="Wait after"
                value={edits.waits.after}
                onChange={(e) =>
                  set('waits', {
                    ...edits.waits,
                    after: e.target.value as BuilderEdits['waits']['after'],
                  })
                }
              >
                <option value="auto">Auto (recommended)</option>
                <option value="none">None</option>
                <option value="pageLoad">Wait for page load</option>
                <option value="sleep">Fixed sleep</option>
              </select>
            </label>
            {edits.waits.after === 'sleep' && (
              <label>
                Sleep (ms)
                <input
                  type="number"
                  min={0}
                  value={edits.waits.sleepMs}
                  onChange={(e) =>
                    set('waits', { ...edits.waits, sleepMs: Number(e.target.value) || 0 })
                  }
                />
              </label>
            )}
            <label>
              Timeout (ms)
              <input
                type="number"
                min={1}
                value={edits.waits.timeoutMs}
                onChange={(e) =>
                  set('waits', { ...edits.waits, timeoutMs: Number(e.target.value) || 30000 })
                }
              />
            </label>
            <Check
              label="Wait for field to refresh after set"
              checked={edits.waits.waitForRefresh}
              onChange={(v) => set('waits', { ...edits.waits, waitForRefresh: v })}
            />
          </Section>
        )}

        {edits && (
          <Section title="Options">
            <label>
              Screenshot
              <select
                aria-label="Screenshot"
                value={edits.options.screenshot}
                onChange={(e) =>
                  set('options', {
                    ...edits.options,
                    screenshot: e.target.value as BuilderEdits['options']['screenshot'],
                  })
                }
              >
                <option value="never">Never</option>
                <option value="onFailure">On failure</option>
                <option value="always">Always</option>
                <option value="beforeAfter">Before &amp; after</option>
              </select>
            </label>
            <label>
              On failure
              <select
                aria-label="On failure"
                value={
                  edits.options.continueOnFail
                    ? 'continue'
                    : edits.options.retries === 'inherit'
                      ? 'fail'
                      : 'retry'
                }
                onChange={(e) =>
                  set('options', {
                    ...edits.options,
                    continueOnFail: e.target.value === 'continue',
                    retries: e.target.value === 'retry' ? 2 : 'inherit',
                  })
                }
              >
                <option value="fail">Fail test</option>
                <option value="continue">Continue</option>
                <option value="retry">Retry 2 times</option>
              </select>
            </label>
            <label>
              Store result in variable
              <input
                value={edits.options.saveTo}
                onChange={(e) => set('options', { ...edits.options, saveTo: e.target.value })}
              />
            </label>
            <label>
              Description
              <input
                value={edits.options.description}
                onChange={(e) => set('options', { ...edits.options, description: e.target.value })}
              />
            </label>
            <label>
              Tags
              <input
                value={edits.options.tags}
                placeholder="comma separated"
                onChange={(e) => set('options', { ...edits.options, tags: e.target.value })}
              />
            </label>
            <div className="checks">
              <Check
                label="Disabled"
                checked={edits.options.disabled}
                onChange={(v) => set('options', { ...edits.options, disabled: v })}
              />
              <Check
                label="Scroll into view"
                checked={edits.options.scrollIntoView}
                onChange={(v) => set('options', { ...edits.options, scrollIntoView: v })}
              />
              <Check
                label="Highlight during run"
                checked={edits.options.highlight}
                onChange={(v) => set('options', { ...edits.options, highlight: v })}
              />
            </div>
          </Section>
        )}

        <footer className="builder-footer">
          <button type="button" disabled={!edits || busy} onClick={() => void submit(false)}>
            Add
          </button>
          <button type="submit" disabled={!edits || busy}>
            Add &amp; Do
          </button>
          <button type="button" onClick={() => setEdits(null)} disabled={busy}>
            Cancel
          </button>
        </footer>
        {status && (
          <p role="status" className={status.error ? 'error' : 'muted'}>
            {status.text}
          </p>
        )}
      </form>
    </aside>
  );
}

function valueTypeOf(f: FieldMeta): ValueType {
  const t = f.dataType.toLowerCase();
  if (t === 'picklist') return 'picklist';
  if (t === 'multipicklist') return 'list';
  if (t === 'boolean') return 'boolean';
  if (t === 'date' || t === 'datetime') return 'date';
  if (t === 'reference') return 'lookup';
  if (['currency', 'double', 'int', 'percent', 'long'].includes(t)) return 'number';
  return 'text';
}

function ValueEditor({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  const listId = `values-${label}`;
  return (
    <div className="value-editor">
      <label>
        {label}
        <input
          value={value}
          list={options.length ? listId : undefined}
          placeholder="Literal, {Variable} or {Function()}"
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      {options.length > 0 && (
        <datalist id={listId}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
      <select
        aria-label={`Insert into ${label}`}
        value=""
        onChange={(e) => e.target.value && onChange(value + e.target.value)}
      >
        <option value="">Insert function…</option>
        {FUNCTIONS.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
    </div>
  );
}

function PageStructure({
  page,
  sub,
  wrap,
  onPage,
  onWrap,
}: {
  page: PageContext;
  sub: string[];
  wrap: boolean;
  onPage: (p: PageContext) => void;
  onWrap: (w: boolean) => void;
}) {
  return (
    <>
      <p>
        <strong>Main page:</strong> {describePage(page)}{' '}
        <span className="muted">
          ({page.kind === 'pageObject' ? 'Page object' : 'Salesforce layout'})
        </span>
      </p>
      {sub.length > 0 && (
        <nav aria-label="Sub-context" className="breadcrumbs">
          {sub.join(' › ')}
        </nav>
      )}
      {page.kind === 'sfRecord' && (
        <label>
          Page mode
          <select
            aria-label="Page mode"
            value={page.mode ?? 'view'}
            onChange={(e) =>
              onPage({ ...page, mode: e.target.value as PageContext['mode'] & string })
            }
          >
            {MODES.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        Record type
        <input
          value={page.recordType ?? ''}
          placeholder="default"
          onChange={(e) => onPage({ ...page, recordType: e.target.value || null })}
        />
      </label>
      <Check label="Wrap in new On-Screen step" checked={wrap} onChange={onWrap} />
    </>
  );
}
