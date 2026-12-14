import { describe, expect, it } from 'vitest';
import { ProxyProfileSchema, TestPlanSchema, kindOf } from './index';

describe('TestPlanSchema (M11)', () => {
  it('keeps M1 plans valid and fills defaults', () => {
    const p = TestPlanSchema.parse({ name: 'smoke', include: ['tests/**/*.test.yaml'] });
    expect(p.workers).toBe(1);
    expect(p.folders).toEqual([]);
    expect(p.cycles).toEqual({ count: 0, rerun: 'failed' });
    expect(p.tagDefinitions).toEqual({});
  });

  it('accepts nested folders with instances and overrides', () => {
    const p = TestPlanSchema.parse({
      name: 'reg',
      folders: [
        {
          name: 'Leads',
          settings: { browser: 'firefox', retries: 2 },
          setup: ['tests/setup/Login.test.yaml'],
          tests: [
            'tests/lead/*.test.yaml',
            {
              test: 'tests/lead/CreateLead.test.yaml',
              name: 'IN rows',
              rows: "{row.Country} == 'IN'",
            },
          ],
          folders: [{ name: 'Sub', tests: ['tests/x.test.yaml'] }],
        },
      ],
    });
    expect(p.folders[0]?.folders[0]?.teardown).toEqual([]);
    expect(p.folders[0]?.tests).toHaveLength(2);
  });

  it('needs include or folders, and rejects unknown keys', () => {
    expect(TestPlanSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(TestPlanSchema.safeParse({ name: 'x', include: ['a'], parallel: 2 }).success).toBe(
      false,
    );
  });

  it('proxy profiles: http / socks / pac and their file kind', () => {
    expect(
      ProxyProfileSchema.parse({ name: 'corp', kind: 'http', server: 'http://p:8080' }).kind,
    ).toBe('http');
    expect(ProxyProfileSchema.safeParse({ name: 'x', kind: 'pac', pacUrl: 'nope' }).success).toBe(
      false,
    );
    expect(kindOf('proxies/corp.yaml')).toBe('proxy');
  });
});
