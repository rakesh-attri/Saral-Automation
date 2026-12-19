/**
 * The five sections of spec §6.3, shared by the Builder side panel and Studio's properties panel.
 * Each edits a `ui.action` step (or its waits / options) directly; Builder-only parts (sub-context,
 * wrap, locator preview) are optional props.
 */
import { useContext, useState, type ReactNode } from 'react';
import {
  COMPARE_OPS,
  type VariableScope,
  type AssertOp,
  type CustomWait,
  type FieldMeta,
  type Interaction,
  type PageContext,
  type StepOptions,
  type UiActionStep,
  type WaitMode,
  type Waits,
} from '@saral/model';
import type { ValueType } from '@saral/recorder';
import {
  VALUE_INTERACTIONS,
  valueTypeOfField,
  withInteraction,
  withValueType,
} from '@saral/steps/builder';
import {
  EVIDENCE_SOURCE_LABEL,
  EVIDENCE_VALUE_LABEL,
  describeSmart,
  resolveEvidence,
} from '@saral/model';
import { EffectiveEvidenceContext, inheritedLabel } from '../EvidenceFields';
import { omit } from '@saral/steps/form';
import { describePage } from '../StepTree';
import {
  ASSERT_OPS,
  Check,
  FieldError,
  INTERACTION_LABEL,
  Section,
  VALUE_TYPES,
  ValueEditor,
} from './common';

const MODES = ['new', 'edit', 'view', 'clone'] as const;
/** States for Read attribute / Assert state (any DOM attribute name works too). */
const UI_STATES = [
  'visible',
  'enabled',
  'required',
  'readOnly',
  'focused',
  'inView',
  'validationMessage',
  'picklistOptions',
  'text',
  'tooltip',
];
/** Operators that compare text: the Ignore case modifier applies to them. */
const TEXT_OPS: readonly AssertOp[] = ['equals', 'contains', 'matches', 'notEquals', 'notContains'];
type Errors = Record<string, string>;
const err = (errors: Errors | undefined, key: string) => errors?.[key];

// ① Location ---------------------------------------------------------------------------

export function ElementTreeSection({
  page,
  sub = [],
  wrap,
  onPage,
  onWrap,
  onSelectPageContext,
}: {
  page: PageContext | null;
  sub?: string[] | undefined;
  /** Builder only: force a new Page Context wrapper. */
  wrap?: boolean | undefined;
  /** Omitted: the page belongs to the enclosing Page Context step and is read-only here. */
  onPage?: ((p: PageContext) => void) | undefined;
  onWrap?: ((w: boolean) => void) | undefined;
  onSelectPageContext?: (() => void) | undefined;
}) {
  return (
    <Section id="location" title="Location">
      {page ? (
        <p>
          <strong>Main page:</strong> {describePage(page)}{' '}
          <span className="muted">
            ({page.kind === 'pageObject' ? 'Page object' : 'Salesforce layout'})
          </span>
        </p>
      ) : (
        <p className="muted">Not inside a Page Context step.</p>
      )}
      {sub.length > 0 && (
        <nav aria-label="Sub-context" className="breadcrumbs">
          {sub.join(' › ')}
        </nav>
      )}
      {page && onPage && page.kind === 'sfRecord' && (
        <label>
          Page mode
          <select
            aria-label="Page mode"
            title="Which form of the record page the step runs on"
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
      {page && onPage && (
        <label>
          Record type
          <input
            value={page.recordType ?? ''}
            title="Record type id or name; empty: the default record type"
            placeholder="default"
            onChange={(e) => onPage({ ...page, recordType: e.target.value || null })}
          />
        </label>
      )}
      {onWrap && (
        <Check
          label="Start a new page section"
          title="Put this step in a new UI Page Context step instead of the current one"
          checked={wrap ?? false}
          onChange={onWrap}
        />
      )}
      {!onPage && onSelectPageContext && (
        <button type="button" className="link" onClick={onSelectPageContext}>
          Edit Page Context step
        </button>
      )}
    </Section>
  );
}

// ② Element ----------------------------------------------------------------------------

export function ElementInfoSection({
  step,
  onChange,
  fields,
  fieldMeta,
  valueType,
  picklistValues,
  locator,
  errors,
}: {
  step: UiActionStep;
  onChange: (s: UiActionStep) => void;
  /** Fields of the target object from the metadata cache (empty when not loaded). */
  fields: FieldMeta[];
  fieldMeta: FieldMeta | null;
  valueType: ValueType;
  picklistValues: string[];
  /** Builder only: locator preview, Refresh locators, Test locator. */
  locator?: ReactNode;
  errors?: Errors | undefined;
}) {
  const [query, setQuery] = useState('');
  const target = step.target;
  return (
    <Section id="element" title="Element">
      {target.kind === 'sfField' ? (
        <>
          <label>
            Find field
            <input
              value={query}
              placeholder="Search label or API name"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            Field name
            <select
              aria-label="Field name"
              value={target.field}
              onChange={(e) => {
                const f = fields.find((x) => x.apiName === e.target.value);
                const next = { ...step, target: { ...target, field: e.target.value } };
                onChange(f ? withValueType(next, valueTypeOfField(f)) : next);
              }}
            >
              {!fields.some((f) => f.apiName === target.field) && (
                <option value={target.field}>{target.field}</option>
              )}
              {fields
                .filter((f) =>
                  `${f.label} ${f.apiName}`.toLowerCase().includes(query.toLowerCase()),
                )
                .map((f) => (
                  <option key={f.apiName} value={f.apiName}>
                    {f.label} ({f.apiName})
                  </option>
                ))}
            </select>
          </label>
          <label>
            Shows on
            <select
              aria-label="Shows on"
              value={target.area ?? 'form'}
              onChange={(e) => {
                const area = e.target.value as 'form' | 'header' | 'highlights';
                const { area: _old, ...rest } = target;
                void _old;
                onChange({ ...step, target: area === 'form' ? rest : { ...rest, area } });
              }}
            >
              <option value="form">Record form</option>
              <option value="header">Record header</option>
              <option value="highlights">Highlights panel</option>
            </select>
          </label>
          {fieldMeta && (
            <p className="chips" aria-label="Field metadata">
              <span className="chip">{fieldMeta.dataType}</span>
              {fieldMeta.required && <span className="chip">required</span>}
              <span className="chip">{fieldMeta.updateable ? 'updateable' : 'read-only'}</span>
              {fieldMeta.length ? <span className="chip">length {fieldMeta.length}</span> : null}
              {picklistValues.length > 0 && (
                <span className="chip">{picklistValues.length} picklist values</span>
              )}
            </p>
          )}
        </>
      ) : target.kind === 'sfButton' || target.kind === 'sfAction' || target.kind === 'sfTab' ? (
        <>
          <label>
            {target.kind === 'sfTab' ? 'Tab name' : 'Button name'}
            <input
              value={target.name}
              aria-invalid={!!err(errors, 'target.name') || undefined}
              onChange={(e) => onChange({ ...step, target: { ...target, name: e.target.value } })}
            />
          </label>
          {err(errors, 'target.name') && <FieldError text={err(errors, 'target.name') ?? ''} />}
        </>
      ) : target.kind === 'poField' ? (
        <p>
          Page object <code>{target.pageObject.path}</code>
          {target.pageObject.element ? (
            <>
              {' '}
              · <strong>{target.pageObject.element}</strong>
            </>
          ) : null}
        </p>
      ) : target.kind === 'sfListView' ? (
        <p>{target.object} list view</p>
      ) : target.kind === 'smart' ? (
        <>
          <label>
            Auto name
            <input
              value={target.name}
              aria-invalid={!!err(errors, 'target.name') || undefined}
              onChange={(e) => onChange({ ...step, target: { ...target, name: e.target.value } })}
            />
          </label>
          <ol className="smart-locators" aria-label="Smart locator">
            {target.locators.map((l, i) => (
              <li key={i}>
                <span className="chip">{i === 0 ? 'Primary' : `Fallback ${i}`}</span>{' '}
                <code>{describeSmart(l)}</code>
              </li>
            ))}
          </ol>
        </>
      ) : target.kind === 'sfControl' ? (
        <>
          <label>
            Control name
            <input
              value={target.name}
              aria-invalid={!!err(errors, 'target.name') || undefined}
              onChange={(e) => onChange({ ...step, target: { ...target, name: e.target.value } })}
            />
          </label>
          <p>
            {target.role}
            {target.within
              ? ` in the ${target.within.kind}${target.within.label ? ` "${target.within.label}"` : ''}`
              : ''}
          </p>
        </>
      ) : target.kind === 'sfPath' ? (
        <label>
          Path stage
          <input
            value={target.stage ?? ''}
            placeholder="Empty: the current stage"
            onChange={(e) => {
              const { stage: _old, ...rest } = target;
              void _old;
              onChange({
                ...step,
                target: e.target.value ? { ...rest, stage: e.target.value } : rest,
              });
            }}
          />
        </label>
      ) : (
        <p>
          {target.object} related list <strong>{target.relationship}</strong>
        </p>
      )}
      <label>
        Value type
        <select
          aria-label="Value type"
          value={valueType}
          disabled={!step.value || step.value.type === 'index'}
          onChange={(e) => onChange(withValueType(step, e.target.value as ValueType))}
        >
          {VALUE_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      {locator}
    </Section>
  );
}

// ③ Action -------------------------------------------------------------------------

/** Interactions whose details (attribute, state, menu item) the step card shows up front. */
export const DETAIL_INTERACTIONS: readonly Interaction[] = [
  'readAttribute',
  'assertState',
  'rightClick',
  'rowAction',
];

export function InteractionSection({
  step,
  onChange,
  interactions,
  valueType,
  picklistValues,
  errors,
  part = 'all',
  bare = false,
}: {
  step: UiActionStep;
  onChange: (s: UiActionStep) => void;
  /** Interactions offered for the target (current one always included). */
  interactions: Interaction[];
  valueType: ValueType;
  picklistValues: string[];
  errors?: Errors | undefined;
  /**
   * `all` (Studio properties panel); the step card splits it: `details` (attribute, state, menu
   * item: shown up front) and `extras` (ignore case, locale, variable, flags: under Advanced).
   */
  part?: 'all' | 'details' | 'extras';
  /** Without the collapsible section frame. */
  bare?: boolean;
}) {
  const list = interactions.includes(step.interaction)
    ? interactions
    : [step.interaction, ...interactions];
  const a = step.assertion;
  const main = part === 'all';
  const details = part !== 'extras';
  const extras = part !== 'details';
  const body = (
    <>
      {main && (
        <label>
          Interaction
          <select
            aria-label="Interaction"
            value={step.interaction}
            onChange={(e) =>
              onChange(withInteraction(step, e.target.value as Interaction, valueType))
            }
          >
            {list.map((i) => (
              <option key={i} value={i}>
                {INTERACTION_LABEL[i]}
              </option>
            ))}
          </select>
        </label>
      )}
      {main && VALUE_INTERACTIONS.includes(step.interaction) && step.value && (
        <ValueEditor
          label={step.interaction === 'selectByPosition' ? 'Index' : 'Value'}
          value={step.value.expr}
          options={picklistValues}
          error={err(errors, 'value.expr')}
          onChange={(expr) => step.value && onChange({ ...step, value: { ...step.value, expr } })}
        />
      )}
      {extras && step.interaction === 'assert' && a && (
        <>
          {main && (
            <label>
              Check
              <select
                aria-label="Assertion"
                value={a.op}
                onChange={(e) => {
                  const op = e.target.value as AssertOp;
                  const { expected, ...rest } = a;
                  onChange({
                    ...step,
                    assertion:
                      op === 'empty' || op === 'notEmpty'
                        ? { ...rest, op }
                        : { ...rest, op, expected: expected ?? '' },
                  });
                }}
              >
                {ASSERT_OPS.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          )}
          {main && a.op !== 'empty' && a.op !== 'notEmpty' && (
            <ValueEditor
              label="Expected"
              value={a.expected ?? ''}
              options={picklistValues}
              onChange={(expected) => onChange({ ...step, assertion: { ...a, expected } })}
            />
          )}
          {TEXT_OPS.includes(a.op) && (
            <Check
              label="Ignore case"
              checked={a.ignoreCase ?? false}
              onChange={(v) =>
                onChange({
                  ...step,
                  assertion: v ? { ...a, ignoreCase: true } : omit(a, 'ignoreCase'),
                })
              }
            />
          )}
          {COMPARE_OPS.includes(a.op) && (
            <label>
              Number locale
              <input
                value={a.locale ?? ''}
                placeholder="en-US"
                onChange={(e) => {
                  const v = e.target.value.trim();
                  onChange({
                    ...step,
                    assertion: v ? { ...a, locale: v } : omit(a, 'locale'),
                  });
                }}
              />
            </label>
          )}
          <label>
            Save actual value to variable
            <input
              title="Store the value the step read in this test variable"
              value={a.saveTo ?? ''}
              onChange={(e) => {
                const rest = omit(a, 'saveTo');
                onChange({
                  ...step,
                  assertion: e.target.value ? { ...rest, saveTo: e.target.value } : rest,
                });
              }}
            />
          </label>
        </>
      )}
      {details && (step.interaction === 'readAttribute' || step.interaction === 'assertState') && (
        <label>
          Attribute / state
          <input
            value={step.attribute ?? ''}
            list="ui-states"
            onChange={(e) => onChange({ ...step, attribute: e.target.value })}
          />
          <datalist id="ui-states">
            {UI_STATES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
      )}
      {details && step.interaction === 'assertState' && (
        <>
          <label>
            State check
            <select
              aria-label="State check"
              value={step.assertion?.op ?? 'equals'}
              onChange={(e) =>
                onChange({
                  ...step,
                  assertion: { ...step.assertion, op: e.target.value as AssertOp },
                })
              }
            >
              {ASSERT_OPS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <ValueEditor
            label="Expected state"
            placeholder={
              step.attribute?.toLowerCase() === 'picklistoptions'
                ? 'Empty: the cached picklist values'
                : 'true'
            }
            value={step.assertion?.expected ?? ''}
            onChange={(expected) => {
              const rest = omit(step.assertion ?? { op: 'equals' as const }, 'expected');
              const next = expected ? { ...rest, expected } : rest;
              onChange(
                next.op === 'equals' && !expected
                  ? omit(step, 'assertion')
                  : { ...step, assertion: next },
              );
            }}
          />
        </>
      )}
      {details && (step.interaction === 'rightClick' || step.interaction === 'rowAction') && (
        <label>
          Menu item
          <input
            value={step.menuItem ?? ''}
            onChange={(e) => {
              const rest = omit(step, 'menuItem');
              onChange(e.target.value ? { ...rest, menuItem: e.target.value } : rest);
            }}
          />
        </label>
      )}
      {extras && (
        <div className="checks">
          {(
            [
              ['leaveField', 'Leave field', 'Move the focus out of the field after the step (Tab)'],
              ['pressEnter', 'Press Enter after', 'Press Enter after setting the value'],
              [
                'typeSlowly',
                'Type slowly',
                'Type one key at a time, for fields that react to typing',
              ],
              ['clearBeforeSet', 'Clear before set', 'Empty the field before typing the value'],
            ] as const
          ).map(([k, label, tip]) => (
            <Check
              key={k}
              label={label}
              title={tip}
              checked={step.flags[k]}
              onChange={(v) => onChange({ ...step, flags: { ...step.flags, [k]: v } })}
            />
          ))}
        </div>
      )}
    </>
  );
  return bare ? (
    <div className="action-details">{body}</div>
  ) : (
    <Section id="action" title="Action">
      {body}
    </Section>
  );
}

// ④ Waits ------------------------------------------------------------------------------------

type WaitChoice = 'auto' | 'none' | 'pageLoad' | 'lightningIdle' | 'sleep' | 'element' | 'text';
const WAIT_LABEL: Record<WaitChoice, string> = {
  auto: 'Auto (recommended)',
  none: 'None',
  pageLoad: 'Wait for page load',
  lightningIdle: 'Wait for Lightning idle',
  sleep: 'Fixed sleep',
  element: 'Wait for element',
  text: 'Wait for text',
};

/** UI choice for a phase: `custom` + kind and the plain modes read the same way. */
function waitChoice(mode: WaitMode, custom: CustomWait | undefined): WaitChoice {
  if (mode === 'custom') return custom?.kind ?? 'lightningIdle';
  return mode as WaitChoice;
}

function WaitPhase({
  phase,
  waits,
  onChange,
}: {
  phase: 'before' | 'after';
  waits: Waits;
  onChange: (w: Waits) => void;
}) {
  const customKey = phase === 'before' ? 'beforeCustom' : 'afterCustom';
  const custom = waits[customKey];
  const choice = waitChoice(waits[phase], custom);
  const setChoice = (c: WaitChoice) => {
    const rest = omit(waits, customKey);
    if (c === 'auto' || c === 'none') onChange({ ...rest, [phase]: c });
    else
      onChange({
        ...rest,
        [phase]: 'custom',
        [customKey]:
          c === 'sleep'
            ? { kind: c, ms: custom?.ms ?? 1000 }
            : c === 'element' || c === 'text'
              ? { kind: c, value: custom?.value ?? '' }
              : { kind: c },
      });
  };
  const title = phase === 'before' ? 'Before' : 'After';
  return (
    <>
      <label>
        {title}
        <select
          aria-label={`Wait ${phase}`}
          value={choice}
          onChange={(e) => setChoice(e.target.value as WaitChoice)}
        >
          {(Object.keys(WAIT_LABEL) as WaitChoice[]).map((c) => (
            <option key={c} value={c}>
              {WAIT_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      {choice === 'sleep' && custom && (
        <label>
          {title}: sleep (ms)
          <input
            type="number"
            min={0}
            value={custom.ms ?? 0}
            onChange={(e) =>
              onChange({ ...waits, [customKey]: { ...custom, ms: Number(e.target.value) || 0 } })
            }
          />
        </label>
      )}
      {(choice === 'element' || choice === 'text') && custom && (
        <label>
          {title}: {choice === 'element' ? 'element label' : 'text'}
          <input
            value={custom.value ?? ''}
            onChange={(e) =>
              onChange({ ...waits, [customKey]: { ...custom, value: e.target.value } })
            }
          />
        </label>
      )}
    </>
  );
}

export function WaitsSection({
  waits,
  onChange,
  refresh = true,
}: {
  waits: Waits;
  onChange: (w: Waits) => void;
  /** "Wait for field to refresh" only means something for field actions. */
  refresh?: boolean;
}) {
  const num = (k: 'timeoutMs' | 'pollMs', v: string, fallback: number) =>
    onChange({ ...waits, [k]: Math.max(1, Math.round(Number(v))) || fallback });
  return (
    <Section id="timing" title="Timing">
      <WaitPhase phase="before" waits={waits} onChange={onChange} />
      <WaitPhase phase="after" waits={waits} onChange={onChange} />
      <label>
        Timeout (ms)
        <input
          type="number"
          min={1}
          value={waits.timeoutMs}
          onChange={(e) => num('timeoutMs', e.target.value, 30000)}
        />
      </label>
      <label>
        Polling interval (ms)
        <input
          type="number"
          min={1}
          value={waits.pollMs}
          onChange={(e) => num('pollMs', e.target.value, 100)}
        />
      </label>
      {refresh && (
        <Check
          label="Wait for field to refresh after set"
          checked={waits.waitForRefresh}
          onChange={(v) => onChange({ ...waits, waitForRefresh: v })}
        />
      )}
    </Section>
  );
}

// ⑤ Options ----------------------------------------------------------------------------------

/** Result scope choices, innermost first, with their labels (glossary: Result scope). */
export const RESULT_SCOPES: readonly VariableScope[] = [
  'step',
  'group',
  'reusable',
  'test',
  'folder',
  'run',
  'plan',
  'env',
];
export const SCOPE_LABELS: Record<VariableScope, string> = {
  step: 'Step',
  group: 'Group',
  reusable: 'Reusable test (this call)',
  test: 'Test',
  folder: 'Folder (tests of this folder in the run)',
  run: 'Run (every test of the run)',
  plan: 'Plan',
  env: 'Environment',
};
const SCOPE_HELP: Record<VariableScope, string> = {
  step: 'While this step runs',
  group: 'While the enclosing group, branch or loop iteration runs',
  reusable: 'While the current Call Test runs (the test scope outside a call)',
  test: 'For the whole test run, including the tests it calls',
  folder: 'Shared by the tests of this folder in one run',
  run: 'Shared by every test of one run',
  plan: 'For the test plan run',
  env: 'For the environment',
};

export function OptionsSection({
  options,
  onChange,
  ui = true,
}: {
  options: StepOptions;
  onChange: (o: StepOptions) => void;
  /** Scroll into view / highlight only apply to UI steps. */
  ui?: boolean;
}) {
  const inherited = useContext(EffectiveEvidenceContext) ?? resolveEvidence({});
  // `onFailure` is only in steps not loaded through the schema (read as Inherit).
  const screenshot = options.screenshot === 'onFailure' ? 'inherit' : options.screenshot;
  const effective = screenshot === 'inherit' ? inherited.screenshots.value : screenshot;
  const failure = options.continueOnFail
    ? 'continue'
    : options.retries === 'inherit'
      ? 'fail'
      : 'retry';
  const optional = (k: 'saveTo' | 'description', v: string) => {
    const rest = omit(options, k);
    onChange(v ? { ...rest, [k]: v } : rest);
  };
  return (
    <Section id="behaviour" title="Behaviour">
      <label>
        Screenshot
        <select
          aria-label="Screenshot"
          value={screenshot}
          onChange={(e) =>
            onChange({ ...options, screenshot: e.target.value as StepOptions['screenshot'] })
          }
        >
          <option value="inherit">
            Inherit ({inheritedLabel(inherited.screenshots.value, inherited.screenshots.source)})
          </option>
          <option value="never">Never</option>
          <option value="always">Always</option>
          <option value="beforeAfter">Before &amp; after</option>
        </select>
      </label>
      <p className="muted small" data-testid="effective-screenshot">
        Effective: {EVIDENCE_VALUE_LABEL[effective]}
        {screenshot === 'inherit'
          ? ` (from ${EVIDENCE_SOURCE_LABEL[inherited.screenshots.source]})`
          : ' (this step)'}
      </p>
      {effective !== 'never' && (
        <label>
          Screenshot area
          <select
            aria-label="Screenshot area"
            value={options.screenshotArea ?? ''}
            onChange={(e) => {
              const v = e.target.value as NonNullable<StepOptions['screenshotArea']> | '';
              const rest = omit(options, 'screenshotArea');
              onChange(v === '' ? rest : { ...rest, screenshotArea: v });
            }}
          >
            <option value="">
              Inherit (
              {inheritedLabel(inherited.screenshotArea.value, inherited.screenshotArea.source)})
            </option>
            <option value="viewport">Visible window</option>
            <option value="fullPage">Full page</option>
            <option value="element">Step element (field area)</option>
          </select>
        </label>
      )}
      <label>
        On failure
        <select
          aria-label="On failure"
          value={failure}
          onChange={(e) =>
            onChange({
              ...options,
              continueOnFail: e.target.value === 'continue',
              retries:
                e.target.value === 'retry'
                  ? options.retries === 'inherit'
                    ? 2
                    : options.retries
                  : 'inherit',
            })
          }
        >
          <option value="fail">Fail test</option>
          <option value="continue">Continue</option>
          <option value="retry">Retry</option>
        </select>
      </label>
      {failure === 'retry' && typeof options.retries === 'number' && (
        <label>
          Retry times
          <input
            type="number"
            min={0}
            value={options.retries}
            onChange={(e) =>
              onChange({
                ...options,
                retries: Math.max(0, Math.round(Number(e.target.value)) || 0),
              })
            }
          />
        </label>
      )}
      <label>
        Store result in variable
        <input value={options.saveTo ?? ''} onChange={(e) => optional('saveTo', e.target.value)} />
      </label>
      {options.saveTo && (
        <label>
          Result scope
          <select
            aria-label="Result scope"
            value={options.saveScope ?? 'test'}
            onChange={(e) => {
              const v = e.target.value as VariableScope;
              const rest = omit(options, 'saveScope');
              onChange(v === 'test' ? rest : { ...rest, saveScope: v });
            }}
          >
            {RESULT_SCOPES.map((sc) => (
              <option key={sc} value={sc} title={SCOPE_HELP[sc]}>
                {SCOPE_LABELS[sc]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Description
        <input
          value={options.description ?? ''}
          onChange={(e) => optional('description', e.target.value)}
        />
      </label>
      <TagsInput
        tags={options.tags ?? []}
        onChange={(tags) => {
          const rest = omit(options, 'tags');
          onChange(tags.length ? { ...rest, tags } : rest);
        }}
      />
      <div className="checks">
        <Check
          label="Disabled"
          checked={options.disabled}
          onChange={(v) => onChange({ ...options, disabled: v })}
        />
        {ui && (
          <>
            <Check
              label="Scroll into view"
              checked={options.scrollIntoView}
              onChange={(v) => onChange({ ...options, scrollIntoView: v })}
            />
            <Check
              label="Highlight during run"
              checked={options.highlight}
              onChange={(v) => onChange({ ...options, highlight: v })}
            />
          </>
        )}
      </div>
    </Section>
  );
}

/** Comma-separated tags; the text is kept locally so typing a trailing comma isn't eaten. */
function TagsInput({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [text, setText] = useState(tags.join(', '));
  return (
    <label>
      Tags
      <input
        value={text}
        placeholder="comma separated"
        onChange={(e) => {
          setText(e.target.value);
          onChange(
            e.target.value
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
          );
        }}
      />
    </label>
  );
}
