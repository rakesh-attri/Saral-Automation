import { describe, expect, it } from 'vitest';
import {
  DraftFileSchema,
  StepSchema,
  TestCaseSchema,
  migrateLegacyStep,
  parseYaml,
  toYaml,
} from './index';

/** A test file as written before the vocabulary rename (old ids throughout). */
const legacyYaml = `id: t_old1
name: Legacy Lead
steps:
  - id: s_1
    type: ui.connect
    connection: AdminDev
  - id: s_2
    type: setValues
    values:
      - { name: a, expr: '1', scope: callable }
      - { name: b, expr: '2' }
  - id: s_3
    type: ui.onScreen
    connection: AdminDev
    page: { kind: sfRecord, object: Lead, mode: new }
    steps:
      - id: s_4
        type: group
        name: Fields
        steps:
          - id: s_5
            type: ui.onScreen
            connection: AdminDev
            page: { kind: sfRecord, object: Lead, mode: view }
      - id: s_6
        type: ui.action
        target: { kind: sfField, object: Lead, field: Status, section: null }
        interaction: setByIndex
        value: { type: index, expr: '1' }
        flags: { tabOff: true, pressEnter: false }
`;

describe('legacy id migration', () => {
  it('loads old ids as the current ones, including nested steps', () => {
    const t = parseYaml(legacyYaml, TestCaseSchema, 'old.test.yaml');
    const s3 = t.steps[2];
    expect(s3?.type).toBe('ui.pageContext');
    if (s3?.type !== 'ui.pageContext') throw new Error('unreachable');
    const group = s3.steps[0];
    if (group?.type !== 'group') throw new Error('expected group');
    expect(group.steps[0]?.type).toBe('ui.pageContext');
    const action = s3.steps[1];
    if (action?.type !== 'ui.action') throw new Error('expected ui.action');
    expect(action.interaction).toBe('selectByPosition');
    expect(action.flags).toMatchObject({ leaveField: true, pressEnter: false });
    expect(action.flags).not.toHaveProperty('tabOff');
    const sv = t.steps[1];
    if (sv?.type !== 'setValues') throw new Error('expected setValues');
    expect(sv.values.map((v) => v.scope)).toEqual(['reusable', 'test']);
  });

  it('rewrites the file to the new ids on save, and the result loads unchanged', () => {
    const saved = toYaml(parseYaml(legacyYaml, TestCaseSchema, 'old.test.yaml'), TestCaseSchema);
    for (const old of ['ui.onScreen', 'setByIndex', 'tabOff', 'callable'])
      expect(saved).not.toContain(old);
    expect(saved).toContain('type: ui.pageContext');
    expect(saved).toContain('interaction: selectByPosition');
    expect(saved).toContain('leaveField: true');
    expect(saved).toContain('scope: reusable');
    const again = parseYaml(saved, TestCaseSchema, 'new.test.yaml');
    expect(toYaml(again, TestCaseSchema)).toBe(saved);
  });

  it('migrates autosaved drafts through the test schema', () => {
    const draft = DraftFileSchema.parse({
      version: 1,
      relPath: 'tests/a.test.yaml',
      savedAt: '2026-12-01T00:00:00Z',
      baseHash: null,
      test: parseYaml(legacyYaml, TestCaseSchema, 'old.test.yaml'),
    });
    expect(TestCaseSchema.parse(draft.test).steps[2]?.type).toBe('ui.pageContext');
  });

  it('keeps the new flag when a file holds both spellings', () => {
    const s = StepSchema.parse({
      id: 's_1',
      type: 'ui.action',
      target: { kind: 'sfButton', name: 'Save' },
      interaction: 'click',
      flags: { tabOff: false, leaveField: true },
    });
    if (s.type !== 'ui.action') throw new Error('expected ui.action');
    expect(s.flags.leaveField).toBe(true);
  });

  it('does not mutate its input and leaves current or unknown values alone', () => {
    const raw = { id: 's_1', type: 'ui.onScreen', steps: [] };
    const out = migrateLegacyStep(raw);
    expect(raw.type).toBe('ui.onScreen');
    expect(out).toMatchObject({ type: 'ui.pageContext' });
    const current = { id: 's_2', type: 'ui.pageContext' };
    expect(migrateLegacyStep(current)).toBe(current);
    expect(migrateLegacyStep('x')).toBe('x');
    expect(StepSchema.safeParse({ id: 's_3', type: 'ui.magic' }).success).toBe(false);
  });
});
