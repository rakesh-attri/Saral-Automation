import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_DEFAULTS,
  EvidenceSchema,
  ProjectSchema,
  StepSchema,
  TestCaseSchema,
  TestPlanSchema,
  cleanEvidence,
  evidenceValues,
  parseYaml,
  resolveEvidence,
  toYaml,
} from './index';

describe('Evidence (M12a-6)', () => {
  it('defaults: screenshots on failure, viewport, video off, trace on failure', () => {
    const r = resolveEvidence({});
    expect(evidenceValues(r)).toEqual(EVIDENCE_DEFAULTS);
    expect(r.video.source).toBe('default');
  });

  it('nearest setting wins: run > test > plan > project', () => {
    const project = { video: 'always', trace: 'off', screenshots: 'never' } as const;
    const plan = { video: 'onFailure', trace: 'always' } as const;
    const test = { video: 'off' } as const;
    let r = resolveEvidence({ project, plan, test });
    expect(r.video).toEqual({ value: 'off', source: 'test' });
    expect(r.trace).toEqual({ value: 'always', source: 'plan' });
    expect(r.screenshots).toEqual({ value: 'never', source: 'project' });
    expect(r.screenshotArea).toEqual({ value: 'viewport', source: 'default' });
    r = resolveEvidence({ project, plan, test, run: { video: 'always' } });
    expect(r.video).toEqual({ value: 'always', source: 'run' });
  });

  it('is accepted on tests, plans and the project; unknown keys are refused', () => {
    const evidence = { screenshots: 'always', screenshotArea: 'fullPage', video: 'onFailure' };
    expect(TestCaseSchema.parse({ id: 't_1', name: 'T', evidence }).evidence?.video).toBe(
      'onFailure',
    );
    expect(
      TestPlanSchema.parse({ name: 'P', include: ['tests'], evidence }).evidence?.screenshots,
    ).toBe('always');
    expect(ProjectSchema.parse({ name: 'X', version: 1, evidence }).evidence?.screenshotArea).toBe(
      'fullPage',
    );
    expect(EvidenceSchema.safeParse({ video: 'sometimes' }).success).toBe(false);
    expect(EvidenceSchema.safeParse({ audio: 'off' }).success).toBe(false);
  });

  it('round-trips through YAML', () => {
    const t = TestCaseSchema.parse({ id: 't_1', name: 'T', evidence: { trace: 'always' } });
    const back = parseYaml(toYaml(t, TestCaseSchema), TestCaseSchema, 'x.test.yaml');
    expect(back.evidence).toEqual({ trace: 'always' });
  });

  it('cleanEvidence drops unset fields and empty blocks', () => {
    expect(cleanEvidence({ video: undefined })).toBeUndefined();
    expect(cleanEvidence({ video: 'off', trace: undefined })).toEqual({ video: 'off' });
  });

  it('a step screenshot defaults to inherit; the old onFailure default is read as inherit', () => {
    const fresh = StepSchema.parse({ id: 's_1', type: 'ui.connect', connection: 'C', options: {} });
    expect((fresh as { options: { screenshot: string } }).options.screenshot).toBe('inherit');
    const old = StepSchema.parse({
      id: 's_2',
      type: 'ui.connect',
      connection: 'C',
      options: { screenshot: 'onFailure' },
    });
    expect((old as { options: { screenshot: string } }).options.screenshot).toBe('inherit');
    const always = StepSchema.parse({
      id: 's_3',
      type: 'ui.connect',
      connection: 'C',
      options: { screenshot: 'always' },
    });
    expect((always as { options: { screenshot: string } }).options.screenshot).toBe('always');
  });
});
