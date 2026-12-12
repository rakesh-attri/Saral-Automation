import { z } from 'zod';
import { NameSchema, VariableValueSchema } from './common';
import { StepSchema } from './step';

export const TestErrorModeSchema = z.enum(['inherit', 'skip', 'continue']);
export type TestErrorMode = z.infer<typeof TestErrorModeSchema>;

interface IdNode {
  id: string;
  steps?: IdNode[];
}

export const TestCaseSchema = z
  .strictObject({
    id: z.string().regex(/^t_[a-z0-9]+$/, 'Test id must look like t_1a2b'),
    name: NameSchema,
    description: z.string().optional(),
    tags: z.array(z.string()).default([]),
    /** Test parameters: literals, or Password variables (`{ type: password, key }`). */
    parameters: z.record(z.string(), VariableValueSchema).optional(),
    /** Test error mode: after a failed step, skip the rest, continue, or inherit the run's. */
    onError: TestErrorModeSchema.optional(),
    steps: z.array(StepSchema).default([]),
  })
  .superRefine((test, ctx) => {
    const seen = new Set<string>();
    const walk = (steps: IdNode[], path: (string | number)[]) => {
      steps.forEach((s, i) => {
        if (seen.has(s.id))
          ctx.addIssue({
            code: 'custom',
            path: [...path, i, 'id'],
            message: `Duplicate step id ${s.id}`,
          });
        seen.add(s.id);
        if (s.steps) walk(s.steps, [...path, i, 'steps']);
      });
    };
    walk(test.steps as IdNode[], ['steps']);
  });
export type TestCase = z.infer<typeof TestCaseSchema>;
