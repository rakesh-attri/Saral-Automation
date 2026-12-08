import { z } from 'zod';
import { ApiNameSchema, NameSchema, StepIdSchema } from './common';
import { PageObjectRefSchema } from './pageObjectRef';

export const PageKindSchema = z.enum([
  'sfRecord',
  'sfList',
  'sfHome',
  'sfApp',
  'vf',
  'community',
  'pageObject',
]);
export const PageModeSchema = z.enum(['new', 'edit', 'view', 'clone']);

export const PageContextSchema = z.strictObject({
  kind: PageKindSchema,
  object: ApiNameSchema.optional(),
  mode: PageModeSchema.optional(),
  recordType: z.string().nullable().default(null),
  app: z.string().optional(),
  page: z.string().optional(),
  pageObject: PageObjectRefSchema.optional(),
});
export type PageContext = z.infer<typeof PageContextSchema>;

/** Semantic targets only — never raw XPath/CSS (selectors are resolved at run time by packages/locators). */
export const TargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('sfField'),
    object: ApiNameSchema,
    field: ApiNameSchema,
    section: z.string().nullable().default(null),
  }),
  z.strictObject({
    kind: z.literal('sfButton'),
    object: ApiNameSchema.optional(),
    name: NameSchema,
  }),
  z.strictObject({
    kind: z.literal('sfRelatedList'),
    object: ApiNameSchema,
    relationship: NameSchema,
  }),
  z.strictObject({ kind: z.literal('sfTab'), name: NameSchema }),
  z.strictObject({
    kind: z.literal('sfAction'),
    object: ApiNameSchema.optional(),
    name: NameSchema,
  }),
  z.strictObject({ kind: z.literal('poField'), pageObject: PageObjectRefSchema }),
]);
export type Target = z.infer<typeof TargetSchema>;

export const InteractionSchema = z.enum([
  'set',
  'setByIndex',
  'clear',
  'read',
  'assert',
  'click',
  'clickAndConfirm',
  'clickAndCancel',
  'doubleClick',
  'rightClick',
  'hover',
  'select',
  'deselect',
  'upload',
  'dragTo',
  'readAttribute',
  'assertState',
]);
export type Interaction = z.infer<typeof InteractionSchema>;

export const ValueSchema = z.strictObject({
  type: z.enum([
    'text',
    'number',
    'boolean',
    'date',
    'picklist',
    'lookup',
    'list',
    'index',
    'file',
  ]),
  expr: z.string(),
});

export const AssertionSchema = z.strictObject({
  op: z.enum(['equals', 'contains', 'matches', 'notEquals', 'empty', 'notEmpty']),
  expected: z.string().optional(),
  saveTo: z.string().optional(),
});

const WaitModeSchema = z.enum(['auto', 'none', 'custom', 'pageLoad', 'element', 'text', 'sleep']);

export const FlagsSchema = z.strictObject({
  tabOff: z.boolean().default(false),
  pressEnter: z.boolean().default(false),
  typeSlowly: z.boolean().default(false),
  clearBeforeSet: z.boolean().default(false),
});
export const WaitsSchema = z.strictObject({
  before: WaitModeSchema.default('auto'),
  after: WaitModeSchema.default('auto'),
  timeoutMs: z.number().int().positive().default(30000),
});
export const StepOptionsSchema = z.strictObject({
  screenshot: z.enum(['never', 'onFailure', 'always', 'beforeAfter']).default('onFailure'),
  continueOnFail: z.boolean().default(false),
  retries: z.union([z.literal('inherit'), z.number().int().nonnegative()]).default('inherit'),
  disabled: z.boolean().default(false),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

const stepBase = { id: StepIdSchema, label: z.string().optional() };

export const UiActionStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.action'),
  target: TargetSchema,
  interaction: InteractionSchema,
  value: ValueSchema.optional(),
  assertion: AssertionSchema.optional(),
  flags: FlagsSchema.prefault({}),
  waits: WaitsSchema.prefault({}),
  options: StepOptionsSchema.prefault({}),
});
export type UiActionStep = z.infer<typeof UiActionStepSchema>;

export interface UiOnScreenStep {
  id: string;
  label?: string | undefined;
  type: 'ui.onScreen';
  connection: string;
  page: PageContext;
  steps: Step[];
}
export interface GroupStep {
  id: string;
  label?: string | undefined;
  type: 'group';
  name: string;
  steps: Step[];
}
export type Step = UiOnScreenStep | UiActionStep | GroupStep;

type StepArray = z.ZodDefault<z.ZodArray<z.ZodType<Step, unknown>>>;

const UiOnScreenObject = z.strictObject({
  ...stepBase,
  type: z.literal('ui.onScreen'),
  connection: NameSchema,
  page: PageContextSchema,
  get steps(): StepArray {
    return z.array(StepSchema).default([]);
  },
});

const GroupObject = z.strictObject({
  ...stepBase,
  type: z.literal('group'),
  name: NameSchema,
  get steps(): StepArray {
    return z.array(StepSchema).default([]);
  },
});

/** Discriminated on `type` so errors point inside the matching step instead of at the whole step. */
const StepUnion = z.discriminatedUnion('type', [UiOnScreenObject, UiActionStepSchema, GroupObject]);

export const UiOnScreenStepSchema = UiOnScreenObject as unknown as z.ZodType<
  UiOnScreenStep,
  unknown
>;
export const GroupStepSchema = GroupObject as unknown as z.ZodType<GroupStep, unknown>;
// Cast: recursive input/output types differ because of defaults; the output is exactly `Step`.
export const StepSchema: z.ZodType<Step, unknown> = StepUnion as unknown as z.ZodType<
  Step,
  unknown
>;

export const STEP_TYPES = ['ui.onScreen', 'ui.action', 'group'] as const;

export function isContainer(step: Step): step is UiOnScreenStep | GroupStep {
  return 'steps' in step;
}
