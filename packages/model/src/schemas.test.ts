import { describe, expect, it } from 'vitest';
import {
  ConnectionSchema,
  ProjectSchema,
  StepSchema,
  TestCaseSchema,
  TestPlanSchema,
  EnvironmentSchema,
  kindOf,
} from './index';

const action = {
  id: 's_1',
  type: 'ui.action',
  target: { kind: 'sfField', object: 'Lead', field: 'Status' },
  interaction: 'set',
  value: { type: 'text', expr: 'New' },
};

describe('schemas', () => {
  it('fills step defaults', () => {
    const s = StepSchema.parse(action);
    expect(s).toMatchObject({
      flags: { tabOff: false },
      waits: { before: 'auto', timeoutMs: 30000 },
      options: { retries: 'inherit' },
      target: { section: null },
    });
  });

  it('parses nested onScreen trees', () => {
    const s = StepSchema.parse({
      id: 's_0',
      type: 'ui.onScreen',
      connection: 'A',
      page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
      steps: [action],
    });
    expect(s.type === 'ui.onScreen' && s.steps).toHaveLength(1);
  });

  it('rejects raw selectors on Salesforce field targets', () => {
    expect(
      StepSchema.safeParse({ ...action, target: { ...action.target, xpath: '//input' } }).success,
    ).toBe(false);
  });

  it('rejects unknown step types and bad ids', () => {
    expect(StepSchema.safeParse({ ...action, type: 'ui.magic' }).success).toBe(false);
    expect(StepSchema.safeParse({ ...action, id: 'bad id' }).success).toBe(false);
  });

  it('rejects duplicate step ids', () => {
    const r = TestCaseSchema.safeParse({ id: 't_1', name: 'x', steps: [action, action] });
    expect(r.success).toBe(false);
  });

  it('rejects secrets in connections', () => {
    const ok = { name: 'A', auth: 'oauthWeb', clientId: 'CID' };
    expect(ConnectionSchema.safeParse(ok).success).toBe(true);
    expect(ConnectionSchema.safeParse({ ...ok, clientSecret: 'hunter2' }).success).toBe(false);
    expect(ConnectionSchema.safeParse({ name: 'P', auth: 'password', username: 'u' }).success).toBe(
      false,
    );
    expect(
      ConnectionSchema.safeParse({ name: 'C', auth: 'sfCli', alias: 'dev; rm -rf' }).success,
    ).toBe(false);
    expect(
      ConnectionSchema.safeParse({ name: 'C', auth: 'oauthClientCredentials', clientId: 'x' })
        .success,
    ).toBe(false);
    expect(
      ConnectionSchema.safeParse({
        name: 'J',
        auth: 'oauthJwt',
        clientId: 'c',
        username: 'u',
        certPath: 'k.pem',
        privateKey: 'x',
      }).success,
    ).toBe(false);
  });

  it('validates project, environment and plan', () => {
    expect(ProjectSchema.parse({ name: 'P', version: 1 }).browser.name).toBe('chromium');
    expect(EnvironmentSchema.parse({ name: 'dev' }).variables).toEqual({});
    expect(TestPlanSchema.parse({ name: 'p', include: ['tests/**'] }).workers).toBe(1);
    expect(TestPlanSchema.safeParse({ name: 'p', include: [] }).success).toBe(false);
  });

  it('classifies files', () => {
    expect(kindOf('saral.project.yaml')).toBe('project');
    expect(kindOf('tests/lead/a.test.yaml')).toBe('test');
    expect(kindOf('plans/x.plan.yaml')).toBe('plan');
    expect(kindOf('pageobjects/a/b.po.ts')).toBe('pageObject');
    expect(kindOf('README.md')).toBeNull();
  });
});
