import { createContext, useContext, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { BUILTIN_FUNCTIONS, validateTemplate } from '@saral/engine/expr';

/** What content assist offers inside `{…}`: variables in scope and cached field names. */
export interface ExpressionScope {
  variables: readonly string[];
  /** Field API names of the step's object (Metadata Cache). */
  fields: readonly string[];
}

export const ExpressionContext = createContext<ExpressionScope>({ variables: [], fields: [] });

/** Keywords the evaluator knows besides functions. */
const KEYWORDS = ['TODAY', 'NOW', 'true', 'false'];

export interface Suggestion {
  /** Text inserted for the typed word. */
  insert: string;
  label: string;
  kind: 'variable' | 'function' | 'field' | 'keyword';
}

/**
 * Content assist: the word being typed inside an open `{` before `caret`, and the matching
 * variables, functions (`Date` → DateAdd, DateFormat, DateParse), keywords and fields. Outside
 * braces there is nothing to suggest.
 */
export function suggest(
  value: string,
  caret: number,
  scope: ExpressionScope,
): { from: number; items: Suggestion[] } | null {
  const before = value.slice(0, caret);
  const open = before.lastIndexOf('{');
  if (open < 0 || before.lastIndexOf('}') > open) return null;
  // Inside a string literal: no suggestions.
  if ((before.slice(open).match(/['"]/g)?.length ?? 0) % 2 === 1) return null;
  const word = /[A-Za-z_][\w]*$/.exec(before)?.[0] ?? '';
  const from = caret - word.length;
  const w = word.toLowerCase();
  const match = (s: string) => s.toLowerCase().startsWith(w);
  const items: Suggestion[] = [
    ...scope.variables
      .filter(match)
      .map((v) => ({ insert: v, label: v, kind: 'variable' as const })),
    ...Object.keys(BUILTIN_FUNCTIONS)
      .filter(match)
      .sort()
      .map((f) => ({ insert: `${f}(`, label: `${f}()`, kind: 'function' as const })),
    ...KEYWORDS.filter(match).map((k) => ({ insert: k, label: k, kind: 'keyword' as const })),
    ...scope.fields.filter(match).map((f) => ({ insert: f, label: f, kind: 'field' as const })),
  ];
  if (!word && items.length > 40) items.length = 40;
  return items.length ? { from, items } : null;
}

/** Parse error of a value template, or null when it parses. */
export function expressionError(value: string): string | null {
  try {
    validateTemplate(value);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Text input with content assist (↑ ↓ to pick, Enter or Tab to insert, Esc to close). */
export function ExpressionInput({
  value,
  onChange,
  placeholder,
  invalid,
  label,
  list,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string | undefined;
  invalid?: boolean;
  label: string;
  list?: string | undefined;
}) {
  const scope = useContext(ExpressionContext);
  const ref = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [closed, setClosed] = useState(false);
  const s = useMemo(
    () => (caret === null || closed ? null : suggest(value, caret, scope)),
    [value, caret, closed, scope],
  );
  const pick = (item: Suggestion) => {
    if (!s || caret === null) return;
    const next = value.slice(0, s.from) + item.insert + value.slice(caret);
    const at = s.from + item.insert.length;
    onChange(next);
    setCaret(at);
    setActive(0);
    requestAnimationFrame(() => ref.current?.setSelectionRange(at, at));
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!s) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = s.items.length;
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      const item = s.items[Math.min(active, s.items.length - 1)];
      if (item) {
        e.preventDefault();
        pick(item);
      }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setClosed(true);
    }
  };
  const listId = `assist-${label.replace(/\W+/g, '-')}`;
  return (
    <span className="expression-input">
      <input
        ref={ref}
        value={value}
        list={list}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-label={label}
        aria-autocomplete="list"
        aria-controls={s ? listId : undefined}
        onChange={(e) => {
          setClosed(false);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          onChange(e.target.value);
        }}
        onKeyDown={onKey}
        onClick={(e) => setCaret(e.currentTarget.selectionStart)}
        onBlur={() => setTimeout(() => setCaret(null), 150)}
      />
      {s && (
        <ul id={listId} role="listbox" aria-label={`Suggestions for ${label}`} className="assist">
          {s.items.map((it, i) => (
            <li
              key={`${it.kind}:${it.label}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(it);
              }}
            >
              {it.label} <span className="muted small">{it.kind}</span>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
