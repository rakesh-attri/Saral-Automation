import { Icon } from './ui/Icon';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { LocatorCandidate } from '@saral/locators';
import {
  UiActionStepSchema,
  type FieldMeta,
  type PageContext,
  type TestCase,
  type UiActionStep,
} from '@saral/model';
import type { DraftStep } from '@saral/recorder';
import {
  actionValueType,
  editsFromDraft,
  interactionsFor,
  isEditable,
  stepFromEdits,
} from '@saral/steps/builder';
import type { BuilderStateDto } from '../../../shared/ipc';
import { ExpressionContext } from './sections/expressions';
import {
  ElementInfoSection,
  InteractionSection,
  OptionsSection,
  ElementTreeSection,
  WaitsSection,
} from './sections/ActionSections';
import { RowScopeSection, isTableStep } from './sections/RowScope';
import { PoElementForm, isInput } from './PoElementForm';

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
  /** Recording controls (Record clicks, proposals, save offers) kept across draft remounts. */
  recording?: ReactNode;
}

/** The draft as a full `ui.action` step (schema defaults applied); null for unknown targets. */
function stepFromDraft(draft: DraftStep | null): UiActionStep | null {
  const edits = draft ? editsFromDraft(draft) : null;
  return edits ? UiActionStepSchema.parse(stepFromEdits(edits)) : null;
}

/**
 * Builder side panel (spec §6.3): the five shared sections and Add / Add & Run.
 * Remount it (React `key`) for each new draft: the form state starts from the draft.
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
}: Props) {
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

  if (!draft && !existing)
    return (
      <aside className="builder-panel" aria-label="Saral Recorder">
        <header>
          <Icon name="record" />
          <strong>Saral Recorder</strong>
          <span className="spacer" />
          <button onClick={onClose}>Close Saral Recorder</button>
        </header>
        {recording}
        <p className="muted">
          Saral Recorder is running on <code>{builder.connection}</code>, recording into{' '}
          <code>{builder.relPath}</code>. Right-click an element in the browser and choose{' '}
          <em>Add to test</em>. Page changes show up above as proposals; turn on{' '}
          <em>Record clicks</em> to record button clicks.
        </p>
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
    const doing = existing
      ? run
        ? 'Saving and running'
        : 'Saving'
      : run
        ? 'Adding and running'
        : 'Adding';
    setStatus({ text: `${doing}…` });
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
      onAdded(r.test, r.stepId);
    } catch (e) {
      setStatus({ text: String((e as Error).message ?? e), error: true });
    } finally {
      setBusy(false);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(true); // Enter = Add & Run
  };
  const target = step?.target;
  const locator =
    step && target && (target.kind === 'sfField' || target.kind === 'sfButton') ? (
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
              .builderRefreshLocators(step.target, pageContext, step.frame ?? null)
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
              .builderTestLocator(step.target, pageContext, step.frame ?? null)
              .then((r) => setStatus({ text: r.message, error: r.count !== 1 }))
              .catch((e: unknown) => setStatus({ text: String(e), error: true }))
          }
        >
          Test locator
        </button>
      </details>
    ) : null;

  return (
    <aside className="builder-panel" aria-label="Saral Recorder">
      <header>
        <Icon name="record" />
        <strong>Saral Recorder</strong>
        <span className="muted">{builder.relPath}</span>
        <span className="spacer" />
        <button onClick={onClose}>Close Saral Recorder</button>
      </header>
      {recording}
      <ExpressionContext.Provider value={{ variables: [], fields: fields.map((f) => f.apiName) }}>
        <form onSubmit={onSubmit} aria-label={existing ? 'Re-run Step' : 'New step'}>
          {existing ? (
            <p className="muted" role="note">
              Re-run Step <code>{existing.stepId}</code>: Save replaces it in place; Save &amp; Run
              (Enter) also runs it in this browser.
            </p>
          ) : null}
          {draft && !existing ? (
            <ElementTreeSection
              page={pageContext}
              sub={draft.subContext}
              wrap={wrap}
              onPage={setPage}
              onWrap={setWrap}
            />
          ) : null}
          {step ? (
            <>
              <ElementInfoSection
                step={step}
                onChange={setStep}
                fields={fields}
                fieldMeta={fieldMeta}
                valueType={valueType}
                picklistValues={picklistValues}
                locator={locator}
              />
              {isTableStep(step) && <RowScopeSection step={step} onChange={setStep} />}
              <InteractionSection
                step={step}
                onChange={setStep}
                interactions={interactions}
                valueType={valueType}
                picklistValues={picklistValues}
              />
              <WaitsSection waits={step.waits} onChange={(waits) => setStep({ ...step, waits })} />
              <OptionsSection
                options={step.options}
                onChange={(options) => setStep({ ...step, options })}
              />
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

          {pageContext.kind === 'sfRecord' &&
            (pageContext.mode === 'new' || pageContext.mode === 'edit') &&
            !existing && (
              <button
                type="button"
                disabled={busy}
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
          <footer className="builder-footer">
            <button type="button" disabled={!step || busy} onClick={() => void submit(false)}>
              {existing ? 'Save' : 'Add'}
            </button>
            <button type="submit" disabled={!step || busy}>
              {existing ? 'Save & Run' : 'Add & Run'}
            </button>
            <button
              type="button"
              onClick={() => (existing && onCancelExisting ? onCancelExisting() : setStep(null))}
              disabled={busy}
            >
              Cancel
            </button>
          </footer>
          {status && (
            <p role="status" className={status.error ? 'error' : 'muted'}>
              {status.text}
            </p>
          )}
        </form>
      </ExpressionContext.Provider>
    </aside>
  );
}
