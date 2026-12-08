import { z } from 'zod';
import { NameSchema } from './common';
import { BrowserNameSchema } from './project';

export const TestPlanSchema = z.strictObject({
  name: NameSchema,
  description: z.string().optional(),
  include: z.array(z.string().min(1)).min(1),
  exclude: z.array(z.string()).default([]),
  tags: z
    .strictObject({
      include: z.array(z.string()).default([]),
      exclude: z.array(z.string()).default([]),
    })
    .prefault({}),
  environment: NameSchema.optional(),
  browser: BrowserNameSchema.optional(),
  workers: z.number().int().min(1).max(64).default(1),
});
export type TestPlan = z.infer<typeof TestPlanSchema>;
