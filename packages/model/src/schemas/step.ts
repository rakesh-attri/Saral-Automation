import { z } from 'zod';
import { ApiNameSchema, NameSchema, StepIdSchema } from './common';
import { migrateLegacyStep } from '../legacy';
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
  /** Page record: expression for the record a record page opens when navigating (`{RecordId}`). */
  recordId: z.string().min(1).meta({ title: 'Record ID', placeholder: '{RecordId}' }).optional(),
  /**
   * Console tab (console apps): `primary` focuses the workspace tab's own record, `subtab` the
   * newest sub-tab, before the page is checked; child steps then act in that tab.
   */
  consoleTab: z.enum(['primary', 'subtab']).optional(),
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

/**
 * Frame scope: the frame a UI step acts in, by URL path (no origin, query or hash), as the Saral
 * Recorder captured it. Locators resolve inside that frame instead of the top page.
 */
export const FrameScopeSchema = z.strictObject({
  url: z
    .string()
    .regex(/^\//, 'A URL path starting with /')
    .meta({ title: 'Frame URL path', placeholder: '/setup/...' }),
});
export type FrameScope = z.infer<typeof FrameScopeSchema>;

export const InteractionSchema = z.enum([
  'set',
  'selectByPosition',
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

export const AssertOpSchema = z.enum([
  'equals',
  'contains',
  'matches',
  'notEquals',
  'notContains',
  'empty',
  'notEmpty',
  'lessThan',
  'lessOrEqual',
  'greaterThan',
  'greaterOrEqual',
]);
export type AssertOp = z.infer<typeof AssertOpSchema>;
/** Compare operators: numbers read in the assertion's `locale`. */
export const COMPARE_OPS: readonly AssertOp[] = [
  'lessThan',
  'lessOrEqual',
  'greaterThan',
  'greaterOrEqual',
];

/** Modifiers shared by Assert steps and `ui.action` asserts. */
export const assertModifiers = {
  /** Text operators ignore upper/lower case. */
  ignoreCase: z.boolean().optional(),
  /** Locale numbers are read in for compare operators, e.g. `de-DE`. Default `en-US`. */
  locale: z.string().min(2).meta({ placeholder: 'en-US' }).optional(),
};

export const AssertionSchema = z.strictObject({
  op: AssertOpSchema,
  expected: z.string().optional(),
  saveTo: z.string().optional(),
  ...assertModifiers,
});

const WaitModeSchema = z.enum(['auto', 'none', 'custom', 'pageLoad', 'element', 'text', 'sleep']);

export const FlagsSchema = z.strictObject({
  leaveField: z.boolean().default(false),
  pressEnter: z.boolean().default(false),
  typeSlowly: z.boolean().default(false),
  clearBeforeSet: z.boolean().default(false),
});
export type WaitMode = z.infer<typeof WaitModeSchema>;

/** Parameters for non-auto waits: element/text take an expression, sleep takes `ms`. */
export const CustomWaitSchema = z.strictObject({
  kind: z.enum(['element', 'text', 'sleep', 'pageLoad', 'lightningIdle']),
  /** Element: a semantic target is not available here, so text/label to wait for. */
  value: z.string().optional(),
  ms: z.number().int().nonnegative().optional(),
});
export type CustomWait = z.infer<typeof CustomWaitSchema>;

export const WaitsSchema = z.strictObject({
  before: WaitModeSchema.default('auto'),
  after: WaitModeSchema.default('auto'),
  timeoutMs: z.number().int().positive().default(30000),
  pollMs: z.number().int().positive().default(100),
  /** Wait for the field to settle after `set` (dependent picklists, formula refresh). */
  waitForRefresh: z.boolean().default(false),
  beforeCustom: CustomWaitSchema.optional(),
  afterCustom: CustomWaitSchema.optional(),
});
export type Waits = z.infer<typeof WaitsSchema>;
export const StepOptionsSchema = z.strictObject({
  screenshot: z.enum(['never', 'onFailure', 'always', 'beforeAfter']).default('onFailure'),
  continueOnFail: z.boolean().default(false),
  retries: z
    .union([z.literal('inherit'), z.number().int().nonnegative()])
    .meta({ title: 'Retries' })
    .default('inherit'),
  disabled: z.boolean().default(false),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  /** Store the step's result (read value, record id, query rows…) in this test variable. */
  saveTo: z.string().meta({ title: 'Store result in variable' }).optional(),
  /** Scope of the `saveTo` variable; default `test`. */
  get saveScope() {
    return VariableScopeSchema.meta({ title: 'Result scope' }).optional();
  },
  scrollIntoView: z.boolean().default(true),
  highlight: z.boolean().default(false),
});
export type StepOptions = z.infer<typeof StepOptionsSchema>;

const stepBase = { id: StepIdSchema, label: z.string().optional() };

export const UiActionStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.action'),
  target: TargetSchema,
  /** Frame scope: act inside this frame (recorded steps only carry it when captured in one). */
  frame: FrameScopeSchema.optional(),
  interaction: InteractionSchema,
  value: ValueSchema.optional(),
  assertion: AssertionSchema.optional(),
  /** Read attribute / assert state: attribute name or state (visible, enabled, required, readOnly). */
  attribute: z.string().optional(),
  /** Context-menu item label (rightClick), drag target (dragTo). */
  menuItem: z.string().optional(),
  dragTarget: TargetSchema.optional(),
  flags: FlagsSchema.prefault({}),
  waits: WaitsSchema.prefault({}),
  options: StepOptionsSchema.prefault({}),
});
export type UiActionStep = z.infer<typeof UiActionStepSchema>;

const common = {
  waits: WaitsSchema.prefault({ before: 'none', after: 'none' }),
  options: StepOptionsSchema.prefault({}),
};

export const UiConnectStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.connect'),
  connection: NameSchema,
  ...common,
  // Login (session + browser launch + frontdoor) takes longer than a normal step.
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 120000 }),
});
export type UiConnectStep = z.infer<typeof UiConnectStepSchema>;

export const NavigateTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('app'), app: NameSchema }),
  z.strictObject({ kind: z.literal('objectHome'), object: ApiNameSchema }),
  z.strictObject({
    kind: z.literal('list'),
    object: ApiNameSchema,
    /** List view API name (`filterName`), e.g. `Recent`, `AllOpenLeads`. */
    filter: z.string().min(1).meta({ title: 'List view (API name)' }).optional(),
  }),
  z.strictObject({
    kind: z.literal('new'),
    object: ApiNameSchema,
    recordType: z.string().nullable().default(null),
  }),
  z.strictObject({
    kind: z.literal('record'),
    object: ApiNameSchema,
    /** Expression: literal id or `{variable}`. */
    recordId: z.string().min(1).meta({ title: 'Record ID', placeholder: '{LastRecordId}' }),
    mode: z.enum(['view', 'edit']).default('view'),
  }),
  z.strictObject({ kind: z.literal('url'), url: z.string().min(1) }),
  // Navigate history: reload, or go back / forward in the browser history.
  z.strictObject({ kind: z.literal('refresh') }),
  z.strictObject({ kind: z.literal('back') }),
  z.strictObject({ kind: z.literal('forward') }),
]);
export type NavigateTarget = z.infer<typeof NavigateTargetSchema>;

export const UiNavigateStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.navigate'),
  connection: NameSchema,
  to: NavigateTargetSchema,
  ...common,
});
export type UiNavigateStep = z.infer<typeof UiNavigateStepSchema>;

export const SfCreateStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.create'),
  connection: NameSchema,
  object: ApiNameSchema,
  /** Field API name → expression. */
  fields: z.record(z.string(), z.string()),
  ...common,
});
export type SfCreateStep = z.infer<typeof SfCreateStepSchema>;

export const SfQueryStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.query'),
  connection: NameSchema,
  soql: z.string().min(1).meta({ title: 'SOQL', multiline: true }),
  ...common,
});
export type SfQueryStep = z.infer<typeof SfQueryStepSchema>;

export const SfDeleteStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.delete'),
  connection: NameSchema,
  object: ApiNameSchema,
  /** Expression yielding one id, a list of ids, or `;`-separated ids. */
  ids: z.string().min(1).meta({ title: 'Record IDs', placeholder: '{LastRecordId}' }),
  ...common,
});
export type SfDeleteStep = z.infer<typeof SfDeleteStepSchema>;

/**
 * Where a variable lives. `step` and `group` last while that step or group runs (outside any
 * group, `group` is the test scope); `test` for the test run; `reusable`, `plan`, `env` outside it.
 */
export const VariableScopeSchema = z.enum(['test', 'reusable', 'plan', 'env', 'group', 'step']);
export type VariableScope = z.infer<typeof VariableScopeSchema>;

export const SetValuesStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('setValues'),
  values: z
    .array(
      z.strictObject({
        name: z.string().regex(/^[A-Za-z_][\w]*$/, 'Variable names are letters, digits and _'),
        expr: z
          .string()
          .meta({ title: 'Value', placeholder: 'Literal, {Variable} or {Function()}' }),
        scope: VariableScopeSchema.default('test'),
      }),
    )
    .min(1),
  ...common,
});
export type SetValuesStep = z.infer<typeof SetValuesStepSchema>;

export const AssertStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('assert'),
  actual: z.string(),
  op: AssertOpSchema,
  expected: z.string().optional(),
  message: z.string().optional(),
  ...assertModifiers,
  ...common,
});
export type AssertStep = z.infer<typeof AssertStepSchema>;

/** Handle Dialog: answers the next native dialog (alert / confirm / prompt) a later step raises. */
export const UiDialogStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.dialog'),
  response: z.enum(['accept', 'dismiss']).default('accept'),
  /** Expression; the dialog's message must equal it (trimmed), else the raising step fails. */
  expectedMessage: z.string().meta({ title: 'Expected message' }).optional(),
  /** Expression typed into a prompt dialog before accepting. */
  promptText: z.string().meta({ title: 'Prompt text' }).optional(),
  ...common,
});
export type UiDialogStep = z.infer<typeof UiDialogStepSchema>;

/** Longest Sleep (1 hour); the step timeout default sits above it. */
export const MAX_SLEEP_MS = 3_600_000;

export const SleepStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sleep'),
  ms: z
    .number()
    .int()
    .nonnegative()
    .max(MAX_SLEEP_MS)
    .meta({ title: 'Pause (ms)', placeholder: '1000' }),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: MAX_SLEEP_MS + 60_000 }),
});
export type SleepStep = z.infer<typeof SleepStepSchema>;

export const WaitUntilStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('waitUntil'),
  /** Expression polled until it is true, e.g. `{Count(rows) > 0}`. */
  condition: z.string().min(1).meta({ title: 'Condition', placeholder: '{Count(rows) > 0}' }),
  attempts: z.number().int().min(1).max(1000).meta({ title: 'Attempts' }).default(10),
  intervalMs: z
    .number()
    .int()
    .nonnegative()
    .max(600_000)
    .meta({ title: 'Interval (ms)' })
    .default(1000),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: MAX_SLEEP_MS + 60_000 }),
});
export type WaitUntilStep = z.infer<typeof WaitUntilStepSchema>;

export const UiPageMessageStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.pageMessage'),
  /** `toast`: the notification after save and similar actions; `pageError`: the form's or page's error box. */
  source: z.enum(['toast', 'pageError']).default('toast'),
  op: AssertOpSchema.default('contains'),
  /** Expression; not used by `empty` / `notEmpty`. */
  expected: z.string().meta({ title: 'Expected' }).optional(),
  ...assertModifiers,
  /** Close the toast after the check passes, so it does not cover later steps. */
  dismiss: z.boolean().default(false),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 15000 }),
});
export type UiPageMessageStep = z.infer<typeof UiPageMessageStepSchema>;

export const UiWindowStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.window'),
  /** `main`: the first window; `newest`: the last opened (waits for it); `close`: closes the current one and returns to main; `maximize`: viewport to the screen size. */
  action: z.enum(['main', 'newest', 'close', 'maximize']),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 15000 }),
});
export type UiWindowStep = z.infer<typeof UiWindowStepSchema>;

export const UiCloseTabsStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.closeTabs'),
  connection: NameSchema,
  /** `all`: every workspace tab (a clean console); `subtabs`: the sub-tabs of the active workspace tab. */
  scope: z.enum(['all', 'subtabs']).default('all'),
  ...common,
});
export type UiCloseTabsStep = z.infer<typeof UiCloseTabsStepSchema>;

export type LeafStep =
  | UiActionStep
  | UiConnectStep
  | UiNavigateStep
  | SfCreateStep
  | SfQueryStep
  | SfDeleteStep
  | SetValuesStep
  | AssertStep
  | SleepStep
  | UiDialogStep
  | WaitUntilStep
  | UiPageMessageStep
  | UiWindowStep
  | UiCloseTabsStep;

/** Page Context navigate: open the page first never, always, or only when the URL differs. */
export const PageNavigateSchema = z.enum(['never', 'always', 'ifUrlDiffers']);
export type PageNavigate = z.infer<typeof PageNavigateSchema>;

export interface UiPageContextStep {
  id: string;
  label?: string | undefined;
  type: 'ui.pageContext';
  connection: string;
  page: PageContext;
  /** Default `never`: only check the page. */
  navigate?: PageNavigate | undefined;
  /** Skips the whole container when true (leaves use `options.disabled`). */
  disabled?: boolean | undefined;
  steps: Step[];
}
export interface GroupStep {
  id: string;
  label?: string | undefined;
  type: 'group';
  name: string;
  disabled?: boolean | undefined;
  steps: Step[];
}
export type Step = UiPageContextStep | GroupStep | LeafStep;

type StepArray = z.ZodDefault<z.ZodArray<z.ZodType<Step, unknown>>>;

const UiPageContextObject = z.strictObject({
  ...stepBase,
  type: z.literal('ui.pageContext'),
  connection: NameSchema,
  page: PageContextSchema,
  navigate: PageNavigateSchema.optional(),
  disabled: z.boolean().optional(),
  get steps(): StepArray {
    return z.array(StepSchema).default([]);
  },
});

const GroupObject = z.strictObject({
  ...stepBase,
  type: z.literal('group'),
  name: NameSchema,
  disabled: z.boolean().optional(),
  get steps(): StepArray {
    return z.array(StepSchema).default([]);
  },
});

/** Discriminated on `type` so errors point inside the matching step instead of at the whole step. */
const StepUnion = z.discriminatedUnion('type', [
  UiPageContextObject,
  GroupObject,
  UiActionStepSchema,
  UiConnectStepSchema,
  UiNavigateStepSchema,
  SfCreateStepSchema,
  SfQueryStepSchema,
  SfDeleteStepSchema,
  SetValuesStepSchema,
  AssertStepSchema,
  SleepStepSchema,
  UiDialogStepSchema,
  WaitUntilStepSchema,
  UiPageMessageStepSchema,
  UiWindowStepSchema,
  UiCloseTabsStepSchema,
]);

export const UiPageContextStepSchema = UiPageContextObject as unknown as z.ZodType<
  UiPageContextStep,
  unknown
>;
export const GroupStepSchema = GroupObject as unknown as z.ZodType<GroupStep, unknown>;
// Cast: recursive input/output types differ because of defaults; the output is exactly `Step`.
// Legacy ids (pre-rename files) are mapped first, so loading then saving rewrites them.
export const StepSchema: z.ZodType<Step, unknown> = z.preprocess(
  migrateLegacyStep,
  StepUnion,
) as unknown as z.ZodType<Step, unknown>;

export const STEP_TYPES = [
  'ui.pageContext',
  'group',
  'ui.action',
  'ui.connect',
  'ui.navigate',
  'sf.create',
  'sf.query',
  'sf.delete',
  'setValues',
  'assert',
  'sleep',
  'ui.dialog',
  'waitUntil',
  'ui.pageMessage',
  'ui.window',
  'ui.closeTabs',
] as const;
export type StepType = (typeof STEP_TYPES)[number];

export function isContainer(step: Step): step is UiPageContextStep | GroupStep {
  return 'steps' in step;
}
