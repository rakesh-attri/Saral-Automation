import { describe, expect, it } from 'vitest';
import { STEP_TYPES, StepSchema, defaultStep, type Step } from '@saral/model';
import {
  emptyValue,
  getAt,
  humanize,
  nodeAt,
  removeAt,
  setAt,
  stepForm,
  switchVariant,
  unionOption,
  validateStep,
  settingsOf,
  testSettingsForm,
  validateTestSettings,
  TEST_SETTINGS_KEYS,
  type FormNode,
} from './form';

/** Non-null or fail (the lint rules forbid `!`). */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing value');
  return v;
}

const kinds = (n: FormNode): string[] => {
  switch (n.kind) {
    case 'object':
      return [n.kind, ...n.fields.flatMap(kinds)];
    case 'array':
      return [n.kind, ...kinds(n.item)];
    case 'record':
      return [n.kind, ...kinds(n.value)];
    case 'variant':
      return [n.kind, ...n.variants.flatMap((v) => kinds(v.node))];
    case 'union':
      return [n.kind, ...n.options.flatMap(kinds)];
    default:
      return [n.kind];
  }
};

describe('formOf', () => {
  it('builds a form for every step type with no unsupported fields', () => {
    for (const type of STEP_TYPES) {
      const form = stepForm(type);
      expect(form.fields.map((f) => f.key)).not.toContain('id');
      expect(form.fields.map((f) => f.key)).not.toContain('steps');
      expect(kinds(form)).not.toContain('unsupported');
    }
  });

  it('reads labels, optionality, defaults and constraints from the schema', () => {
    const sv = stepForm('setValues');
    const values = must(nodeAt(sv, ['values']));
    expect(values).toMatchObject({ kind: 'array', minItems: 1 });
    expect(nodeAt(sv, ['values', 0, 'expr'])).toMatchObject({ kind: 'text', label: 'Value' });
    expect(nodeAt(sv, ['values', 0, 'scope'])).toMatchObject({
      kind: 'enum',
      default: 'test',
      options: ['test', 'reusable', 'plan', 'env', 'group', 'step', 'folder', 'run'],
    });
    const q = stepForm('sf.query');
    expect(nodeAt(q, ['soql'])).toMatchObject({ kind: 'text', label: 'SOQL', multiline: true });
    expect(nodeAt(q, ['waits', 'timeoutMs'])).toMatchObject({
      kind: 'number',
      label: 'Timeout (ms)',
      int: true,
    });
    expect(nodeAt(q, ['options', 'retries'])).toMatchObject({ kind: 'union', label: 'Retries' });
    expect(nodeAt(q, ['options', 'description'])).toMatchObject({ optional: true });
    const a = stepForm('ui.action');
    expect(nodeAt(a, ['target'])).toMatchObject({ kind: 'variant', discriminator: 'kind' });
    expect(nodeAt(a, ['value'])).toMatchObject({ kind: 'object', optional: true });
    const c = stepForm('sf.create');
    expect(nodeAt(c, ['fields'])).toMatchObject({ kind: 'record' });
    const n = stepForm('ui.navigate');
    const to = must(nodeAt(n, ['to']));
    expect(to.kind === 'variant' && to.variants.map((v) => v.value)).toEqual([
      'app',
      'objectHome',
      'list',
      'new',
      'record',
      'url',
      'refresh',
      'back',
      'forward',
    ]);
    expect(stepForm('ui.pageContext').fields.map((f) => f.key)).toEqual([
      'label',
      'connection',
      'page',
      'navigate',
      'disabled',
    ]);
    expect(stepForm('ui.action', ['waits', 'options']).fields.map((f) => f.key)).not.toContain(
      'waits',
    );
  });

  it('humanizes keys', () => {
    expect(humanize('timeoutMs')).toBe('Timeout (ms)');
    expect(humanize('recordId')).toBe('Record ID');
    expect(humanize('continueOnFail')).toBe('Continue on fail');
  });
});

describe('values and validation', () => {
  it('edits a palette step through paths and validates it', () => {
    let step: Step = defaultStep('setValues', { id: 's_n1', connection: 'A', page: null });
    step = setAt(step, ['values', 0, 'name'], 'companyName');
    step = setAt(step, ['values', 0, 'expr'], 'Saral {UniqueId()}');
    expect(validateStep('setValues', step)).toEqual({});
    expect(StepSchema.parse(step)).toMatchObject({
      values: [{ name: 'companyName', expr: 'Saral {UniqueId()}', scope: 'test' }],
    });
    const bad = setAt(step, ['values', 0, 'name'], '1bad');
    expect(validateStep('setValues', bad)).toEqual({
      'values.0.name': 'Variable names are letters, digits and _',
    });
    expect(Object.keys(validateStep('setValues', setAt(step, ['values'], [])))).toEqual(['values']);
  });

  it('setAt / removeAt never mutate and drop removed keys', () => {
    const v = { a: { b: [1, 2, 3] }, c: 'x' };
    const w = setAt(v, ['a', 'b', 1], 9);
    expect(v.a.b).toEqual([1, 2, 3]);
    expect(getAt(w, ['a', 'b', 1])).toBe(9);
    expect(removeAt(w, ['a', 'b', 0])).toEqual({ a: { b: [9, 3] }, c: 'x' });
    expect(removeAt(v, ['c'])).toEqual({ a: { b: [1, 2, 3] } });
    expect(setAt({}, ['x', 'y'], 1)).toEqual({ x: { y: 1 } });
  });

  it('switches variants keeping shared fields and filling required ones', () => {
    const n = stepForm('ui.navigate');
    const to = must(nodeAt(n, ['to']));
    if (to.kind !== 'variant') throw new Error('variant expected');
    const list = switchVariant(to, { kind: 'objectHome', object: 'Lead' }, 'list');
    expect(list).toEqual({ kind: 'list', object: 'Lead' });
    expect(switchVariant(to, list, 'record')).toEqual({
      kind: 'record',
      object: 'Lead',
      recordId: '',
      mode: 'view',
    });
    expect(switchVariant(to, list, 'url')).toEqual({ kind: 'url', url: '' });
  });

  it('empty values and union options', () => {
    const q = stepForm('sf.query');
    const retries = must(nodeAt(q, ['options', 'retries']));
    if (retries.kind !== 'union') throw new Error('union expected');
    expect(unionOption(retries, 'inherit')).toBe(0);
    expect(unionOption(retries, 2)).toBe(1);
    expect(emptyValue(must(nodeAt(q, ['waits'])))).toMatchObject({ before: 'none' });
    expect(emptyValue(stepForm('setValues'))).toMatchObject({
      values: [{ name: '', expr: '', scope: 'test' }],
    });
  });

  it('builds the Test settings form with no unsupported fields', () => {
    const node = testSettingsForm();
    const bad: string[] = [];
    const walk = (n: FormNode, path: string) => {
      if (n.kind === 'unsupported') bad.push(path);
      if (n.kind === 'object') for (const f of n.fields) walk(f, `${path}.${f.key}`);
      if (n.kind === 'array') walk(n.item, `${path}[]`);
      if (n.kind === 'record') walk(n.value, `${path}{}`);
      if (n.kind === 'variant') for (const o of n.variants) walk(o.node, `${path}|`);
      if (n.kind === 'union') for (const o of n.options) walk(o, `${path}|`);
    };
    walk(node, 'test');
    expect(bad).toEqual([]);
    // Evidence has its own section (inherited values shown), not the generic form (M12a-6).
    expect(node.fields.map((f) => f.key)).toEqual(
      TEST_SETTINGS_KEYS.filter((k) => k !== 'evidence'),
    );
    expect(validateTestSettings({ data: { file: 'x.csv' } })).toHaveProperty('data.file');
    expect(settingsOf({ id: 't_1', name: 'x', steps: [], cleanup: 'off' })).toEqual({
      cleanup: 'off',
    });
  });
});
