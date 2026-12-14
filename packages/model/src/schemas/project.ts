import { z } from 'zod';
import { NameSchema } from './common';

/** Browser the Engine and the Saral Recorder launch: Playwright Chromium, Chrome, Edge or Firefox. */
export const BrowserNameSchema = z.enum(['chromium', 'chrome', 'edge', 'firefox']);
export type BrowserName = z.infer<typeof BrowserNameSchema>;

/** Browser options: extra launch switches, Firefox prefs, Chrome / Edge channel. */
export const BrowserOptionsSchema = z.strictObject({
  args: z.array(z.string()).default([]),
  prefs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  viewport: z
    .strictObject({ width: z.number().int().positive(), height: z.number().int().positive() })
    .optional(),
  slowMoMs: z.number().int().min(0).optional(),
});
export type BrowserOptions = z.infer<typeof BrowserOptionsSchema>;

/** Remote grid or cloud browser service; keys come from the keychain / Secret env vars. */
export const GridSchema = z.strictObject({
  kind: z.enum(['playwright', 'selenium', 'browserstack', 'lambdatest', 'saucelabs']),
  /** Endpoint; required for `playwright` / `selenium`, a default exists for the cloud services. */
  url: z.string().min(1).optional(),
  /** Secret ref with `username` / `access_key` (cloud services) or `token`. */
  secretRef: z.string().min(1).optional(),
  /** Extra capabilities (os, build name…). */
  capabilities: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type Grid = z.infer<typeof GridSchema>;

export const BrowserDefaultsSchema = z.strictObject({
  name: BrowserNameSchema.default('chromium'),
  headless: z.boolean().default(false),
  viewport: z
    .strictObject({ width: z.number().int().positive(), height: z.number().int().positive() })
    .optional(),
  options: BrowserOptionsSchema.optional(),
});

export const ProjectSchema = z.strictObject({
  name: NameSchema,
  version: z.literal(1),
  defaultEnvironment: NameSchema.optional(),
  browser: BrowserDefaultsSchema.default({ name: 'chromium', headless: false }),
  proxy: NameSchema.optional(),
  grid: GridSchema.optional(),
});
export type Project = z.infer<typeof ProjectSchema>;
