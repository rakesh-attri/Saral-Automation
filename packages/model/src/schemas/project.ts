import { z } from 'zod';
import { NameSchema } from './common';
import { EvidenceSchema } from './evidence';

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

/** Browser permissions: what the browser answers when a page asks (Block / Allow / Ask). */
export const BrowserPermissionSchema = z.enum(['block', 'allow', 'ask']);
export type BrowserPermission = z.infer<typeof BrowserPermissionSchema>;

/** Defaults: notifications are blocked (Salesforce asks on every Lightning load); others ask. */
export const DEFAULT_BROWSER_PERMISSIONS = {
  notifications: 'block',
  geolocation: 'ask',
  clipboard: 'ask',
  camera: 'ask',
  microphone: 'ask',
} as const satisfies Record<string, BrowserPermission>;

export const BrowserPermissionsSchema = z.strictObject({
  notifications: BrowserPermissionSchema.default(DEFAULT_BROWSER_PERMISSIONS.notifications),
  geolocation: BrowserPermissionSchema.default(DEFAULT_BROWSER_PERMISSIONS.geolocation),
  clipboard: BrowserPermissionSchema.default(DEFAULT_BROWSER_PERMISSIONS.clipboard),
  camera: BrowserPermissionSchema.default(DEFAULT_BROWSER_PERMISSIONS.camera),
  microphone: BrowserPermissionSchema.default(DEFAULT_BROWSER_PERMISSIONS.microphone),
});
export type BrowserPermissions = z.infer<typeof BrowserPermissionsSchema>;
export type BrowserPermissionKind = keyof BrowserPermissions;

export const BrowserDefaultsSchema = z.strictObject({
  name: BrowserNameSchema.default('chromium'),
  headless: z.boolean().default(false),
  viewport: z
    .strictObject({ width: z.number().int().positive(), height: z.number().int().positive() })
    .optional(),
  options: BrowserOptionsSchema.optional(),
  permissions: BrowserPermissionsSchema.optional(),
});

export const ProjectSchema = z.strictObject({
  name: NameSchema,
  version: z.literal(1),
  defaultEnvironment: NameSchema.optional(),
  browser: BrowserDefaultsSchema.default({ name: 'chromium', headless: false }),
  proxy: NameSchema.optional(),
  grid: GridSchema.optional(),
  /** Project Evidence defaults (tests and plans may override). */
  evidence: EvidenceSchema.optional(),
});
export type Project = z.infer<typeof ProjectSchema>;
