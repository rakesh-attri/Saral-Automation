import { z } from 'zod';
import { NameSchema, VariableValueSchema } from './common';
import { EvidenceSchema } from './evidence';
import { DataSourceSchema, StepSchema, VariableNameSchema } from './step';

/** A Reusable test input: default value and whether a Call Test must give it. */
export const TestInputSchema = z.strictObject({
  default: VariableValueSchema.optional(),
  required: z.boolean().default(false),
  description: z.string().optional(),
});
export type TestInput = z.infer<typeof TestInputSchema>;

/** Data source of a data-driven test; `session: shared` keeps one browser for all rows. */
export const TestDataSchema = DataSourceSchema.extend({
  session: z.enum(['shared', 'perRow']).default('shared'),
});
export type TestData = z.infer<typeof TestDataSchema>;

const TestPathSchema = z
  .string()
  .regex(/^tests\/.+\.test\.yaml$/, 'A test file under tests/')
  .meta({ placeholder: 'tests/setup/Login.test.yaml' });

export const TestErrorModeSchema = z.enum(['inherit', 'skip', 'continue']);
export type TestErrorMode = z.infer<typeof TestErrorModeSchema>;

const testSettingsShape = {
  description: z.string().optional(),
  tags: z.array(z.string()).default([]),
  /** Test parameters: literals, or Password variables (`{ type: password, key }`). */
  parameters: z.record(z.string(), VariableValueSchema).optional(),
  /** Test error mode: after a failed step, skip the rest, continue, or inherit the run's. */
  onError: TestErrorModeSchema.meta({ title: 'Test error mode' }).optional(),
  /** Reusable test: called from other tests by Call Test. */
  reusable: z.boolean().meta({ title: 'Reusable test' }).optional(),
  /** Reusable test inputs (set in the call's `reusable` scope). */
  inputs: z.record(VariableNameSchema, TestInputSchema).optional(),
  /** Reusable test outputs: variables read when the test ends. */
  outputs: z.array(VariableNameSchema).optional(),
  /** Data source: run once per row. */
  data: TestDataSchema.meta({ title: 'Data source' }).optional(),
  /** Setup tests run before the steps, teardown tests after them (always). */
  setup: z.array(TestPathSchema).meta({ title: 'Setup tests' }).optional(),
  teardown: z.array(TestPathSchema).meta({ title: 'Teardown tests' }).optional(),
  /** Cleanup: delete records registered during the run when it ends (default `auto`). */
  cleanup: z.enum(['auto', 'off']).optional(),
  /** Evidence: screenshots, video and trace of this test (unset fields inherit). */
  evidence: EvidenceSchema.meta({ title: 'Evidence' }).optional(),
};

/** Test settings: every test-level field except id, name and steps (Studio Test settings form). */
export const TestSettingsSchema = z.strictObject(testSettingsShape);
export type TestSettings = z.infer<typeof TestSettingsSchema>;

interface IdNode {
  id: string;
  steps?: IdNode[];
}

export const TestCaseSchema = z
  .strictObject({
    id: z.string().regex(/^t_[a-z0-9]+$/, 'Test id must look like t_1a2b'),
    name: NameSchema,
    ...testSettingsShape,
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
