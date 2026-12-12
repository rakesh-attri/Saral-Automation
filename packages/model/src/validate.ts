import { LEGACY_FLAGS, LEGACY_INTERACTIONS, LEGACY_SCOPES, LEGACY_STEP_TYPES } from './legacy';
import type { Connection } from './schemas/connection';
import type { Environment } from './schemas/environment';
import { isContainer, type Step } from './schemas/step';
import { controlFlowProblem } from './tree';
import type { TestCase } from './schemas/testCase';
import type { ModelIssue } from './yaml';

/** One problem Validate Project found. */
export interface ProjectProblem {
  /** Project-relative file path. */
  path: string;
  /** Step the problem is in; null for file-level problems. */
  stepId: string | null;
  kind: 'schema' | 'connection' | 'field' | 'legacy' | 'controlFlow' | 'reference';
  message: string;
  /** 1-based line for schema problems (0 when unknown). */
  line?: number;
}

export interface ValidateProjectInput {
  tests: Record<string, TestCase>;
  connections: Record<string, Connection>;
  environments: Record<string, Environment>;
  /** Files that failed their schema (from `loadProject`). */
  schemaErrors?: { file: string; issues: ModelIssue[] }[];
  /** Raw YAML of test files, to report legacy ids the loader mapped silently. */
  rawTests?: Record<string, string>;
  /**
   * Field API names of an object from the Metadata Cache; null when the object is not cached
   * (then its fields are not checked).
   */
  fieldsOf?: (object: string) => ReadonlySet<string> | null;
  /** Project-relative paths of the files under `data/`; data references are checked when given. */
  dataFiles?: readonly string[];
}

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

const LEGACY_WORDS: [string, string][] = [
  ...Object.entries(LEGACY_STEP_TYPES),
  ...Object.entries(LEGACY_INTERACTIONS),
  ...Object.entries(LEGACY_FLAGS),
  ...Object.entries(LEGACY_SCOPES),
];

/** Field references of a step: [object, field]. */
function fieldRefs(s: Step): [string, string][] {
  switch (s.type) {
    case 'ui.action': {
      const out: [string, string][] = [];
      if (s.target.kind === 'sfField') out.push([s.target.object, s.target.field]);
      if (s.dragTarget?.kind === 'sfField') out.push([s.dragTarget.object, s.dragTarget.field]);
      return out;
    }
    case 'sf.create':
    case 'sf.update':
      return Object.keys(s.fields).map((f): [string, string] => [s.object, f]);
    case 'sf.read':
      return [...new Set([...s.fields, ...Object.keys(s.expect)])].map((f): [string, string] => [
        s.object,
        f,
      ]);
    default:
      return [];
  }
}

/**
 * Validate Project: schema problems, then every test's references — connection names (a
 * connection file or an environment alias), fields against the Metadata Cache, and legacy ids
 * still in the files. Pure: the caller loads files and the cache. Shared with `saral lint` (M11).
 */
export function validateProject(input: ValidateProjectInput): ProjectProblem[] {
  const out: ProjectProblem[] = [];
  for (const e of input.schemaErrors ?? [])
    for (const i of e.issues)
      out.push({
        path: e.file,
        stepId: null,
        kind: 'schema',
        message: `${i.path ? `${i.path}: ` : ''}${i.message}`,
        line: i.line,
      });

  const names = new Set(Object.values(input.connections).map((c) => c.name.toLowerCase()));
  const aliases = new Set(
    Object.values(input.environments).flatMap((e) =>
      Object.keys(e.connections).map((a) => a.toLowerCase()),
    ),
  );
  for (const [path, c] of Object.entries(input.connections))
    if (c.auth === 'runAs' && !names.has(c.runAs.via.toLowerCase()))
      out.push({
        path,
        stepId: null,
        kind: 'connection',
        message: `Run as user via "${c.runAs.via}": no such connection`,
      });

  const testPaths = new Map(Object.keys(input.tests).map((p) => [norm(p), p]));
  const dataFiles = input.dataFiles ? new Set(input.dataFiles.map(norm)) : null;
  for (const path of Object.keys(input.tests).sort()) {
    const test = input.tests[path];
    const ref = (stepId: string | null, message: string) =>
      out.push({ path, stepId, kind: 'reference', message });
    const needData = (stepId: string | null, file: string, what: string) => {
      if (dataFiles && !dataFiles.has(norm(file))) ref(stepId, `${what}: no file ${file}`);
    };
    const needTest = (stepId: string | null, file: string, what: string) => {
      if (!testPaths.has(norm(file))) ref(stepId, `${what}: no test ${file}`);
    };
    if (test?.data) needData(null, test.data.file, 'Data source');
    for (const p of test?.setup ?? []) needTest(null, p, 'Setup test');
    for (const p of test?.teardown ?? []) needTest(null, p, 'Teardown test');
    const flow = controlFlowProblem(test?.steps ?? []);
    if (flow) out.push({ path, stepId: flow.stepId, kind: 'controlFlow', message: flow.message });
    const walk = (steps: Step[]) => {
      for (const s of steps) {
        if (s.type === 'forEach' && s.over.kind === 'data')
          needData(s.id, s.over.file, 'For Each data rows');
        if (s.type === 'callTest') {
          const called = input.tests[testPaths.get(norm(s.test)) ?? ''];
          if (!called) needTest(s.id, s.test, 'Call Test');
          else {
            const declared = called.inputs ?? {};
            for (const name of Object.keys(s.inputs))
              if (!(name in declared)) ref(s.id, `Call Test: ${s.test} has no input "${name}"`);
            for (const [name, i] of Object.entries(declared))
              if (i.required && !(name in s.inputs))
                ref(s.id, `Call Test: required input "${name}" of ${s.test} is not given`);
            const outs = new Set(called.outputs ?? []);
            for (const name of Object.keys(s.outputs))
              if (!outs.has(name)) ref(s.id, `Call Test: ${s.test} has no output "${name}"`);
          }
        }
        const conn =
          'connection' in s
            ? s.connection
            : s.type === 'forEach' && s.over.kind === 'query'
              ? s.over.connection
              : null;
        if (conn !== null) {
          const n = conn.toLowerCase();
          if (!names.has(n) && !aliases.has(n))
            out.push({
              path,
              stepId: s.id,
              kind: 'connection',
              message: `Connection "${conn}" is not a connection or an environment alias`,
            });
        }
        for (const [object, field] of fieldRefs(s)) {
          const known = input.fieldsOf?.(object) ?? null;
          if (known && ![...known].some((f) => f.toLowerCase() === field.toLowerCase()))
            out.push({
              path,
              stepId: s.id,
              kind: 'field',
              message: `Field ${object}.${field} is not in the Metadata Cache (Sync Metadata if it is new)`,
            });
        }
        if (isContainer(s)) walk(s.steps);
      }
    };
    walk(input.tests[path]?.steps ?? []);

    const raw = input.rawTests?.[path];
    if (raw)
      for (const [old, now] of LEGACY_WORDS)
        if (new RegExp(`(^|[\\s:{,'"])${old.replace('.', '\\.')}(?=[\\s:},'"]|$)`, 'm').test(raw))
          out.push({
            path,
            stepId: null,
            kind: 'legacy',
            message: `Legacy id "${old}" (now "${now}"); save the test to rewrite it`,
          });
  }
  return out;
}
