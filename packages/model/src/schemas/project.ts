import { z } from 'zod';
import { NameSchema } from './common';

export const BrowserNameSchema = z.enum(['chromium', 'chrome', 'edge', 'firefox']);

export const BrowserDefaultsSchema = z.strictObject({
  name: BrowserNameSchema.default('chromium'),
  headless: z.boolean().default(false),
  viewport: z
    .strictObject({ width: z.number().int().positive(), height: z.number().int().positive() })
    .optional(),
});

export const ProjectSchema = z.strictObject({
  name: NameSchema,
  version: z.literal(1),
  defaultEnvironment: NameSchema.optional(),
  browser: BrowserDefaultsSchema.default({ name: 'chromium', headless: false }),
});
export type Project = z.infer<typeof ProjectSchema>;
