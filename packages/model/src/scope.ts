import { isContainer, type Step } from './schemas/step';
import type { TestCase } from './schemas/testCase';

/** Variables every UI test can use: set by the Engine (record pages, Save). */
export const BUILTIN_VARIABLES = ['RecordId', 'LastRecordId'] as const;

function stored(s: Step): string[] {
  const out: string[] = [];
  if (s.type === 'setValues') out.push(...s.values.map((v) => v.name));
  if ('options' in s && s.options.saveTo) out.push(s.options.saveTo);
  if (s.type === 'ui.action' && s.assertion?.saveTo) out.push(s.assertion.saveTo);
  return out;
}

/**
 * Variable names an expression in `stepId` can use: test parameters, the Engine's built-ins,
 * and every name stored by a step before it in document order (Set Values, "Store result in
 * variable", assertion saveTo). Sorted, without duplicates.
 */
export function variablesInScope(test: TestCase, stepId: string | null): string[] {
  const names = new Set<string>([...Object.keys(test.parameters ?? {}), ...BUILTIN_VARIABLES]);
  let done = false;
  const walk = (steps: Step[]) => {
    for (const s of steps) {
      if (done) return;
      if (s.id === stepId) {
        done = true;
        return;
      }
      for (const n of stored(s)) names.add(n);
      if (isContainer(s)) walk(s.steps);
    }
  };
  walk(test.steps);
  return [...names].sort((a, b) => a.localeCompare(b));
}
