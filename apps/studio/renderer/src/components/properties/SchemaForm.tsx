import { useState } from 'react';
import {
  emptyValue,
  pathKey,
  switchVariant,
  unionOption,
  type FormNode,
  type Path,
} from '@saral/steps/form';
import { Check, FieldError, ValueEditor } from '../sections/common';

/** Expression-valued text fields get the function picker. */
const EXPRESSION_KEYS = new Set([
  'expr',
  'actual',
  'expected',
  'recordId',
  'ids',
  'value',
  'condition',
  'message',
  'rows',
  'records',
  'leadId',
  'filter',
  'where',
  'row',
  'source',
]);

export interface SchemaFormProps {
  node: FormNode;
  value: unknown;
  /** Path of `value` inside the step (for errors and change events). */
  path?: Path;
  errors: Record<string, string>;
  /** A change at `path`; `undefined` removes an optional key. `field` names it for undo. */
  onChange: (path: Path, value: unknown, field: string) => void;
}

/** Renders a `FormNode` tree generated from a zod schema (`@saral/steps/form`). */
export function SchemaForm({ node, value, path = [], errors, onChange }: SchemaFormProps) {
  return (
    <FormField node={node} value={value} path={path} errors={errors} onChange={onChange} root />
  );
}

function FormField({
  node,
  value,
  path,
  errors,
  onChange,
  root = false,
}: SchemaFormProps & { path: Path; root?: boolean }) {
  const error = errors[pathKey(path)];
  const set = (v: unknown) => onChange(path, v, node.label);

  // Optional objects (and other non-scalar optionals) get an include switch.
  if (
    node.optional &&
    !root &&
    value === undefined &&
    (node.kind === 'object' ||
      node.kind === 'variant' ||
      node.kind === 'array' ||
      node.kind === 'record')
  )
    return (
      <Check
        label={`${node.label} (optional)`}
        checked={false}
        onChange={() => set(emptyValue(node))}
      />
    );

  switch (node.kind) {
    case 'literal':
      return null;
    case 'text': {
      const text = typeof value === 'string' ? value : '';
      const onText = (v: string) =>
        set(v === '' && node.optional ? undefined : v === '' && node.nullable ? null : v);
      if (EXPRESSION_KEYS.has(node.key) || node.multiline)
        return (
          <ValueEditor
            label={node.label}
            value={text}
            multiline={node.multiline}
            placeholder={node.placeholder}
            error={error}
            onChange={onText}
          />
        );
      return (
        <>
          <label>
            {node.label}
            <input
              value={text}
              placeholder={node.placeholder ?? (node.nullable ? 'default' : undefined)}
              aria-invalid={!!error || undefined}
              onChange={(e) => onText(e.target.value)}
            />
          </label>
          {error && <FieldError text={error} />}
        </>
      );
    }
    case 'number':
      return (
        <>
          <label>
            {node.label}
            <input
              type="number"
              min={node.min}
              step={node.int ? 1 : 'any'}
              value={typeof value === 'number' ? value : ''}
              aria-invalid={!!error || undefined}
              onChange={(e) =>
                set(
                  e.target.value === ''
                    ? node.optional
                      ? undefined
                      : value
                    : Number(e.target.value),
                )
              }
            />
          </label>
          {error && <FieldError text={error} />}
        </>
      );
    case 'boolean':
      return <Check label={node.label} checked={value === true} onChange={set} />;
    case 'enum':
      return (
        <>
          <label>
            {node.label}
            <select
              aria-label={node.label}
              value={typeof value === 'string' ? value : ''}
              onChange={(e) => set(e.target.value || (node.optional ? undefined : e.target.value))}
            >
              {(node.optional || value === undefined) && <option value="">—</option>}
              {node.options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          {error && <FieldError text={error} />}
        </>
      );
    case 'object': {
      const obj = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
      const body = node.fields.map((f) => (
        <FormField
          key={f.key}
          node={f}
          value={obj[f.key]}
          path={[...path, f.key]}
          errors={errors}
          onChange={onChange}
        />
      ));
      if (root) return <div className="schema-form">{body}</div>;
      return (
        <fieldset className="schema-group">
          <legend>
            {node.label}
            {node.optional && (
              <button type="button" className="link" onClick={() => set(undefined)}>
                Remove
              </button>
            )}
          </legend>
          {body}
          {error && <FieldError text={error} />}
        </fieldset>
      );
    }
    case 'variant': {
      const disc = (value as Record<string, unknown> | undefined)?.[node.discriminator];
      const current = node.variants.find((v) => v.value === disc) ?? node.variants[0];
      return (
        <fieldset className="schema-group">
          <legend>{node.label}</legend>
          <label>
            Kind
            <select
              aria-label={`${node.label} kind`}
              value={current?.value ?? ''}
              onChange={(e) => set(switchVariant(node, value, e.target.value))}
            >
              {node.variants.map((v) => (
                <option key={v.value}>{v.value}</option>
              ))}
            </select>
          </label>
          {current &&
            current.node.fields
              .filter((f) => f.key !== node.discriminator)
              .map((f) => (
                <FormField
                  key={`${current.value}.${f.key}`}
                  node={f}
                  value={(value as Record<string, unknown> | undefined)?.[f.key]}
                  path={[...path, f.key]}
                  errors={errors}
                  onChange={onChange}
                />
              ))}
          {error && <FieldError text={error} />}
        </fieldset>
      );
    }
    case 'union': {
      const i = unionOption(node, value);
      const opt = node.options[i];
      return (
        <div className="schema-union">
          <label>
            {node.label}
            <select
              aria-label={`${node.label} type`}
              value={i}
              onChange={(e) => {
                const o = node.options[Number(e.target.value)];
                if (o) set(emptyValue(o));
              }}
            >
              {node.options.map((o, j) => (
                <option key={j} value={j}>
                  {o.kind === 'literal' ? String(o.value) : o.kind}
                </option>
              ))}
            </select>
          </label>
          {opt && opt.kind !== 'literal' && (
            <FormField
              node={{ ...opt, label: `${node.label} value` }}
              value={value}
              path={path}
              errors={errors}
              onChange={onChange}
            />
          )}
        </div>
      );
    }
    case 'array': {
      const items = Array.isArray(value) ? value : [];
      return (
        <fieldset className="schema-group">
          <legend>{node.label}</legend>
          {items.map((it, i) => (
            <div key={i} className="schema-row" role="group" aria-label={`${node.label} ${i + 1}`}>
              <FormField
                node={{
                  ...node.item,
                  label: node.item.kind === 'object' ? '' : `${node.label} ${i + 1}`,
                }}
                value={it}
                path={[...path, i]}
                errors={errors}
                onChange={onChange}
                root={node.item.kind === 'object'}
              />
              <button
                type="button"
                aria-label={`Remove ${node.label} ${i + 1}`}
                disabled={items.length <= node.minItems}
                onClick={() => set(items.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </div>
          ))}
          <button type="button" onClick={() => set([...items, emptyValue(node.item)])}>
            Add {node.label.replace(/s$/, '').toLowerCase()}
          </button>
          {error && <FieldError text={error} />}
        </fieldset>
      );
    }
    case 'record':
      return (
        <RecordField node={node} value={value} path={path} errors={errors} onChange={onChange} />
      );
    case 'unsupported':
      return <p className="muted">{node.label}: edit as YAML</p>;
  }
}

/** Key/value rows (`sf.create` fields). Keys are renamed in place, keeping order. */
function RecordField({
  node,
  value,
  path,
  errors,
  onChange,
}: SchemaFormProps & { node: FormNode & { kind: 'record' }; path: Path }) {
  const obj = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const entries = Object.entries(obj);
  const [newKey, setNewKey] = useState('');
  const set = (entriesNext: [string, unknown][]) =>
    onChange(path, Object.fromEntries(entriesNext), node.label);
  return (
    <fieldset className="schema-group">
      <legend>{node.label}</legend>
      {entries.map(([k, v], i) => (
        <div key={i} className="schema-row" role="group" aria-label={`${node.label} ${k}`}>
          <input
            aria-label={`${node.label} name ${i + 1}`}
            value={k}
            onChange={(e) => set(entries.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))}
          />
          <input
            aria-label={`${k} value`}
            value={typeof v === 'string' ? v : ''}
            onChange={(e) => set(entries.map((x, j) => (j === i ? [x[0], e.target.value] : x)))}
          />
          <button
            type="button"
            aria-label={`Remove ${k}`}
            onClick={() => set(entries.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      <div className="schema-row">
        <input
          aria-label={`New ${node.label} name`}
          placeholder="Field API name"
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
        />
        <button
          type="button"
          disabled={!newKey.trim() || newKey.trim() in obj}
          onClick={() => {
            set([...entries, [newKey.trim(), emptyValue(node.value)]]);
            setNewKey('');
          }}
        >
          Add
        </button>
      </div>
      {errors[pathKey(path)] && <FieldError text={errors[pathKey(path)] ?? ''} />}
    </fieldset>
  );
}
