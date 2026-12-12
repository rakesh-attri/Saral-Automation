import { z } from 'zod';
import { ApiNameSchema, NameSchema } from './schemas/common';
import type { Connection } from './schemas/connection';
import type { Environment } from './schemas/environment';
import { isContainer, type Step } from './schemas/step';
import type { TestCase } from './schemas/testCase';

/** What Find Usages looks for. */
export const UsageQuerySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('field'), object: ApiNameSchema, field: ApiNameSchema }),
  z.strictObject({ kind: z.literal('connection'), name: NameSchema }),
]);
export type UsageQuery = z.infer<typeof UsageQuerySchema>;

/** One place that references the query. */
export interface Usage {
  /** Project-relative file path. */
  path: string;
  /** Test steps carry their id; connection and environment files have none. */
  stepId: string | null;
  /** Container labels from the test root down to the step (`UI Page Context · Lead · New`). */
  trail: string[];
  /** What the reference is, e.g. `set Lead.Company`, `sf.create Lead (Company)`, `connection`. */
  what: string;
}

export interface UsageSources {
  tests: Record<string, TestCase>;
  connections?: Record<string, Connection>;
  environments?: Record<string, Environment>;
}

const same = (a: string | undefined, b: string) => (a ?? '').toLowerCase() === b.toLowerCase();

/** SOQL mentions `field` (as a word) in a query on `object`. Rough by design: no SOQL parser. */
function soqlUses(soql: string, object: string, field: string): boolean {
  const from = /\bfrom\s+(\w+)/i.exec(soql)?.[1];
  if (!from || !same(from, object)) return false;
  return new RegExp(`(^|[^\\w.])${field.replace(/\W/g, '')}\\b`, 'i').test(
    soql.replace(/\bfrom\b[\s\S]*$/i, ''),
  );
}

function stepRefs(step: Step, q: UsageQuery): string[] {
  const out: string[] = [];
  if (q.kind === 'connection') {
    if ('connection' in step && same(step.connection, q.name)) out.push(step.type);
    return out;
  }
  switch (step.type) {
    case 'ui.action': {
      const t = step.target;
      if (t.kind === 'sfField' && same(t.object, q.object) && same(t.field, q.field))
        out.push(`${step.interaction} ${t.object}.${t.field}`);
      const d = step.dragTarget;
      if (d?.kind === 'sfField' && same(d.object, q.object) && same(d.field, q.field))
        out.push(`drag target ${d.object}.${d.field}`);
      break;
    }
    case 'sf.create':
      if (same(step.object, q.object))
        for (const k of Object.keys(step.fields))
          if (same(k, q.field)) out.push(`sf.create ${step.object} (${k})`);
      break;
    case 'sf.query':
      if (soqlUses(step.soql, q.object, q.field)) out.push(`sf.query on ${q.object}`);
      break;
    default:
      break;
  }
  return out;
}

function containerLabel(s: Step): string {
  if (s.type === 'ui.pageContext') {
    const p = s.page;
    return ['UI Page Context', p.object, p.mode ?? p.kind].filter(Boolean).join(' · ');
  }
  if (s.type === 'group') return `Group · ${s.name}`;
  return s.type;
}

function walk(steps: Step[], q: UsageQuery, path: string, trail: string[], out: Usage[]): void {
  for (const s of steps) {
    for (const what of stepRefs(s, q)) out.push({ path, stepId: s.id, trail, what });
    if (isContainer(s)) walk(s.steps, q, path, [...trail, containerLabel(s)], out);
  }
}

/**
 * Find Usages: every test step (and, for a connection, every connection or environment file)
 * that references a field or a connection. Matching ignores case, like Salesforce API names.
 * Results are ordered by path, then by position in the test.
 */
export function findUsages(src: UsageSources, q: UsageQuery): Usage[] {
  const out: Usage[] = [];
  for (const path of Object.keys(src.tests).sort())
    walk(src.tests[path]?.steps ?? [], q, path, [], out);
  if (q.kind === 'connection') {
    for (const [path, c] of Object.entries(src.connections ?? {}).sort())
      if (c.auth === 'runAs' && same(c.runAs.via, q.name))
        out.push({ path, stepId: null, trail: [], what: `Run as user via ${c.runAs.via}` });
    for (const [path, env] of Object.entries(src.environments ?? {}).sort()) {
      for (const [alias, target] of Object.entries(env.connections))
        if (same(target, q.name))
          out.push({ path, stepId: null, trail: [], what: `environment alias ${alias}` });
      for (const [conn, o] of Object.entries(env.overrides ?? {})) {
        if (same(conn, q.name))
          out.push({ path, stepId: null, trail: [], what: 'Environment override' });
        if (o.runAs?.via && same(o.runAs.via, q.name))
          out.push({
            path,
            stepId: null,
            trail: [],
            what: `Environment override of ${conn} (via)`,
          });
      }
    }
  }
  return out;
}
