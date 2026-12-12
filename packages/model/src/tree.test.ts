import { describe, expect, it } from 'vitest';
import { TestDocument } from './doc';
import type { SetValuesStep, Step } from './schemas/step';
import { StepSchema } from './schemas/step';
import { TestCaseSchema, type TestCase } from './schemas/testCase';
import {
  applyOp,
  canMove,
  contextAt,
  defaultStep,
  flatten,
  isDisabled,
  topLevelSelection,
  type TreeOp,
} from './tree';

const lead = { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null } as const;
const act = (id: string): Step =>
  StepSchema.parse({
    id,
    type: 'ui.action',
    target: { kind: 'sfButton', name: 'Save' },
    interaction: 'click',
  });
/** Non-null or fail (the lint rules forbid `!`). */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing value');
  return v;
}
const sv = (id: string): Step => ({
  id,
  type: 'setValues',
  values: [{ name: 'v', expr: '1', scope: 'test' }],
  waits: { before: 'none', after: 'none', timeoutMs: 30000, pollMs: 100, waitForRefresh: false },
  options: {
    screenshot: 'onFailure',
    continueOnFail: false,
    retries: 'inherit',
    disabled: false,
    scrollIntoView: true,
    highlight: false,
  },
});

/** c1, o1[a1, a2, a3], v1, v2 */
const base = (): TestCase => ({
  id: 't_x',
  name: 'x',
  tags: [],
  steps: [
    { id: 's_c1', type: 'ui.connect', connection: 'A' } as Step,
    {
      id: 's_o1',
      type: 'ui.pageContext',
      connection: 'A',
      page: lead,
      steps: [act('s_a1'), act('s_a2'), act('s_a3')],
    },
    sv('s_v1'),
    sv('s_v2'),
  ],
});
const ids = (steps: Step[]): unknown[] =>
  steps.map((s) => ('steps' in s ? { [s.id]: ids(s.steps) } : s.id));
const run = (op: TreeOp, t = base()) => applyOp(t, op, () => 0.5);

describe('topLevelSelection', () => {
  it('keeps document order and drops children of selected containers', () => {
    expect(topLevelSelection(base(), ['s_v1', 's_a2', 's_o1', 's_nope'])).toEqual(['s_o1', 's_v1']);
  });
});

describe('move', () => {
  it('reorders inside a container', () => {
    const r = run({ kind: 'move', ids: ['s_a3'], to: { refId: 's_a1', position: 'before' } });
    expect(ids(r.test.steps)).toEqual(['s_c1', { s_o1: ['s_a3', 's_a1', 's_a2'] }, 's_v1', 's_v2']);
    expect(r.label).toBe('Move 1 step');
    expect(r.selection).toEqual(['s_a3']);
  });
  it('moves several steps keeping their order', () => {
    const r = run({
      kind: 'move',
      ids: ['s_v2', 's_c1'],
      to: { refId: 's_o1', position: 'after' },
    });
    expect(ids(r.test.steps)).toEqual([{ s_o1: ['s_a1', 's_a2', 's_a3'] }, 's_c1', 's_v2', 's_v1']);
  });
  it('anchors on a staying sibling when the reference is selected too', () => {
    const r = run({
      kind: 'move',
      ids: ['s_a1', 's_a2'],
      to: { refId: 's_a2', position: 'after' },
    });
    expect(r.test).toBe(r.test);
    expect(ids(r.test.steps)[1]).toEqual({ s_o1: ['s_a1', 's_a2', 's_a3'] });
  });
  it('is a no-op when dropped in place', () => {
    const t = base();
    const r = applyOp(t, { kind: 'move', ids: ['s_a2'], to: { refId: 's_a1', position: 'after' } });
    expect(r.test).toBe(t);
  });
  it('moves into a container', () => {
    const t = run({ kind: 'group', ids: ['s_v1'] }).test;
    const g = must(t.steps[2]).id;
    const r = applyOp(t, { kind: 'move', ids: ['s_v2'], to: { refId: g, position: 'inside' } });
    expect(ids(r.test.steps)[2]).toEqual({ [g]: ['s_v1', 's_v2'] });
  });
  it('enforces placement rules', () => {
    const t = base();
    expect(canMove(t, ['s_a1'], { refId: 's_v1', position: 'after' })).toMatch(/Page Context/);
    expect(canMove(t, ['s_c1'], { refId: 's_a1', position: 'after' })).toMatch(/cannot go inside/);
    expect(canMove(t, ['s_o1'], { refId: 's_a1', position: 'before' })).toMatch(/inside itself/);
    expect(canMove(t, ['s_v1'], { refId: 's_a1', position: 'inside' })).toMatch(
      /inside a container step/,
    );
    expect(canMove(t, ['s_v1'], { refId: 's_a1', position: 'after' })).toBeNull();
    expect(() =>
      applyOp(t, { kind: 'move', ids: ['s_a1'], to: { refId: null, position: 'inside' } }),
    ).toThrow(/Page Context/);
  });
});

describe('group / ungroup', () => {
  it('groups siblings at the first index and round-trips', () => {
    const g = run({ kind: 'group', ids: ['s_a3', 's_a1'] });
    const gid = must(g.selection[0]);
    expect(ids(g.test.steps)[1]).toEqual({ s_o1: [{ [gid]: ['s_a1', 's_a3'] }, 's_a2'] });
    expect(g.label).toBe('Group 2 steps');
    const u = applyOp(g.test, { kind: 'ungroup', id: gid });
    expect(ids(u.test.steps)[1]).toEqual({ s_o1: ['s_a1', 's_a3', 's_a2'] });
    expect(u.selection).toEqual(['s_a1', 's_a3']);
  });
  it('refuses steps from different levels', () => {
    expect(() => run({ kind: 'group', ids: ['s_a1', 's_v1'] })).toThrow(/same level/);
  });
  it('only ungroups groups', () => {
    expect(() => run({ kind: 'ungroup', id: 's_o1' })).toThrow(/groups/);
  });
});

describe('clone', () => {
  it('copies a run of siblings after the last one with fresh ids', () => {
    let n = 0;
    const r = applyOp(base(), { kind: 'clone', ids: ['s_a1', 's_a2'] }, () => (n++ % 97) / 97);
    const o = r.test.steps[1] as { steps: Step[] };
    expect(o.steps.map((s) => s.id).slice(0, 2)).toEqual(['s_a1', 's_a2']);
    expect(o.steps.map((s) => s.id)[4]).toBe('s_a3');
    expect(r.selection).toEqual([must(o.steps[2]).id, must(o.steps[3]).id]);
    expect(TestCaseSchema.safeParse(r.test).success).toBe(true);
  });
  it('re-ids nested steps of a cloned container', () => {
    let n = 0;
    const r = applyOp(base(), { kind: 'clone', ids: ['s_o1'] }, () => (n++ % 89) / 89);
    const all = flatten(r.test.steps).map((s) => s.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(11);
  });
});

describe('disable / delete / rename', () => {
  it('disables leaves and containers and enables them back', () => {
    const r = run({ kind: 'setDisabled', ids: ['s_a1', 's_o1'], disabled: true });
    const all = flatten(r.test.steps);
    expect(all.filter(isDisabled).map((s) => s.id)).toEqual(['s_o1', 's_a1']);
    expect(r.label).toBe('Disable 2 steps');
    expect(TestCaseSchema.safeParse(r.test).success).toBe(true);
    const e = applyOp(r.test, { kind: 'setDisabled', ids: ['s_o1'], disabled: false });
    expect('disabled' in must(e.test.steps[1])).toBe(false);
  });
  it('deletes and selects a neighbour', () => {
    const r = run({ kind: 'delete', ids: ['s_a2', 's_a1'] });
    expect(ids(r.test.steps)[1]).toEqual({ s_o1: ['s_a3'] });
    expect(r.selection).toEqual(['s_a3']);
  });
  it('renames groups by name and other steps by label', () => {
    const g = run({ kind: 'group', ids: ['s_v1'] });
    const gid = must(g.selection[0]);
    const r = applyOp(g.test, { kind: 'rename', id: gid, name: ' Setup ' });
    expect((r.test.steps[2] as { name: string }).name).toBe('Setup');
    const l = applyOp(base(), { kind: 'rename', id: 's_v1', name: 'Init' });
    expect(must(l.test.steps[2]).label).toBe('Init');
    expect(
      must(applyOp(l.test, { kind: 'rename', id: 's_v1', name: '' }).test.steps[2]).label,
    ).toBe(undefined);
  });
});

describe('insert / replace / defaults', () => {
  it('inserts a palette default with context from the insertion point', () => {
    const t = base();
    const to = { refId: 's_a1', position: 'after' } as const;
    const ctx = contextAt(t, to);
    expect(ctx).toEqual({ connection: 'A', page: lead });
    const step = defaultStep('ui.action', { id: 's_new', ...ctx });
    const r = applyOp(t, { kind: 'insert', step, to });
    expect(ids(r.test.steps)[1]).toEqual({ s_o1: ['s_a1', 's_new', 's_a2', 's_a3'] });
    expect(r.label).toBe('Add UI Action');
  });
  it('re-ids an inserted step whose id clashes', () => {
    const r = applyOp(
      base(),
      { kind: 'insert', step: sv('s_v1'), to: { refId: null, position: 'inside' } },
      () => 0.25,
    );
    expect(r.selection[0]).not.toBe('s_v1');
    expect(r.test.steps).toHaveLength(5);
  });
  it('rejects a palette step that breaks placement', () => {
    const nav = defaultStep('ui.navigate', { id: 's_n', connection: 'A' });
    expect(() =>
      run({ kind: 'insert', step: nav, to: { refId: 's_o1', position: 'inside' } }),
    ).toThrow(/cannot go inside/);
  });
  it('every step type has a valid default', () => {
    for (const type of [
      'group',
      'ui.pageContext',
      'ui.action',
      'ui.connect',
      'ui.navigate',
      'sf.create',
      'sf.query',
      'sf.delete',
      'setValues',
      'assert',
    ] as const)
      expect(defaultStep(type, { id: 's_d', connection: 'A' }).type).toBe(type);
  });
  it('replaces a step keeping its id and validates the test', () => {
    const r = run({ kind: 'replace', id: 's_v1', step: { ...sv('s_zz'), label: 'X' } });
    expect(r.test.steps[2]).toMatchObject({ id: 's_v1', label: 'X' });
    const dup = { id: 's_g', type: 'group', name: 'G', steps: [sv('s_v2')] } as Step;
    expect(() => run({ kind: 'replace', id: 's_v1', step: dup })).toThrow(/Duplicate/);
  });
});

describe('TestDocument', () => {
  it('logs edits, undoes and redoes them, and tracks dirty', () => {
    const doc = new TestDocument(base());
    expect(doc.state()).toEqual({ dirty: false, canUndo: false, canRedo: false });
    doc.applyOp({ kind: 'move', ids: ['s_a3'], to: { refId: 's_a1', position: 'before' } });
    doc.applyOp({ kind: 'setDisabled', ids: ['s_v1'], disabled: true });
    expect(doc.state()).toMatchObject({ dirty: true, undoLabel: 'Disable 1 step' });
    expect(doc.undo()?.label).toBe('Disable 1 step');
    expect(isDisabled(must(doc.test.steps[2]))).toBe(false);
    expect(doc.state()).toMatchObject({ redoLabel: 'Disable 1 step', undoLabel: 'Move 1 step' });
    doc.redo();
    expect(isDisabled(must(doc.test.steps[2]))).toBe(true);
    doc.markSaved();
    expect(doc.dirty).toBe(false);
    doc.undo();
    expect(doc.dirty).toBe(true);
    doc.redo();
    expect(doc.dirty).toBe(false);
  });
  it('a new edit clears redo; no-op edits are not logged; log is capped', () => {
    const doc = new TestDocument(base(), 2);
    doc.applyOp({ kind: 'delete', ids: ['s_v2'] });
    doc.undo();
    doc.apply('Builder add', (t) => ({ test: { ...t, name: 'y' } }));
    expect(doc.state().canRedo).toBe(false);
    doc.applyOp({ kind: 'move', ids: ['s_a2'], to: { refId: 's_a1', position: 'after' } });
    expect(doc.state().undoLabel).toBe('Builder add');
    doc.applyOp({ kind: 'delete', ids: ['s_v1'] });
    doc.applyOp({ kind: 'delete', ids: ['s_v2'] });
    doc.undo();
    doc.undo();
    expect(doc.undo()).toBeNull();
  });
  it('coalesces consecutive form edits of the same field into one undo entry', () => {
    const doc = new TestDocument(base());
    const edit = (expr: string, coalesce = 's_v1:values.0.expr') => {
      const step = {
        ...(sv('s_v1') as SetValuesStep),
        values: [{ name: 'v', expr, scope: 'test' as const }],
      };
      doc.applyOp({ kind: 'replace', id: 's_v1', step, coalesce, field: 'Value' });
    };
    edit('1a');
    edit('1ab');
    edit('1abc');
    expect(doc.state().undoLabel).toBe('Edit Set Values · Value');
    edit('x', 's_v1:values.0.name');
    doc.undo();
    expect(JSON.stringify(doc.test.steps[2])).toContain('1abc');
    doc.undo();
    expect(JSON.stringify(doc.test.steps[2])).toContain('"expr":"1"');
    expect(doc.state().canUndo).toBe(false);
    // Never merged across a save.
    edit('2');
    doc.markSaved();
    edit('23');
    doc.undo();
    expect(doc.dirty).toBe(false);
  });
});
