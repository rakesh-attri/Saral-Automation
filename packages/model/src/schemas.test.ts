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
      flags: { leaveField: false },
      waits: { before: 'auto', timeoutMs: 30000 },
      options: { retries: 'inherit' },
      target: { section: null },
    });
  });

  it('parses nested page context trees', () => {
    const s = StepSchema.parse({
      id: 's_0',
      type: 'ui.pageContext',
      connection: 'A',
      page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
      steps: [action],
    });
    expect(s.type === 'ui.pageContext' && s.steps).toHaveLength(1);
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

  it('parses the M5 step types with defaults', () => {
    const steps = [
      { id: 's_c', type: 'ui.connect', connection: 'A' },
      {
        id: 's_n',
        type: 'ui.navigate',
        connection: 'A',
        to: { kind: 'record', object: 'Lead', recordId: '{id}' },
      },
      { id: 's_q', type: 'sf.query', connection: 'A', soql: 'SELECT Id FROM Lead' },
      { id: 's_k', type: 'sf.create', connection: 'A', object: 'Lead', fields: { LastName: 'X' } },
      { id: 's_d', type: 'sf.delete', connection: 'A', object: 'Lead', ids: '{id}' },
      { id: 's_v', type: 'setValues', values: [{ name: 'x', expr: '1' }] },
      { id: 's_a', type: 'assert', actual: '{x}', op: 'notContains', expected: '2' },
    ].map((x) => StepSchema.parse(x));
    expect(steps.map((x) => x.type)).toEqual([
      'ui.connect',
      'ui.navigate',
      'sf.query',
      'sf.create',
      'sf.delete',
      'setValues',
      'assert',
    ]);
    const nav = steps[1];
    if (nav?.type !== 'ui.navigate' || nav.to.kind !== 'record') throw new Error('bad parse');
    expect(nav.to.mode).toBe('view');
    expect(nav.waits).toMatchObject({ before: 'none', after: 'none' });
    const sv = steps[5];
    if (sv?.type !== 'setValues') throw new Error('bad parse');
    expect(sv.values[0]?.scope).toBe('test');
    expect(() => StepSchema.parse({ id: 's_v', type: 'setValues', values: [] })).toThrow();
    expect(() =>
      StepSchema.parse({ id: 's_v', type: 'setValues', values: [{ name: 'bad name', expr: '' }] }),
    ).toThrow(/Variable names/);
    expect(() =>
      StepSchema.parse({
        id: 's_n',
        type: 'ui.navigate',
        connection: 'A',
        to: { kind: 'nowhere' },
      }),
    ).toThrow();
  });

  it('accepts custom waits and step options', () => {
    const s = StepSchema.parse({
      ...action,
      waits: {
        before: 'custom',
        beforeCustom: { kind: 'text', value: 'Saved' },
        after: 'sleep',
        afterCustom: { kind: 'sleep', ms: 500 },
      },
      options: { saveTo: 'v', highlight: true },
    });
    if (s.type !== 'ui.action') throw new Error('bad parse');
    expect(s.waits).toMatchObject({
      pollMs: 100,
      waitForRefresh: false,
      beforeCustom: { kind: 'text' },
    });
    expect(s.options).toMatchObject({ saveTo: 'v', highlight: true, scrollIntoView: true });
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

  it('validates browser permissions with notifications blocked by default', () => {
    const p = ProjectSchema.parse({
      name: 'P',
      version: 1,
      browser: { permissions: { geolocation: 'allow' } },
    });
    expect(p.browser.permissions).toEqual({
      notifications: 'block',
      geolocation: 'allow',
      clipboard: 'ask',
      camera: 'ask',
      microphone: 'ask',
    });
    expect(
      ProjectSchema.safeParse({
        name: 'P',
        version: 1,
        browser: { permissions: { notifications: 'deny' } },
      }).success,
    ).toBe(false);
  });

  it('classifies files', () => {
    expect(kindOf('saral.project.yaml')).toBe('project');
    expect(kindOf('tests/lead/a.test.yaml')).toBe('test');
    expect(kindOf('plans/x.plan.yaml')).toBe('plan');
    expect(kindOf('pageobjects/a/b.po.yaml')).toBe('pageObject');
    expect(kindOf('pageobjects/a/b.po.ts')).toBeNull();
    expect(kindOf('README.md')).toBeNull();
  });
});
