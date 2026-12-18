import { Icon, SECTION_ICONS } from '../ui/Icon';
import type { ReactNode } from 'react';
import type { AssertOp, Interaction } from '@saral/model';
import { ExpressionInput, expressionError } from './expressions';
import type { ValueType } from '@saral/recorder';

export const INTERACTION_LABEL: Record<Interaction, string> = {
  set: 'Set',
  selectByPosition: 'Select by position',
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
  rowAction: 'Row action',
  assertTable: 'Assert table',
};
export const VALUE_TYPES: ValueType[] = [
  'text',
  'picklist',
  'number',
  'boolean',
  'date',
  'lookup',
  'list',
  'file',
];
export const ASSERT_OPS: AssertOp[] = [
  'equals',
  'contains',
  'matches',
  'notEquals',
  'notContains',
  'empty',
  'notEmpty',
  'lessThan',
  'lessOrEqual',
  'greaterThan',
  'greaterOrEqual',
];
export const FUNCTIONS = ['{UniqueId()}', '{TODAY}', '{DateAdd(TODAY, 3)}', '{TestCaseName()}'];

/** Saral Recorder section ids; `data-testid="recorder-section-<id>"` is the stable selector. */
export type SectionId = keyof typeof SECTION_ICONS;

export function Section({
  id,
  title,
  children,
}: {
  id?: SectionId;
  title: string;
  children: ReactNode;
}) {
  return (
    <details
      open
      className="builder-section"
      data-testid={id ? `recorder-section-${id}` : undefined}
    >
      <summary>
        {id && <Icon name={SECTION_ICONS[id]} />}
        {title}
      </summary>
      <div className="builder-section-body">{children}</div>
    </details>
  );
}

export function Check({
  label,
  checked,
  onChange,
  title,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  /** Tooltip. */
  title?: string | undefined;
}) {
  return (
    <label className="check" title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{' '}
      {label}
    </label>
  );
}

/** Expression input: literal, `{Variable}` or `{Function()}`, with picklist suggestions. */
export function ValueEditor({
  label,
  value,
  options = [],
  multiline = false,
  error,
  placeholder = 'Literal, {Variable} or {Function()}',
  onChange,
}: {
  label: string;
  value: string;
  options?: string[];
  multiline?: boolean;
  error?: string | undefined;
  placeholder?: string | undefined;
  onChange: (v: string) => void;
}) {
  const listId = `values-${label.replace(/\W+/g, '-')}`;
  // Inline parse errors before save; a schema error from the form wins.
  const shown = error ?? expressionError(value) ?? undefined;
  return (
    <div className="value-editor">
      <label>
        {label}
        {multiline ? (
          <textarea
            rows={4}
            value={value}
            placeholder={placeholder}
            aria-invalid={!!shown || undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <ExpressionInput
            label={label}
            value={value}
            list={options.length ? listId : undefined}
            placeholder={placeholder}
            invalid={!!shown}
            onChange={onChange}
          />
        )}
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
        title="Insert a function at the end of the value"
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
      {shown && <FieldError text={shown} />}
    </div>
  );
}

export function FieldError({ text }: { text: string }) {
  return <span className="field-error">{text}</span>;
}
