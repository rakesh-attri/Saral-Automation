import { z } from 'zod';
import { NameSchema } from './common';

/** Browser the Engine and the Saral Recorder launch: Playwright Chromium, Chrome, Edge or Firefox. */
export const BrowserNameSchema = z.enum(['chromium', 'chrome', 'edge', 'firefox']);
export type BrowserName = z.infer<typeof BrowserNameSchema>;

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
