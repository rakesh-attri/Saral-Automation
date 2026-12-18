import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import {
  isContainer,
  locate,
  variablesInScope,
  type FieldMeta,
  type PageContext,
  type PicklistMeta,
  type CallTestStep,
  type Step,
  type TestCase,
  type TreeOp,
  type UiActionStep,
  type UiPageContextStep,
} from '@saral/model';
import { actionValueType, interactionsFor, isEditable } from '@saral/steps/builder';
import { omit, pathKey, setAt, stepForm, validateStep, type Path } from '@saral/steps/form';
import { stepUis } from '@saral/steps/ui';
import {
  ElementInfoSection,
  InteractionSection,
  OptionsSection,
  ElementTreeSection,
  WaitsSection,
} from '../sections/ActionSections';
import { Section } from '../sections/common';
import { StepYamlEditor } from '../StepYamlEditor';
import { ExpressionContext } from '../sections/expressions';
import { SchemaForm } from './SchemaForm';

/** How long typing pauses before an edit is applied to the document. */
export const APPLY_DELAY_MS = 300;

interface Props {
  root: string;
  test: TestCase;
  /** Selected step ids (the form shows when exactly one is selected). */
  ids: string[];
  /** Applies an edit to the document (a `replace` for form edits). */
  onApply: (op: TreeOp) => Promise<unknown>;
  onSelect: (id: string) => void;
  /** Changes when the first field should take focus (e.g. a step just added from the palette). */
  focusToken?: number | undefined;
  /** Opens the YAML view (Ctrl+Shift+E / F4 toggles it from the tree). */
  yaml: boolean;
  onYaml: (on: boolean) => void;
  /** Set to a function that applies the pending edit now (Save, undo and tree edits call it). */
  flushRef?: MutableRefObject<(() => Promise<void>) | null> | undefined;
  /** Whether a form edit is waiting to be applied (so Save can be offered). */
  onPending?: ((pending: boolean) => void) | undefined;
}

interface Pending {
  id: string;
  value: Step;
  path: Path;
  field: string;
}

const TITLES = new Map(stepUis.map((u) => [u.type, u.title]));

/**
 * Properties of the selected step: a form generated from the step's zod schema, with the Builder's
 * five sections for `ui.action`. Valid edits are applied live (debounced) as `replace` operations
 * that coalesce per field, so undo steps back one field edit at a time. "Edit as YAML" swaps in
 * the raw editor.
 */
export function PropertiesPanel({
  root,
  test,
  ids,
  onApply,
  onSelect,
  focusToken,
  yaml,
  onYaml,
  flushRef,
  onPending,
}: Props) {
  const id = ids.length === 1 ? (ids[0] ?? null) : null;
  const at = id ? locate(test.steps, id) : null;
  const step = at?.step ?? null;
  const [pending, setPending] = useState<Pending | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<{ pending: Pending | null; step: Step | null }>({ pending, step });
  useLayoutEffect(() => {
    latest.current = { pending, step };
  });
  const panel = useRef<HTMLElement | null>(null);
  /** The pending edit already sent (so a flush racing the debounce doesn't send it twice). */
  const sent = useRef<Pending | null>(null);

  const hasPending = pending !== null;
  useEffect(() => onPending?.(hasPending), [hasPending, onPending]);

  // The document's step wins once the pending edit is applied (or the selection moved).
  const shown: Step | null = pending && pending.id === id ? pending.value : step;
  const errors = useMemo(() => (shown ? validateStep(shown.type, shown) : {}), [shown]);

  const flush = async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = latest.current.pending;
    const cur = latest.current.step;
    if (!p || sent.current === p) return;
    if (Object.keys(validateStep(p.value.type, p.value)).length > 0) return;
    sent.current = p;
    // Children are edited in the tree, never here: always keep the document's current ones.
    const value =
      cur && cur.id === p.id && isContainer(cur) && isContainer(p.value)
        ? ({ ...p.value, steps: cur.steps } as Step)
        : p.value;
    try {
      await onApply({
        kind: 'replace',
        id: p.id,
        step: value,
        coalesce: `props:${p.id}:${pathKey(p.path)}`,
        field: p.field,
      });
    } finally {
      if (latest.current.pending === p) latest.current.pending = null;
      setPending((x) => (x === p ? null : x));
    }
  };
  useLayoutEffect(() => {
    if (flushRef) flushRef.current = flush;
  });

  // Apply what is pending when the selection moves away or the panel unmounts.
  useEffect(() => {
    return () => void flush();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flush reads refs only
  }, [id]);

  useEffect(() => {
    if (focusToken === undefined) return;
    const first = panel.current?.querySelector<HTMLElement>(
      '.props-body :is(input:not([type=checkbox]), textarea, select):not([data-skip-focus])',
    );
    first?.focus();
  }, [focusToken, id]);

  const change = (next: Step, path: Path, field: string) => {
    if (!id) return;
    const p: Pending = { id, value: next, path, field };
    const prev = latest.current.pending;
    // A different field: apply the previous one first so each field is its own undo step.
    if (prev && prev.id === id && pathKey(prev.path) !== pathKey(path)) void flush();
    latest.current.pending = p;
    setPending(p);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), APPLY_DELAY_MS);
  };

  if (ids.length > 1)
    return (
      <aside className="props-panel" aria-label="Properties">
        <p className="muted">{ids.length} steps selected</p>
      </aside>
    );
  if (!shown || !at)
    return (
      <aside className="props-panel" aria-label="Properties">
        <p className="muted">Select a step to edit its properties.</p>
      </aside>
    );

  const pageStep = [...at.ancestors].reverse().find((a) => a.type === 'ui.pageContext') as
    UiPageContextStep | undefined;
  const title = TITLES.get(shown.type) ?? shown.type;
  const inScope = variablesInScope(test, shown.id);

  return (
    <aside className="props-panel" aria-label="Properties" ref={panel}>
      <header>
        <strong title={title}>{title}</strong>
        <span className="muted">{shown.id}</span>
        <span className="spacer" />
        <label className="check">
          <input
            type="checkbox"
            checked={yaml}
            onChange={(e) => {
              void flush();
              onYaml(e.target.checked);
            }}
          />{' '}
          Edit as YAML
        </label>
      </header>
      {yaml ? (
        <StepYamlEditor
          key={`${shown.id}:${JSON.stringify(step)}`}
          inline
          step={step ?? shown}
          onClose={() => onYaml(false)}
          onApply={async (s) => {
            await onApply({ kind: 'replace', id: shown.id, step: s });
          }}
        />
      ) : (
        <ExpressionContext.Provider value={{ variables: inScope, fields: [] }}>
          <div className="props-body">
            <label>
              Step label
              <input
                data-skip-focus
                value={shown.label ?? ''}
                placeholder="(generated from the step)"
                onChange={(e) => {
                  const rest = omit(shown, 'label');
                  change(
                    (e.target.value ? { ...rest, label: e.target.value } : rest) as Step,
                    ['label'],
                    'Label',
                  );
                }}
              />
            </label>
            {shown.type === 'ui.action' ? (
              <ActionForm
                key={`${pageStep?.connection ?? ''}:${shown.target.kind === 'sfField' ? shown.target.object : ''}`}
                root={root}
                step={shown}
                page={pageStep?.page ?? null}
                connection={pageStep?.connection ?? null}
                errors={errors}
                onSelectPageContext={pageStep ? () => onSelect(pageStep.id) : undefined}
                onChange={(s, path, field) => change(s, path, field)}
              />
            ) : (
              <GenericForm root={root} step={shown} errors={errors} onChange={change} />
            )}
            {errors[''] && <p className="error">{errors['']}</p>}
          </div>
        </ExpressionContext.Provider>
      )}
    </aside>
  );
}

/** Any step but `ui.action`: schema form, plus the shared Waits / Options sections for leaves. */
function GenericForm({
  root,
  step,
  errors,
  onChange,
}: {
  root: string;
  step: Step;
  errors: Record<string, string>;
  onChange: (s: Step, path: Path, field: string) => void;
}) {
  const leaf = 'waits' in step && 'options' in step;
  const form = useMemo(
    () => stepForm(step.type, ['label', ...(leaf ? ['waits', 'options'] : [])]),
    [step.type, leaf],
  );
  return (
    <>
      <Section title="Properties">
        <SchemaForm
          node={form}
          value={step}
          errors={errors}
          onChange={(path, v, field) => onChange(setAt(step, path, v), path, field)}
        />
        {step.type === 'callTest' && <CallTestInputs root={root} step={step} onChange={onChange} />}
      </Section>
      {leaf && (
        <>
          <WaitsSection
            waits={step.waits}
            refresh={false}
            onChange={(waits) => onChange({ ...step, waits } as Step, ['waits'], 'Timing')}
          />
          <OptionsSection
            options={step.options}
            ui={step.type.startsWith('ui.')}
            onChange={(options) => onChange({ ...step, options } as Step, ['options'], 'Behaviour')}
          />
        </>
      )}
    </>
  );
}

/**
 * Call Test: fills the inputs (and output mapping) from the called test's declared inputs and
 * outputs, keeping the expressions already entered.
 */
function CallTestInputs({
  root,
  step,
  onChange,
}: {
  root: string;
  step: CallTestStep;
  onChange: (s: Step, path: Path, field: string) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const load = async () => {
    let r;
    try {
      r = await window.saral.readTest(root, step.test);
    } catch (e) {
      setNote(`Cannot read ${step.test}: ${String((e as Error).message ?? e)}`);
      return;
    }
    if (!r.ok) {
      setNote(`Cannot read ${step.test}: ${r.error.issues[0]?.message ?? 'invalid test'}`);
      return;
    }
    const declared = r.test.inputs ?? {};
    const inputs = Object.fromEntries(Object.keys(declared).map((k) => [k, step.inputs[k] ?? '']));
    const outputs = Object.fromEntries(
      (r.test.outputs ?? []).map((k) => [k, step.outputs[k] ?? k]),
    );
    const required = Object.entries(declared)
      .filter(([, i]) => i.required)
      .map(([k]) => k);
    setNote(
      `${Object.keys(inputs).length} input(s)${required.length ? ` (required: ${required.join(', ')})` : ''}, ${Object.keys(outputs).length} output(s)`,
    );
    onChange({ ...step, inputs, outputs }, ['inputs'], 'Inputs');
  };
  return (
    <p>
      <button type="button" onClick={() => void load()}>
        Load inputs from the test
      </button>
      {note && <span className="muted small"> {note}</span>}
    </p>
  );
}

/** `ui.action`: the Builder's five sections, editing the step directly. */
function ActionForm({
  root,
  step,
  page,
  connection,
  errors,
  onSelectPageContext,
  onChange,
}: {
  root: string;
  step: UiActionStep;
  page: PageContext | null;
  connection: string | null;
  errors: Record<string, string>;
  onSelectPageContext?: (() => void) | undefined;
  onChange: (s: UiActionStep, path: Path, field: string) => void;
}) {
  const [fields, setFields] = useState<FieldMeta[]>([]);
  const [picklists, setPicklists] = useState<PicklistMeta[]>([]);
  const object = step.target.kind === 'sfField' ? step.target.object : null;
  useEffect(() => {
    if (!object || !connection) return;
    let live = true;
    // The cache may be cold or the connection offline: the form works without metadata.
    Promise.resolve()
      .then(() => window.saral.metadataObject(root, connection, object))
      .then((o) => live && setFields(o.fields))
      .catch(() => undefined);
    Promise.resolve()
      .then(() => window.saral.metadataPicklists(root, connection, object, null))
      .then((p) => live && setPicklists(p))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [root, connection, object]);

  const fieldMeta =
    step.target.kind === 'sfField'
      ? (fields.find((f) => f.apiName === (step.target as { field: string }).field) ?? null)
      : null;
  const valueType = actionValueType(step, fieldMeta);
  const scope = useContext(ExpressionContext);
  const editable = isEditable({
    field: fieldMeta,
    pageContext: page ?? { kind: 'sfRecord', mode: 'edit', recordType: null },
  });
  const interactions = interactionsFor(step.target, valueType, editable);
  const picklist =
    picklists
      .find((p) => step.target.kind === 'sfField' && p.field === step.target.field)
      ?.values.map((v) => v.value) ?? [];

  return (
    <ExpressionContext.Provider value={{ ...scope, fields: fields.map((f) => f.apiName) }}>
      <ElementTreeSection page={page} onSelectPageContext={onSelectPageContext} />
      <ElementInfoSection
        step={step}
        fields={fields}
        fieldMeta={fieldMeta}
        valueType={valueType}
        picklistValues={picklist}
        errors={errors}
        onChange={(s) => onChange(s, ['target'], 'Field')}
      />
      <InteractionSection
        step={step}
        interactions={interactions}
        valueType={valueType}
        picklistValues={picklist}
        errors={errors}
        onChange={(s) =>
          onChange(
            s,
            s.interaction !== step.interaction ? ['interaction'] : ['value'],
            s.interaction !== step.interaction ? 'Interaction' : 'Value',
          )
        }
      />
      <WaitsSection
        waits={step.waits}
        onChange={(waits) => onChange({ ...step, waits }, ['waits'], 'Timing')}
      />
      <OptionsSection
        options={step.options}
        onChange={(options) => onChange({ ...step, options }, ['options'], 'Behaviour')}
      />
    </ExpressionContext.Provider>
  );
}
