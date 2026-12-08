import { z } from 'zod';
import { NameSchema, ScalarSchema } from './common';

export const EnvironmentSchema = z.strictObject({
  name: NameSchema,
  description: z.string().optional(),
  /** Alias used in tests → connection name in connections/*.yaml. */
  connections: z.record(z.string(), NameSchema).default({}),
  variables: z.record(z.string(), ScalarSchema).default({}),
});
export type Environment = z.infer<typeof EnvironmentSchema>;
