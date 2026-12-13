import { z } from 'zod';
import { ApiNameSchema, NameSchema } from './schemas/common';
import type { Connection } from './schemas/connection';
import type { Environment } from './schemas/environment';
import { isContainer, type Step } from './schemas/step';
import type { TestCase } from './schemas/testCase';
import { storedVariables } from './scope';
import { describeType } from './tree';

/** What Find Usages looks for. */
export const UsageQuerySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('field'), object: ApiNameSchema, field: ApiNameSchema }),
  z.strictObject({ kind: z.literal('connection'), name: NameSchema }),
  /** Every step of a type (Step Library). */
  z.strictObject({ kind: z.literal('stepType'), type: NameSchema }),
  /** Steps that store or read a variable. */
  z.strictObject({ kind: z.literal('variable'), name: NameSchema }),
  /** Call Test steps and setup / teardown lists naming a test (project-relative path). */
  z.strictObject({ kind: z.literal('reusableTest'), path: NameSchema }),
  /** Data sources, For Each data rows, Write Excel and Read File naming a file. */
  z.strictObject({ kind: z.literal('dataFile'), path: NameSchema }),
  /** A Page object, or one of its elements / tables (M10). */
  z.strictObject({
    kind: z.literal('pageObject'),
    path: NameSchema,
    element: z.string().min(1).optional(),
  }),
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

const samePath = (a: string, b: string) =>
  a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

/** String values of a step (not its children), for expression scans. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) if (k !== 'steps') strings(x, out);
  return out;
}

/** Whether an expression template reads variable `name` (inside `{…}`, outside string literals). */
export function readsVariable(template: string, name: string): boolean {
  const word = new RegExp(`(^|[^\\w.])${name.replace(/\W/g, '')}(?![\\w(])`, 'i');
  for (const m of template.matchAll(/\{([^{}]*)\}/g)) {
    const code = (m[1] ?? '').replace(/"(?:[^"\\]|\\.)*"/g, '""');
    if (word.test(code)) return true;
  }
  return false;
}

function stepRefs(step: Step, q: UsageQuery): string[] {
  const out: string[] = [];
  if (q.kind === 'connection') {
    if ('connection' in step && same(step.connection, q.name)) out.push(step.type);
    if (step.type === 'forEach' && step.over.kind === 'query' && same(step.over.connection, q.name))
      out.push('forEach query');
    return out;
  }
  if (q.kind === 'stepType') {
    if (step.type === q.type) out.push(describeType(step.type));
    return out;
  }
  if (q.kind === 'variable') {
    if (storedVariables(step).some((n) => same(n, q.name))) out.push(`stores ${q.name}`);
    if (strings(step).some((t) => readsVariable(t, q.name))) out.push(`reads ${q.name}`);
    return out;
  }
  if (q.kind === 'reusableTest') {
    if (step.type === 'callTest' && samePath(step.test, q.path)) out.push(`Call Test ${step.test}`);
    return out;
  }
  if (q.kind === 'pageObject') {
    const hit = (r: { path: string; element?: string | undefined } | undefined) =>
      !!r && samePath(r.path, q.path) && (q.element === undefined || r.element === q.element);
    if (step.type === 'ui.pageContext' && hit(step.page.pageObject))
      out.push('UI Page Context page object');
    if (step.type === 'ui.action') {
      for (const t of [step.target, step.dragTarget])
        if (t?.kind === 'poField' && hit(t.pageObject))
          out.push(`${step.row ? 'Row Scope on ' : ''}${t.pageObject.element ?? 'page object'}`);
    }
    return out;
  }
  if (q.kind === 'dataFile') {
    if (step.type === 'forEach' && step.over.kind === 'data' && samePath(step.over.file, q.path))
      out.push('For Each data rows');
    if (step.type === 'writeExcel' && samePath(step.file, q.path)) out.push('Write Excel');
    if (step.type === 'readFile' && samePath(step.source, q.path)) out.push('Read File');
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
    case 'sf.update':
    case 'sf.read': {
      if (!same(step.object, q.object)) break;
      const keys =
        step.type === 'sf.update'
          ? Object.keys(step.fields)
          : [...step.fields, ...Object.keys(step.expect)];
      for (const k of new Set(keys))
        if (same(k, q.field)) out.push(`${step.type} ${step.object} (${k})`);
      break;
    }
    case 'sf.query':
      if (soqlUses(step.soql, q.object, q.field)) out.push(`sf.query on ${q.object}`);
      break;
    default:
      break;
  }
  return out;
}

/** Test-level references (Data source, setup / teardown, inputs, outputs). */
function testRefs(t: TestCase, q: UsageQuery): string[] {
  const out: string[] = [];
  if (q.kind === 'dataFile' && t.data && samePath(t.data.file, q.path)) out.push('Data source');
  if (q.kind === 'reusableTest') {
    for (const p of t.setup ?? []) if (samePath(p, q.path)) out.push('Setup test');
    for (const p of t.teardown ?? []) if (samePath(p, q.path)) out.push('Teardown test');
  }
  if (q.kind === 'variable') {
    if (Object.keys(t.inputs ?? {}).some((n) => same(n, q.name))) out.push(`input ${q.name}`);
    if ((t.outputs ?? []).some((n) => same(n, q.name))) out.push(`output ${q.name}`);
    if (Object.keys(t.parameters ?? {}).some((n) => same(n, q.name)))
      out.push(`parameter ${q.name}`);
    if (t.data?.filter && readsVariable(t.data.filter, q.name)) out.push('Data source filter');
  }
  return out;
}

function containerLabel(s: Step): string {
  if (s.type === 'ui.pageContext') {
    const p = s.page;
    return ['UI Page Context', p.object, p.mode ?? p.kind].filter(Boolean).join(' · ');
  }
  if (s.type === 'group') return `Group · ${s.name}`;
  if (s.type === 'if' || s.type === 'elseIf' || s.type === 'while')
    return `${describeType(s.type)} · ${s.condition}`;
  if (s.type === 'forEach') return `For Each · ${s.as}`;
  if (s.type === 'switch') return `Switch · ${s.value}`;
  if (s.type === 'case') return `Case · ${s.values.join(', ')}`;
  return describeType(s.type);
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
  for (const path of Object.keys(src.tests).sort()) {
    const test = src.tests[path];
    if (!test) continue;
    for (const what of testRefs(test, q)) out.push({ path, stepId: null, trail: [], what });
    walk(test.steps, q, path, [], out);
  }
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
