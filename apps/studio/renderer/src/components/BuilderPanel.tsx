import { Icon, FIELD_TYPE_ICONS, type IconName } from './ui/Icon';
import { plainMessage } from '../plainMessage';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { LocatorCandidate } from '@saral/locators';
import {
  UiActionStepSchema,
  type FieldMeta,
  type PageContext,
  type TestCase,
  type UiActionStep,
} from '@saral/model';
import type { DraftStep, ValueType } from '@saral/recorder';
import { targetTitle } from '@saral/recorder/quick';
import {
  VALUE_INTERACTIONS,
  actionValueType,
  editsFromDraft,
  interactionsFor,
  isEditable,
  stepFromEdits,
  withInteraction,
} from '@saral/steps/builder';
import type { BuilderStateDto } from '../../../shared/ipc';
import { ExpressionContext } from './sections/expressions';
import {
  DETAIL_INTERACTIONS,
  ElementInfoSection,
  InteractionSection,
  OptionsSection,
  ElementTreeSection,
  WaitsSection,
} from './sections/ActionSections';
import { EffectiveEvidenceContext, useTestEvidence } from './EvidenceFields';
import { RowScopeSection, isTableStep } from './sections/RowScope';
import { PoElementForm, isInput } from './PoElementForm';
import { ActionPicker } from './recorder/ActionPicker';
import { ValueInput } from './recorder/ValueInput';
import { AssertEditor } from './recorder/AssertEditor';
import { advancedSummary } from './recorder/summary';

/** Re-run Step: an existing `ui.action` step loaded into the side panel. */
export interface ExistingStep {
  stepId: string;
  step: UiActionStep;
  /** Page of the UI Page Context that holds the step (read-only here). */
  pageContext: PageContext;
}

interface Props {
  builder: BuilderStateDto;
  draft: DraftStep | null;
  /** Edit an existing step instead of a draft (Re-run Step). */
  existing?: ExistingStep | null;
  /** Cancel in Re-run Step: leave the step as it is and close the editor. */
  onCancelExisting?: () => void;
  selectedStepId: string | null;
  onAdded: (test: TestCase, stepId: string) => void;
  onClose: () => void;
  /** Recording controls (proposals, save offers) kept across draft remounts. */
  recording?: ReactNode;
  /** The panel's own title bar with *Close Saral Recorder* (Studio); the Docked Recorder has its own. */
  header?: boolean;
}

/** The draft as a full `ui.action` step (schema defaults applied); null for unknown targets. */
function stepFromDraft(draft: DraftStep | null): UiActionStep | null {
  const edits = draft ? editsFromDraft(draft) : null;
  return edits ? UiActionStepSchema.parse(stepFromEdits(edits)) : null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Step card title: `Lead · Last Name` with an icon by field type, and a subtitle. */
function StepTitle({
  step,
  fieldMeta,
  valueType,
}: {
  step: UiActionStep;
  fieldMeta: FieldMeta | null;
  valueType: ValueType;
}) {
  const t = step.target;
  const object = 'object' in t && t.object ? t.object : null;
  const name = targetTitle(t, fieldMeta?.label ?? null);
  const icon: IconName =
    t.kind === 'sfField' || t.kind === 'poField'
      ? FIELD_TYPE_ICONS[valueType]
      : t.kind === 'sfButton' || t.kind === 'sfAction' || t.kind === 'sfTab'
        ? 'action'
        : 'element';
  const sub =
    t.kind === 'sfField'
      ? [
          fieldMeta ? cap(fieldMeta.dataType) : cap(valueType),
          fieldMeta?.required ? 'required' : null,
          fieldMeta && !fieldMeta.updateable && !fieldMeta.createable ? 'read-only' : null,
        ]
      : [
          t.kind === 'sfButton' || t.kind === 'sfAction'
            ? 'Button'
            : t.kind === 'sfTab'
              ? 'Tab'
              : t.kind === 'poField'
                ? `Page object element · ${t.pageObject.path}`
                : 'Table',
        ];
  return (
    <div className="step-title">
      <Icon name={icon} size={18} />
      <div>
        <h3 title={t.kind === 'sfField' ? `${t.object}.${t.field}` : undefined}>
          {object && object !== name ? `${object} · ${name}` : name}
        </h3>
        <p className="muted small">{sub.filter(Boolean).join(' · ')}</p>
      </div>
    </div>
  );
}

/**
 * Saral Recorder step card (spec §6.3, layout M12a-2): the element, the action as segmented
 * buttons, the value (or the assert) up front; Location, Element, Action options, Timing and
 * Behaviour under *Advanced*; footer *Save & Run* (Enter) / *Save step* / *Cancel*. After saving
 * the card closes. Remount it (React `key`) for each new draft: the form starts from the draft.
 */
export function BuilderPanel({
  builder,
  draft,
  existing = null,
  onCancelExisting,
  selectedStepId,
  onAdded,
  onClose,
  recording,
  header = true,
}: Props) {
  const evidence = useTestEvidence(builder.root, builder.relPath);
  const [step, setStep] = useState<UiActionStep | null>(() =>
    existing ? existing.step : stepFromDraft(draft),
  );
  const [page, setPage] = useState<PageContext | null>(
    () => existing?.pageContext ?? draft?.pageContext ?? null,
  );
  const [wrap, setWrap] = useState(false);
  const [fields, setFields] = useState<FieldMeta[]>([]);
  const [candidates, setCandidates] = useState<LocatorCandidate[]>(
    () => draft?.locatorCandidates ?? [],
  );
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(() =>
    draft && draft.target.kind === 'unknown'
      ? {
          text: `No Salesforce metadata match for ${draft.target.description}: save it as a page-object element.`,
        }
      : null,
  );
  const [busy, setBusy] = useState(false);
  /** Save to page object is open for a Smart locator step (M12a-5). */
  const [savingPo, setSavingPo] = useState(false);
  /** Running indicator (M12a-5): when Save & Run started, and the time shown. */
  const [runStart, setRunStart] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (runStart === null) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [runStart]);
  /** The step was saved or the card cancelled: the card closes until the next draft. */
  const [closed, setClosed] = useState(false);
  /** Re-run Step: picklist labels from the Metadata Cache (a draft brings its own). */
  const [existingPicklist, setExistingPicklist] = useState<string[]>([]);
  const plField = existing && step?.target.kind === 'sfField' ? step.target.field : null;
  const plObject = existing && step?.target.kind === 'sfField' ? step.target.object : null;
  const plRecordType = existing?.pageContext.recordType ?? null;
  useEffect(() => {
    if (!plField || !plObject) return;
    let live = true;
    window.saral
      .metadataPicklists(builder.root, builder.connection, plObject, plRecordType)
      .then(
        (ps) =>
          live &&
          setExistingPicklist(
            ps.find((p) => p.field === plField)?.values.map((v) => v.label) ?? [],
          ),
      )
      .catch(() => live && setExistingPicklist([]));
    return () => {
      live = false;
    };
  }, [builder.root, builder.connection, plObject, plField, plRecordType]);

  const object = step?.target.kind === 'sfField' ? step.target.object : null;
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
      step?.target.kind === 'sfField'
        ? (fields.find((f) => f.apiName === (step.target as { field: string }).field) ??
          (draft?.field?.apiName === step.target.field ? draft.field : null) ??
          null)
        : null,
    [step, fields, draft],
  );

  const titleBar = header ? (
    <header>
      <Icon name="record" />
      <strong>Saral Recorder</strong>
      <span className="muted ellipsis" title={builder.relPath}>
        {builder.relPath.split('/').pop()}
      </span>
      <span className="spacer" />
      <button onClick={onClose} title="Stop recording and close the Saral Recorder's browser">
        Close Saral Recorder
      </button>
    </header>
  ) : null;
  const statusLine = status && (
    <p
      role="status"
      title={status.text}
      className={`recorder-status ${status.error ? 'error' : 'muted'}`}
    >
      {plainMessage(status.text)}
    </p>
  );

  if ((!draft && !existing) || closed)
    return (
      <aside className="builder-panel" aria-label="Saral Recorder">
        {titleBar}
        {recording}
        <div className="recorder-empty">
          <Icon name="action" size={24} />
          <strong>Record a step</strong>
          <p>
            Right-click a field in the browser and choose <em>Set value…</em>,{' '}
            <em>Assert value…</em> or <em>Click</em>. <em>Open in Recorder</em> shows every option
            here.
          </p>
          <p className="muted small">
            Saral Recorder is running on <code>{builder.connection}</code>, recording into{' '}
            <code title={builder.relPath}>{builder.relPath.split('/').pop()}</code>.
          </p>
        </div>
        {statusLine}
      </aside>
    );

  const pageContext = page ?? existing?.pageContext ?? (draft as DraftStep).pageContext;
  const editable = isEditable({ field: fieldMeta ?? draft?.field ?? null, pageContext });
  const valueType = step ? actionValueType(step, fieldMeta) : (draft?.valueType ?? 'text');
  const interactions = step ? interactionsFor(step.target, valueType, editable) : [];
  const picklistValues = !draft
    ? existingPicklist
    : fieldMeta && draft.field?.apiName !== fieldMeta.apiName
      ? []
      : draft.picklistValues;

  const submit = async (run: boolean) => {
    if (!step || busy) return;
    setBusy(true);
    setRunStart(run ? Date.now() : null);
    setStatus({ text: run ? 'Running…' : 'Saving…' });
    try {
      const r = existing
        ? await window.saral.builderRerun({ stepId: existing.stepId, step, run })
        : await window.saral.builderAdd({
            step,
            pageContext,
            wrap,
            selectedId: selectedStepId,
            run,
          });
      setStatus({ text: r.status, error: r.passed === false });
      setClosed(true);
      onAdded(r.test, r.stepId);
    } catch (e) {
      setStatus({ text: String((e as Error).message ?? e), error: true });
    } finally {
      setBusy(false);
      setRunStart(null);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(true); // Enter = Save & Run
  };
  const cancel = () => {
    if (existing && onCancelExisting) onCancelExisting();
    else {
      setStatus(null);
      setClosed(true);
    }
  };
  const target = step?.target;
  const locator =
    step && target && (target.kind === 'sfField' || target.kind === 'sfButton') ? (
      <details className="locator">
        <summary title="How the element is found on the page when the step runs">Locator</summary>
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
          title="Find the element again on the page as it is now"
          onClick={() =>
            void window.saral
              .builderRefreshLocators(step.target, pageContext, step.frame ?? null)
              .then(setCandidates)
              .catch((e: unknown) => setStatus({ text: String(e), error: true }))
          }
        >
          Refresh locators
        </button>{' '}
        <button
          type="button"
          title="Highlight the element the step will use"
          onClick={() =>
            void window.saral
              .builderTestLocator(step.target, pageContext, step.frame ?? null)
              .then((r) => setStatus({ text: r.message, error: r.count !== 1 }))
              .catch((e: unknown) => setStatus({ text: String(e), error: true }))
          }
        >
          Test locator
        </button>
      </details>
    ) : null;
  const readCurrent =
    step && window.saral.builderReadValue
      ? () => window.saral.builderReadValue(step.target, pageContext, step.frame ?? null)
      : undefined;
  const valueLabel = step?.interaction === 'selectByPosition' ? 'Index' : 'Value';

  return (
    <aside className="builder-panel" aria-label="Saral Recorder">
      {titleBar}
      {recording}
      <ExpressionContext.Provider value={{ variables: [], fields: fields.map((f) => f.apiName) }}>
        <form
          onSubmit={onSubmit}
          aria-label={existing ? 'Re-run Step' : 'New step'}
          className="step-card"
        >
          <div className="step-card-body">
            {existing ? (
              <p className="muted small" role="note">
                Editing step <code>{existing.stepId}</code>: Save &amp; Run replaces it and runs it
                in this browser.
              </p>
            ) : null}
            {step ? (
              <>
                <StepTitle step={step} fieldMeta={fieldMeta} valueType={valueType} />
                {draft && step.target.kind === 'smart' && (
                  <details
                    className="save-po"
                    open={savingPo}
                    onToggle={(e) => setSavingPo(e.currentTarget.open)}
                  >
                    <summary title="Keep this element in a page object file to use it in other tests">
                      Save to page object
                    </summary>
                    {savingPo && (
                      <PoElementForm
                        root={builder.root}
                        draft={draft}
                        onSaved={(path, element) => {
                          setStep({
                            ...step,
                            target: {
                              kind: 'poField',
                              pageObject: { path, element: element.name },
                            },
                          });
                          setSavingPo(false);
                          setStatus({ text: `Saved ${element.name} to ${path}` });
                        }}
                      />
                    )}
                  </details>
                )}
                <ActionPicker
                  offered={interactions}
                  value={step.interaction}
                  onChange={(i) => setStep(withInteraction(step, i, valueType))}
                />
                {VALUE_INTERACTIONS.includes(step.interaction) && step.value && (
                  <ValueInput
                    key={`${step.interaction}:${valueType}`}
                    label={valueLabel}
                    type={step.interaction === 'selectByPosition' ? 'number' : valueType}
                    value={step.value.expr}
                    options={step.interaction === 'selectByPosition' ? [] : picklistValues}
                    onChange={(expr) =>
                      step.value && setStep({ ...step, value: { ...step.value, expr } })
                    }
                  />
                )}
                {step.interaction === 'assert' && (
                  <AssertEditor
                    step={step}
                    options={picklistValues}
                    current={draft?.value ?? null}
                    readCurrent={readCurrent}
                    onChange={setStep}
                  />
                )}
                {DETAIL_INTERACTIONS.includes(step.interaction) && (
                  <InteractionSection
                    step={step}
                    onChange={setStep}
                    interactions={interactions}
                    valueType={valueType}
                    picklistValues={picklistValues}
                    part="details"
                    bare
                  />
                )}
                {isTableStep(step) && <RowScopeSection step={step} onChange={setStep} />}
                <details className="advanced">
                  <summary title="Location, element, timing and behaviour of the step">
                    Advanced{' '}
                    <span className="muted small" aria-label="Advanced summary">
                      {advancedSummary(step, pageContext)}
                    </span>
                  </summary>
                  {!existing && draft ? (
                    <ElementTreeSection
                      page={pageContext}
                      sub={draft.subContext}
                      wrap={wrap}
                      onPage={setPage}
                      onWrap={setWrap}
                    />
                  ) : null}
                  <ElementInfoSection
                    step={step}
                    onChange={setStep}
                    fields={fields}
                    fieldMeta={fieldMeta}
                    valueType={valueType}
                    picklistValues={picklistValues}
                    locator={locator}
                  />
                  <InteractionSection
                    step={step}
                    onChange={setStep}
                    interactions={interactions}
                    valueType={valueType}
                    picklistValues={picklistValues}
                    part="extras"
                  />
                  <WaitsSection
                    waits={step.waits}
                    onChange={(waits) => setStep({ ...step, waits })}
                  />
                  <EffectiveEvidenceContext.Provider value={evidence}>
                    <OptionsSection
                      options={step.options}
                      onChange={(options) => setStep({ ...step, options })}
                    />
                  </EffectiveEvidenceContext.Provider>
                  {pageContext.kind === 'sfRecord' &&
                    (pageContext.mode === 'new' || pageContext.mode === 'edit') &&
                    !existing && (
                      <button
                        type="button"
                        disabled={busy}
                        title="Add a step for every required field of this page that has none yet"
                        onClick={() =>
                          void window.saral
                            .builderAddRequired(pageContext, selectedStepId)
                            .then((r) => {
                              setStatus({
                                text: r.added.length
                                  ? `Added required fields: ${r.added.join(', ')}`
                                  : 'Every required field already has a step',
                              });
                              if (r.stepId) onAdded(r.test, r.stepId);
                            })
                            .catch((e: unknown) => setStatus({ text: String(e), error: true }))
                        }
                      >
                        Add required fields
                      </button>
                    )}
                </details>
              </>
            ) : draft && draft.target.kind === 'unknown' ? (
              <PoElementForm
                root={builder.root}
                draft={draft}
                onSaved={(path, element) => {
                  const edits = editsFromDraft({
                    ...draft,
                    target: { kind: 'poField', pageObject: { path, element: element.name } },
                    interaction: isInput(draft) ? 'set' : 'click',
                  });
                  if (edits) setStep(UiActionStepSchema.parse(stepFromEdits(edits)));
                  setStatus({ text: `Saved ${element.name} to ${path}` });
                }}
              />
            ) : (
              <p className="muted">Unknown element</p>
            )}
          </div>
          <footer className="builder-footer">
            {runStart !== null && (
              <>
                <span role="timer" aria-label="Running step" className="running-time">
                  <span className="spinner" aria-hidden="true" /> Running ·{' '}
                  {(Math.max(0, now - runStart) / 1000).toFixed(1)} s
                </span>
                <button
                  type="button"
                  title="Stop this step"
                  onClick={() => void window.saral.builderStopStep()}
                >
                  Stop
                </button>
              </>
            )}
            <button
              type="submit"
              className="primary"
              disabled={!step || busy}
              title="Save the step and run it in the browser (Enter)"
            >
              Save &amp; Run
            </button>
            <button
              type="button"
              disabled={!step || busy}
              title="Save the step without running it"
              onClick={() => void submit(false)}
            >
              {existing ? 'Save' : 'Save step'}
            </button>
            <button type="button" onClick={cancel} disabled={busy} title="Close without saving">
              Cancel
            </button>
          </footer>
        </form>
      </ExpressionContext.Provider>
      {statusLine}
    </aside>
  );
}
