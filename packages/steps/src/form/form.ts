/**
 * Schema-driven forms: turns a step's zod schema into a `FormNode` tree the Studio properties panel
 * renders, plus immutable path helpers and validation mapped to field paths. Pure — no React, no
 * Node APIs — so the renderer, unit tests and e2e specs share it.
 */
import {
  AssertStepSchema,
  GroupStepSchema,
  SetValuesStepSchema,
  SleepStepSchema,
  UiDialogStepSchema,
  UiCloseTabsStepSchema,
  UiConsoleTabStepSchema,
  UiWindowStepSchema,
  UiCheckLayoutStepSchema,
  UiCaptureLayoutStepSchema,
  UiPageMessageStepSchema,
  WaitUntilStepSchema,
  SfCreateStepSchema,
  SfDeleteStepSchema,
  SfQueryStepSchema,
  UiActionStepSchema,
  UiConnectStepSchema,
  UiNavigateStepSchema,
  UiPageContextStepSchema,
  type StepType,
  IfStepSchema,
  ElseIfStepSchema,
  ElseStepSchema,
  ForEachStepSchema,
  WhileStepSchema,
  SwitchStepSchema,
  CaseStepSchema,
  DefaultCaseStepSchema,
  FinallyStepSchema,
  BreakStepSchema,
  FailStepSchema,
  CallTestStepSchema,
  SfReadStepSchema,
  SfUpdateStepSchema,
  SfApexExecuteStepSchema,
  SfBulkStepSchema,
  SfConvertLeadStepSchema,
  SfApprovalStepSchema,
  SfRegisterCleanupStepSchema,
  UiFillFieldsStepSchema,
  WriteExcelStepSchema,
  ReadFileStepSchema,
  ListCompareStepSchema,
  TestSettingsSchema,
} from '@saral/model';
import type { z } from 'zod';

export type Path = readonly (string | number)[];

interface Base {
  /** Object key (or array index as a string) this node sits under; '' for the root. */
  key: string;
  label: string;
  description?: string | undefined;
  /** `.optional()` somewhere on the way down: the key may be absent. */
  optional: boolean;
  /** `.nullable()`: an empty input stores `null`. */
  nullable: boolean;
  /** `.default()` / `.prefault()` value, when there is one. */
  default?: unknown;
}

export type FormNode =
  | (Base & { kind: 'text'; multiline: boolean; placeholder?: string | undefined })
  | (Base & { kind: 'number'; int: boolean; min?: number | undefined })
  | (Base & { kind: 'boolean' })
  | (Base & { kind: 'enum'; options: string[] })
  | (Base & { kind: 'literal'; value: unknown })
  | (Base & { kind: 'object'; fields: FormNode[] })
  | (Base & { kind: 'array'; item: FormNode; minItems: number })
  | (Base & { kind: 'record'; value: FormNode })
  | (Base & {
      kind: 'variant';
      discriminator: string;
      variants: { value: string; node: FormNode & { kind: 'object' } }[];
    })
  | (Base & { kind: 'union'; options: FormNode[] })
  | (Base & { kind: 'unsupported' });

export type FormNodeKind = FormNode['kind'];

/** Keys a step form never shows: identity, discriminator and children are edited elsewhere. */
export const HIDDEN_STEP_KEYS = new Set(['id', 'type', 'steps']);

const WORDS: Record<string, string> = {
  id: 'ID',
  ids: 'IDs',
  url: 'URL',
  soql: 'SOQL',
  expr: 'Expression',
  ms: '(ms)',
};

/** `timeoutMs` → "Timeout (ms)", `recordId` → "Record ID". */
export function humanize(key: string): string {
  const parts = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => WORDS[w.toLowerCase()] ?? w.toLowerCase());
  const text = parts.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface Meta {
  title?: string;
  description?: string;
  multiline?: boolean;
  placeholder?: string;
}

// The zod 4 runtime exposes its definition on `def`; we only read it, through this narrow view.
interface Def {
  type: string;
  innerType?: z.ZodType;
  /** `pipe` (preprocess): the schema after the transform. */
  out?: z.ZodType;
  defaultValue?: unknown;
  shape?: Record<string, z.ZodType>;
  entries?: Record<string, string>;
  values?: unknown[];
  element?: z.ZodType;
  valueType?: z.ZodType;
  options?: z.ZodType[];
  discriminator?: string;
  checks?: { _zod?: { def?: { check?: string; minimum?: number; value?: number } } }[];
  format?: string | null;
}
const defOf = (s: z.ZodType): Def => (s as unknown as { def: Def }).def;
const metaOf = (s: z.ZodType): Meta =>
  ((s as unknown as { meta?: () => Meta | undefined }).meta?.() ?? {}) as Meta;

/** Builds the form tree for a zod schema. Unknown zod kinds become `unsupported` (YAML only). */
export function formOf(
  schema: z.ZodType,
  key = '',
  hidden: ReadonlySet<string> = new Set(),
): FormNode {
  let s = schema;
  let optional = false;
  let nullable = false;
  let dflt: unknown;
  const meta: Meta = {};
  // Unwrap modifiers, collecting metadata from every layer (outer layers win).
  for (;;) {
    const m = metaOf(s);
    for (const [k, v] of Object.entries(m))
      if (!(k in meta)) (meta as Record<string, unknown>)[k] = v;
    const d = defOf(s);
    if (d.type === 'optional') optional = true;
    else if (d.type === 'nullable') nullable = true;
    else if (d.type === 'default' || d.type === 'prefault') {
      if (dflt === undefined) dflt = d.defaultValue;
    } else if (d.type === 'pipe' && d.out) {
      // Preprocessed schemas (legacy migration): the form edits the output shape.
      s = d.out;
      continue;
    } else break;
    if (!d.innerType) break;
    s = d.innerType;
  }
  const d = defOf(s);
  const base: Base = {
    key,
    label: meta.title ?? humanize(key),
    description: meta.description,
    optional,
    nullable,
    ...(dflt !== undefined ? { default: dflt } : {}),
  };
  switch (d.type) {
    case 'string':
      return {
        ...base,
        kind: 'text',
        multiline: meta.multiline === true,
        placeholder: meta.placeholder,
      };
    case 'number': {
      let min: number | undefined;
      let int = d.format === 'safeint' || d.format === 'int32';
      for (const c of d.checks ?? []) {
        const cd = c._zod?.def;
        if (cd?.check === 'greater_than' && typeof cd.value === 'number') min = cd.value;
        if (cd?.check === 'number_format') int = true;
      }
      return { ...base, kind: 'number', int, min };
    }
    case 'boolean':
      return { ...base, kind: 'boolean' };
    case 'enum':
      return { ...base, kind: 'enum', options: Object.values(d.entries ?? {}) };
    case 'literal':
      return { ...base, kind: 'literal', value: d.values?.[0] };
    case 'object': {
      const shape = d.shape ?? {};
      const fields = Object.keys(shape)
        .filter((k) => !hidden.has(k))
        .map((k) => formOf(shape[k] as z.ZodType, k));
      return { ...base, kind: 'object', fields };
    }
    case 'array': {
      let minItems = 0;
      for (const c of d.checks ?? []) {
        const cd = c._zod?.def;
        if (cd?.check === 'min_length' && typeof cd.minimum === 'number') minItems = cd.minimum;
      }
      return { ...base, kind: 'array', item: formOf(d.element as z.ZodType, ''), minItems };
    }
    case 'record':
      return { ...base, kind: 'record', value: formOf(d.valueType as z.ZodType, '') };
    case 'union': {
      const opts = (d.options ?? []).map((o) => formOf(o, key));
      if (d.discriminator) {
        const disc = d.discriminator;
        const variants = opts.flatMap((o) => {
          if (o.kind !== 'object') return [];
          const lit = o.fields.find((f) => f.key === disc);
          return lit?.kind === 'literal' ? [{ value: String(lit.value), node: o }] : [];
        });
        return { ...base, kind: 'variant', discriminator: disc, variants };
      }
      return { ...base, kind: 'union', options: opts };
    }
    default:
      return { ...base, kind: 'unsupported' };
  }
}

const clone = <T>(v: T): T => (v === undefined ? v : (structuredClone(v) as T));

/** A fresh value for a node: its default, else the simplest valid-shaped value. */
export function emptyValue(node: FormNode): unknown {
  if (node.default !== undefined) return clone(node.default);
  switch (node.kind) {
    case 'text':
      return '';
    case 'number':
      return node.min !== undefined ? node.min + (node.int ? 1 : 0) : 0;
    case 'boolean':
      return false;
    case 'enum':
      return node.options[0];
    case 'literal':
      return node.value;
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const f of node.fields) if (!f.optional) out[f.key] = emptyValue(f);
      return out;
    }
    case 'array':
      return Array.from({ length: node.minItems }, () => emptyValue(node.item));
    case 'record':
      return {};
    case 'variant': {
      const first = node.variants[0];
      return first ? emptyValue(first.node) : {};
    }
    case 'union': {
      const first = node.options[0];
      return first ? emptyValue(first) : undefined;
    }
    case 'unsupported':
      return undefined;
  }
}

/**
 * Switches a discriminated-union value to another variant: required fields get fresh values,
 * fields both variants share (e.g. `object`) keep theirs.
 */
export function switchVariant(
  node: FormNode & { kind: 'variant' },
  current: unknown,
  value: string,
): unknown {
  const v = node.variants.find((x) => x.value === value);
  if (!v) return current;
  const next = emptyValue(v.node) as Record<string, unknown>;
  const cur = (current && typeof current === 'object' ? current : {}) as Record<string, unknown>;
  for (const f of v.node.fields) {
    if (f.key === node.discriminator) continue;
    const old = cur[f.key];
    if (old !== undefined && f.kind !== 'literal') next[f.key] = clone(old);
  }
  next[node.discriminator] = value;
  return next;
}

/** Which variant a union value is in (by matching each option's kind). */
export function unionOption(node: FormNode & { kind: 'union' }, value: unknown): number {
  const i = node.options.findIndex((o) => {
    if (o.kind === 'literal') return o.value === value;
    if (o.kind === 'number') return typeof value === 'number';
    if (o.kind === 'text' || o.kind === 'enum') return typeof value === 'string';
    if (o.kind === 'boolean') return typeof value === 'boolean';
    return typeof value === 'object' && value !== null;
  });
  return Math.max(0, i);
}

export function getAt(value: unknown, path: Path): unknown {
  let cur = value;
  for (const k of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[k];
  }
  return cur;
}

/** Immutable set; creates objects/arrays on the way. `undefined` removes the key. */
export function setAt<T>(value: T, path: Path, next: unknown): T {
  if (path.length === 0) return next as T;
  const [head, ...rest] = path as [string | number, ...(string | number)[]];
  const cur = value as unknown;
  if (Array.isArray(cur) || (cur === undefined && typeof head === 'number')) {
    const arr = Array.isArray(cur) ? [...(cur as unknown[])] : [];
    const i = Number(head);
    if (rest.length === 0 && next === undefined) arr.splice(i, 1);
    else arr[i] = setAt(arr[i], rest, next);
    return arr as T;
  }
  const obj = { ...((cur && typeof cur === 'object' ? cur : {}) as Record<string, unknown>) };
  const k = String(head);
  const child = setAt(obj[k], rest, next);
  if (child === undefined) return omit(obj, k) as T;
  obj[k] = child;
  return obj as T;
}

/** A copy without one key (optional fields are removed, not set to undefined). */
export function omit<T extends object, K extends keyof T>(o: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)) as Omit<T, K>;
}

export const removeAt = <T>(value: T, path: Path): T => setAt(value, path, undefined);

export const pathKey = (path: Path): string => path.join('.');

/** Field errors by dotted path ('' for the whole value). */
export function validate(schema: z.ZodType, value: unknown): Record<string, string> {
  const r = schema.safeParse(value);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const k = issue.path.map(String).join('.');
    out[k] ??= issue.message;
  }
  return out;
}

/** Per-type schemas (the full step, including waits/options). */
export const STEP_SCHEMAS: Record<StepType, z.ZodType> = {
  'ui.pageContext': UiPageContextStepSchema as unknown as z.ZodType,
  group: GroupStepSchema as unknown as z.ZodType,
  'ui.action': UiActionStepSchema,
  'ui.connect': UiConnectStepSchema,
  'ui.navigate': UiNavigateStepSchema,
  'sf.create': SfCreateStepSchema,
  'sf.query': SfQueryStepSchema,
  'sf.delete': SfDeleteStepSchema,
  setValues: SetValuesStepSchema,
  assert: AssertStepSchema,
  sleep: SleepStepSchema,
  'ui.dialog': UiDialogStepSchema,
  waitUntil: WaitUntilStepSchema,
  'ui.pageMessage': UiPageMessageStepSchema,
  'ui.window': UiWindowStepSchema,
  'ui.checkLayout': UiCheckLayoutStepSchema,
  'ui.captureLayout': UiCaptureLayoutStepSchema,
  'ui.closeTabs': UiCloseTabsStepSchema,
  'ui.consoleTab': UiConsoleTabStepSchema,
  if: IfStepSchema as unknown as z.ZodType,
  elseIf: ElseIfStepSchema as unknown as z.ZodType,
  else: ElseStepSchema as unknown as z.ZodType,
  forEach: ForEachStepSchema as unknown as z.ZodType,
  while: WhileStepSchema as unknown as z.ZodType,
  switch: SwitchStepSchema as unknown as z.ZodType,
  case: CaseStepSchema as unknown as z.ZodType,
  defaultCase: DefaultCaseStepSchema as unknown as z.ZodType,
  finally: FinallyStepSchema as unknown as z.ZodType,
  break: BreakStepSchema,
  fail: FailStepSchema,
  callTest: CallTestStepSchema,
  'sf.read': SfReadStepSchema,
  'sf.update': SfUpdateStepSchema,
  'sf.apexExecute': SfApexExecuteStepSchema,
  'sf.bulk': SfBulkStepSchema,
  'sf.convertLead': SfConvertLeadStepSchema,
  'sf.approval': SfApprovalStepSchema,
  'sf.registerCleanup': SfRegisterCleanupStepSchema,
  'ui.fillFields': UiFillFieldsStepSchema,
  writeExcel: WriteExcelStepSchema,
  readFile: ReadFileStepSchema,
  listCompare: ListCompareStepSchema,
};

/** The form for one step type, without `id`, `type` and `steps`. */
export function stepForm(
  type: StepType,
  exclude: readonly string[] = [],
): FormNode & { kind: 'object' } {
  const node = formOf(STEP_SCHEMAS[type], '', new Set([...HIDDEN_STEP_KEYS, ...exclude]));
  if (node.kind !== 'object') throw new Error(`${type} schema is not an object`);
  return node;
}

/** Field errors for a whole step (validated against its own type's schema). */
export const validateStep = (type: StepType, step: unknown): Record<string, string> =>
  validate(STEP_SCHEMAS[type], step);

/** Test-level fields the Test settings form edits, in form order. */
export const TEST_SETTINGS_KEYS = [
  'description',
  'tags',
  'parameters',
  'onError',
  'reusable',
  'inputs',
  'outputs',
  'data',
  'setup',
  'teardown',
  'cleanup',
  // Edited in its own Evidence section (inherited values shown), not in the generic form.
  'evidence',
] as const;

/** The Test settings form (every test-level field except id, name and steps). */
export function testSettingsForm(): FormNode & { kind: 'object' } {
  const node = formOf(TestSettingsSchema, '', new Set(['evidence']));
  if (node.kind !== 'object') throw new Error('Test settings schema is not an object');
  return node;
}

/** The Test settings part of a test. */
export function settingsOf(test: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of TEST_SETTINGS_KEYS) if (test[k] !== undefined) out[k] = test[k];
  return out;
}

export const validateTestSettings = (value: unknown): Record<string, string> =>
  validate(TestSettingsSchema, value);

/** The node at a path inside an object form (array items and record values included). */
export function nodeAt(root: FormNode, path: Path): FormNode | null {
  let cur: FormNode | null = root;
  for (const k of path) {
    if (!cur) return null;
    if (cur.kind === 'object') cur = cur.fields.find((f) => f.key === String(k)) ?? null;
    else if (cur.kind === 'array') cur = cur.item;
    else if (cur.kind === 'record') cur = cur.value;
    else return null;
  }
  return cur;
}
