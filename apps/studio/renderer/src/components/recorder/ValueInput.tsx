import { useState } from 'react';
import type { ValueType } from '@saral/recorder';
import { ValueEditor } from '../sections/common';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A value that is not a plain literal for its input: a `{Variable}` or `{Function()}`. */
const isExpression = (v: string) => v.includes('{');

/** Whether the value fits the typed input (else the expression input is shown). */
export function fitsTypedInput(type: ValueType, value: string, options: string[]): boolean {
  if (isExpression(value)) return false;
  switch (type) {
    case 'picklist':
      return options.length > 0 && (value === '' || options.includes(value));
    case 'boolean':
      return value === '' || value === 'true' || value === 'false';
    case 'date':
      return value === '' || ISO_DATE.test(value);
    default:
      return true;
  }
}

/**
 * The step card's value, front and centre, with the input for the field's type: picklist list,
 * checkbox, date picker, lookup name, number or text. *Use a variable* switches to the
 * expression input (`{Variable}`, `{Function()}`); the value is stored as the same expression.
 */
export function ValueInput({
  label,
  type,
  value,
  options,
  error,
  onChange,
}: {
  label: string;
  type: ValueType;
  value: string;
  options: string[];
  error?: string | undefined;
  onChange: (v: string) => void;
}) {
  const typed = type === 'picklist' || type === 'boolean' || type === 'date';
  /** The user's choice of input; null = whichever fits the value (picklist values load late). */
  const [chosen, setExpr] = useState<boolean | null>(null);
  const expr = typed && (chosen ?? !fitsTypedInput(type, value, options));
  const toggle = typed && (
    <button
      type="button"
      className="link small"
      aria-pressed={expr}
      title={
        expr
          ? 'Pick the value from the list instead'
          : 'Type a {Variable} or {Function()} instead of a fixed value'
      }
      onClick={() => {
        if (expr && !fitsTypedInput(type, value, options)) onChange('');
        setExpr(!expr);
      }}
    >
      {expr ? 'Pick a value' : 'Use a variable'}
    </button>
  );

  if (!typed || expr)
    return (
      <div className="value-input">
        <ValueEditor
          label={label}
          value={value}
          options={options}
          error={error}
          placeholder={
            type === 'lookup'
              ? 'Record name, searched when the step runs'
              : type === 'number'
                ? 'Number or {Variable}'
                : 'Value, {Variable} or {Function()}'
          }
          onChange={onChange}
        />
        {type === 'lookup' && (
          <p className="hint">The step types this name and picks the matching record.</p>
        )}
        {toggle}
      </div>
    );

  return (
    <div className="value-input">
      {type === 'picklist' ? (
        <label>
          {label}
          <select
            aria-label={label}
            value={value}
            title="Picklist values from the Metadata Cache"
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">--None--</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      ) : type === 'boolean' ? (
        <label className="check toggle">
          <input
            type="checkbox"
            role="switch"
            aria-label={label}
            checked={value === 'true'}
            onChange={(e) => onChange(String(e.target.checked))}
          />{' '}
          {value === 'true' ? 'Checked' : 'Not checked'}
        </label>
      ) : (
        <div className="date-row">
          <label>
            {label}
            <input
              type="date"
              aria-label={label}
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="small"
            title="Use the date the test runs on: {TODAY}"
            onClick={() => {
              setExpr(true);
              onChange('{TODAY}');
            }}
          >
            Today
          </button>
        </div>
      )}
      {toggle}
    </div>
  );
}
