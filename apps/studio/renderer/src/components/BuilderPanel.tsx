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
import {
  ElementInfoSection,
  InteractionSection,
  OptionsSection,
  ElementTreeSection,
  WaitsSection,
} from './sections/ActionSections';

interface Props {
  builder: BuilderStateDto;
  draft: DraftStep | null;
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
  selectedStepId,
  onAdded,
  onClose,
  recording,
}: Props) {
  const [step, setStep] = useState<UiActionStep | null>(() => stepFromDraft(draft));
  const [page, setPage] = useState<PageContext | null>(() => draft?.pageContext ?? null);
  const [wrap, setWrap] = useState(false);
  const [fields, setFields] = useState<FieldMeta[]>([]);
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

  if (!draft)
    return (
      <aside className="builder-panel" aria-label="Saral Recorder">
        <header>
          <strong>Saral Recorder</strong>
          <span className="spacer" />
          <button onClick={onClose}>Close Saral Recorder</button>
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

  const pageContext = page ?? draft.pageContext;
  const editable = isEditable({ field: fieldMeta ?? draft.field, pageContext });
  const valueType = step ? actionValueType(step, fieldMeta) : draft.valueType;
  const interactions = step ? interactionsFor(step.target, valueType, editable) : [];
  const picklistValues =
    fieldMeta && draft.field?.apiName !== fieldMeta.apiName ? [] : draft.picklistValues;

  const submit = async (run: boolean) => {
    if (!step || busy) return;
    setBusy(true);
    setStatus({ text: run ? 'Adding and running…' : 'Adding…' });
    try {
      const r = await window.saral.builderAdd({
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
              .builderRefreshLocators(step.target, pageContext)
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
              .builderTestLocator(step.target, pageContext)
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
        <strong>Saral Recorder</strong>
        <span className="muted">{builder.relPath}</span>
        <span className="spacer" />
        <button onClick={onClose}>Close Saral Recorder</button>
      </header>
      {recording}
      <form onSubmit={onSubmit}>
        <ElementTreeSection
          page={pageContext}
          sub={draft.subContext}
          wrap={wrap}
          onPage={setPage}
          onWrap={setWrap}
        />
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
        ) : (
          <p className="muted">Unknown element</p>
        )}

        <footer className="builder-footer">
          <button type="button" disabled={!step || busy} onClick={() => void submit(false)}>
            Add
          </button>
          <button type="submit" disabled={!step || busy}>
            Add &amp; Run
          </button>
          <button type="button" onClick={() => setStep(null)} disabled={busy}>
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
