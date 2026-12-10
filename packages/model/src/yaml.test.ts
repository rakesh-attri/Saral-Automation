import { describe, expect, it } from 'vitest';
import { ModelValidationError, TestCaseSchema, parseYaml, toYaml } from './index';

const bad = `id: t_1
name: Broken
steps:
  - id: s_1
    type: ui.pageContext
    connection: A
    page:
      kind: sfRecord
      mode: sideways
`;

function catchErr(fn: () => unknown): ModelValidationError {
  try {
    fn();
  } catch (e) {
    if (e instanceof ModelValidationError) return e;
  }
  throw new Error('expected ModelValidationError');
}

describe('yaml', () => {
  it('reports file and line for schema errors', () => {
    const err = catchErr(() => parseYaml(bad, TestCaseSchema, 'tests/broken.test.yaml'));
    expect(err.file).toBe('tests/broken.test.yaml');
    expect(err.issues[0]).toMatchObject({ path: 'steps.0.page.mode', line: 9, column: 13 });
    expect(err.message).toMatch(/^tests\/broken\.test\.yaml:9:13 steps\.0\.page\.mode:/);
  });

  it('points missing keys at their parent', () => {
    const err = catchErr(() => parseYaml('id: t_1\nsteps: []\n', TestCaseSchema, 'a.test.yaml'));
    expect(err.issues[0]).toMatchObject({ path: 'name', line: 1 });
  });

  it('reports syntax errors with line', () => {
    const err = catchErr(() => parseYaml('id: t_1\nname: [unclosed\n', TestCaseSchema, 'x.yaml'));
    expect(err.issues[0]?.line).toBeGreaterThan(0);
  });

  it('round-trips', () => {
    const t = parseYaml('id: t_1\nname: X\nsteps: []\n', TestCaseSchema, 'x');
    expect(parseYaml(toYaml(t, TestCaseSchema), TestCaseSchema, 'x')).toEqual(t);
  });

  it('refuses to serialize invalid values', () => {
    expect(() => toYaml({ id: 'nope', name: '' } as never, TestCaseSchema)).toThrow(
      ModelValidationError,
    );
  });
});
