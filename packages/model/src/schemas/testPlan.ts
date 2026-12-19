import { z } from 'zod';
import { NameSchema } from './common';
import { EvidenceSchema } from './evidence';
import { BrowserNameSchema, BrowserOptionsSchema, GridSchema } from './project';

/** Expected and maximum time of a test; a test over `maxMs` is an SLA breach (not a failure). */
export const SlaSchema = z.strictObject({
  expectedMs: z.number().int().positive().optional(),
  maxMs: z.number().int().positive().optional(),
});
export type Sla = z.infer<typeof SlaSchema>;

export const TagFilterSchema = z
  .strictObject({
    include: z.array(z.string()).default([]),
    exclude: z.array(z.string()).default([]),
  })
  .prefault({});

/** Settings a plan, a Plan Folder or a Test Instance may set; the nearest one wins. */
export const PlanSettingsSchema = z.strictObject({
  environment: NameSchema.optional(),
  browser: BrowserNameSchema.optional(),
  /** Retry override: runs a failed test again this many times. */
  retries: z.number().int().min(0).max(10).optional(),
  sla: SlaSchema.optional(),
});
export type PlanSettings = z.infer<typeof PlanSettingsSchema>;

/** One entry of a test in a Plan Folder. */
export const TestInstanceSchema = z.strictObject({
  test: z.string().min(1),
  name: z.string().min(1).optional(),
  settings: PlanSettingsSchema.optional(),
  /** Data-row filter (expression over the row, e.g. `{row.Country} == 'IN'`). */
  rows: z.string().min(1).optional(),
});
export type TestInstance = z.infer<typeof TestInstanceSchema>;

export interface PlanFolder {
  name: string;
  /** Test paths or globs, or Test Instances. */
  tests: (string | TestInstance)[];
  folders: PlanFolder[];
  settings?: PlanSettings | undefined;
  setup: string[];
  teardown: string[];
}
type PlanFolderInput = {
  name: string;
  tests?: (string | z.input<typeof TestInstanceSchema>)[] | undefined;
  folders?: PlanFolderInput[] | undefined;
  settings?: z.input<typeof PlanSettingsSchema> | undefined;
  setup?: string[] | undefined;
  teardown?: string[] | undefined;
};

export const PlanFolderSchema: z.ZodType<PlanFolder, PlanFolderInput> = z.lazy(() =>
  z.strictObject({
    name: NameSchema,
    tests: z.array(z.union([z.string().min(1), TestInstanceSchema])).default([]),
    folders: z.array(PlanFolderSchema).default([]),
    settings: PlanSettingsSchema.optional(),
    setup: z.array(z.string().min(1)).default([]),
    teardown: z.array(z.string().min(1)).default([]),
  }),
);

export const TagDefinitionSchema = z.strictObject({
  owner: z.string().optional(),
  area: z.string().optional(),
  description: z.string().optional(),
  sla: SlaSchema.optional(),
});

export const NotifySchema = z.strictObject({
  /** Secret ref whose `webhook_url` key holds the Slack incoming-webhook URL. */
  slack: z.strictObject({ webhookRef: z.string().min(1) }).optional(),
  email: z
    .strictObject({
      to: z.array(z.email()).min(1),
      from: z.email().optional(),
      host: z.string().min(1),
      port: z.number().int().positive().default(587),
      /** Secret ref with `username` / `password` keys. */
      smtpRef: z.string().min(1).optional(),
    })
    .optional(),
  /** `always` (default) or only when something failed. */
  when: z.enum(['always', 'failed']).default('always'),
});
export type Notify = z.infer<typeof NotifySchema>;

export const CycleSettingsSchema = z.strictObject({
  /** Extra passes after the first run (0 = none). */
  count: z.number().int().min(0).max(5).default(0),
  rerun: z.enum(['failed', 'failedAndSkipped']).default('failed'),
});

export const TestPlanSchema = z
  .strictObject({
    name: NameSchema,
    description: z.string().optional(),
    /** Test paths or globs (project-relative), the plan's root folder. */
    include: z.array(z.string().min(1)).default([]),
    exclude: z.array(z.string()).default([]),
    folders: z.array(PlanFolderSchema).default([]),
    tags: TagFilterSchema,
    environment: NameSchema.optional(),
    browser: BrowserNameSchema.optional(),
    headless: z.boolean().optional(),
    /** Evidence of the plan's tests (a test's own Evidence wins). */
    evidence: EvidenceSchema.optional(),
    workers: z.number().int().min(1).max(64).default(1),
    retries: z.number().int().min(0).max(10).optional(),
    sla: SlaSchema.optional(),
    setup: z.array(z.string().min(1)).default([]),
    teardown: z.array(z.string().min(1)).default([]),
    cycles: CycleSettingsSchema.prefault({}),
    tagDefinitions: z.record(z.string(), TagDefinitionSchema).default({}),
    watchdog: z.strictObject({ idleMs: z.number().int().min(10_000) }).optional(),
    browserOptions: BrowserOptionsSchema.optional(),
    proxy: NameSchema.optional(),
    grid: GridSchema.optional(),
    notify: NotifySchema.optional(),
  })
  .refine((p) => p.include.length > 0 || p.folders.length > 0, {
    message: 'A plan needs `include` or `folders`',
    path: ['include'],
  });
export type TestPlan = z.infer<typeof TestPlanSchema>;
