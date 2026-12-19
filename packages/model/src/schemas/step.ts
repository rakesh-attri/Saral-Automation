import { z } from 'zod';
import { ApiNameSchema, NameSchema, StepIdSchema } from './common';
import { migrateLegacyStep } from '../legacy';
import { PageObjectRefSchema } from './pageObjectRef';
import { LAYOUT_CHECKS } from '../layout';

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

/** ARIA roles a Salesforce control or a Smart locator names (M12a-5). */
export const ControlRoleSchema = z.enum([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'option',
  'treeitem',
  'heading',
]);
export type ControlRole = z.infer<typeof ControlRoleSchema>;

/** The labelled container a control is found in (M12a-5). */
export const ControlContainerSchema = z.strictObject({
  kind: z.enum(['modal', 'errorDialog', 'toast', 'card', 'section']),
  /** Modal title, card title or section heading; none for the error dialog and toasts. */
  label: z.string().min(1).optional(),
});
export type ControlContainer = z.infer<typeof ControlContainerSchema>;

/**
 * One locator of a Smart locator (M12a-5), what a user or a screen reader would name the element
 * by — never XPath, CSS, a position or a generated id:
 * - `role`: ARIA role and accessible name (`button` "Add task");
 * - `label`: the label of an input;
 * - `attr`: a stable attribute (`data-*`, `aria-label`, `name`, `title`, `placeholder`);
 * - `text`: the element's own visible text.
 */
export const SmartLocatorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('role'), role: ControlRoleSchema, name: z.string().min(1) }),
  z.strictObject({ kind: z.literal('label'), value: z.string().min(1) }),
  z.strictObject({
    kind: z.literal('attr'),
    name: z
      .string()
      .regex(
        /^(data-[a-z0-9-]+|aria-label|name|title|placeholder)$/,
        'A data-* attribute, aria-label, name, title or placeholder',
      ),
    value: z.string().min(1),
  }),
  z.strictObject({ kind: z.literal('text'), value: z.string().min(1).max(80) }),
]);
export type SmartLocator = z.infer<typeof SmartLocatorSchema>;

/** A Smart locator in words, for reports, the step card and the Saral Recorder. */
export function describeSmart(l: SmartLocator): string {
  switch (l.kind) {
    case 'role':
      return `role ${l.role} "${l.name}"`;
    case 'label':
      return `label "${l.value}"`;
    case 'attr':
      return `${l.name}="${l.value}"`;
    case 'text':
      return `text "${l.value}"`;
  }
}

/** Where a Smart locator looks: a labelled container, or a custom component by its tag. */
export const SmartScopeSchema = z.strictObject({
  kind: z.enum(['modal', 'errorDialog', 'toast', 'card', 'section', 'component']),
  /** Modal / card title, section heading; for `component` the component's tag (`c-task-board`). */
  label: z.string().min(1).optional(),
});
export type SmartScope = z.infer<typeof SmartScopeSchema>;

/** Semantic targets only — never raw XPath/CSS (selectors are resolved at run time by packages/locators). */
export const TargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('sfField'),
    object: ApiNameSchema,
    field: ApiNameSchema,
    section: z.string().nullable().default(null),
    /**
     * Where the field shows on a record page (M12a-5): the record form (default), the Record
     * header title, or a Highlights field of the highlights panel (compact layout). Header and
     * highlights fields are read-only: read / assert / click.
     */
    area: z.enum(['form', 'header', 'highlights']).optional(),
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
  /** List view table: the list view showing on the page (Row Scope, table asserts). */
  z.strictObject({ kind: z.literal('sfListView'), object: ApiNameSchema }),
  /**
   * Path stage (M12a-5): the path of a record page. With `stage`, a click selects that stage;
   * without it, read / assert compare the current stage.
   */
  /**
   * Salesforce control (M12a-5): a control of the standard Salesforce UI (Lightning base
   * components, SLDS modals, cards, sections, toasts, the "We hit a snag" error dialog) by its
   * role and accessible name, inside its labelled container. No selector.
   */
  z.strictObject({
    kind: z.literal('sfControl'),
    role: ControlRoleSchema,
    name: NameSchema,
    within: ControlContainerSchema.optional(),
  }),
  /**
   * Smart locator (M12a-5): an element no metadata describes (a custom component, a page part),
   * found by its best locator, with up to two Fallback locators tried in order when it fails.
   * `name` is the element's auto name (`Saral Tasks card · Add task`).
   */
  z.strictObject({
    kind: z.literal('smart'),
    name: NameSchema,
    locators: z.array(SmartLocatorSchema).min(1).max(3),
    within: SmartScopeSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('sfPath'),
    object: ApiNameSchema,
    stage: z.string().min(1).optional(),
  }),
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
  /** Row Scope: open the row's action menu and pick `menuItem`. */
  'rowAction',
  /** Table assert: `attribute` column / columnVisible / heading / rowCount. */
  'assertTable',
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
  /**
   * Expect save error (M12a-5): a click on Save passes when Salesforce shows a page or field error
   * (the "We hit a snag" dialog) and fails when the record saves. Set by the Saral Recorder when a
   * Check Salesforce message on the error follows the Save.
   */
  expectSaveError: z.boolean().default(false),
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
  /** `inherit` (default): the test's, plan's or project's Evidence screenshots setting. */
  screenshot: z
    .enum(['inherit', 'never', 'onFailure', 'always', 'beforeAfter'])
    .meta({ title: 'Screenshot' })
    .default('inherit'),
  /** Screenshot area: the visible window (default), the whole page, or the step's element. */
  screenshotArea: z
    .enum(['viewport', 'fullPage', 'element'])
    .meta({ title: 'Screenshot area' })
    .optional(),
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

/** Row Scope condition: a column compared with an expression using an assert operator. */
export const RowWhereSchema = z.strictObject({
  column: z.string().min(1),
  op: AssertOpSchema.default('equals'),
  value: z.string().default(''),
  ignoreCase: z.boolean().optional(),
});
export type RowWhere = z.infer<typeof RowWhereSchema>;

/**
 * Row Scope: the row of a table target (list view, related list, datatable, Page-object table)
 * the step acts on — by column values (`where`, all must hold) or by 1-based `index`.
 */
export const RowScopeSchema = z
  .strictObject({
    where: z.array(RowWhereSchema).optional(),
    /** 1-based row number; an expression. */
    index: z.string().min(1).optional(),
    /** Scroll / page through the table until a row matches. */
    paginate: z.boolean().default(true),
    /** Column to act on (read, assert, click) in the row; none = the row itself. */
    cell: z.string().min(1).optional(),
  })
  .refine((r) => (r.where?.length ?? 0) > 0 || r.index !== undefined, {
    message: 'Row Scope needs a where condition or a row index',
  });
export type RowScope = z.infer<typeof RowScopeSchema>;

export const TABLE_TARGETS = ['sfListView', 'sfRelatedList', 'poField'] as const;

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
  /** Row Scope: act on one row of the table `target` names. */
  row: RowScopeSchema.optional(),
  /** Table assert: the column `column` / `columnVisible` check. */
  column: z.string().min(1).optional(),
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
 * group, `group` is the test scope); `test` for the test run; `folder` for the tests of one
 * folder in a run, `run` for every test of the run; `reusable`, `plan`, `env` outside it.
 */
export const VariableScopeSchema = z.enum([
  'test',
  'reusable',
  'plan',
  'env',
  'group',
  'step',
  'folder',
  'run',
]);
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
  /**
   * `toast`: the notification after save and similar actions; `pageError`: the form's error
   * dialog ("We hit a snag"), page-level error box and field errors.
   */
  source: z.enum(['toast', 'pageError']).default('toast'),
  /**
   * Check Salesforce message (M12a-5): `check` asserts on the message (default), `read` only
   * reads it (the step output; *Store result in variable*), `close` closes the toast or the error
   * dialog.
   */
  action: z.enum(['check', 'read', 'close']).default('check'),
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

/** Check Page Layout: compares the record page's sections and fields with metadata, a Layout baseline file or a variable. */
export const UiCheckLayoutStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.checkLayout'),
  /** `metadata`: the page layout in the Metadata Cache; `file`: a Layout baseline file; `variable`: a baseline in a variable. */
  source: z.enum(['metadata', 'file', 'variable']).default('metadata'),
  /**
   * `source: metadata` on a Lightning record page (Dynamic Forms): the page's name. Default: the
   * page shown, else the app's page assignment.
   */
  lightningPage: z
    .string()
    .meta({ title: 'Lightning page', placeholder: 'Lead_Record_Page' })
    .optional(),
  /** Project path of the Layout baseline (expression), for `source: file`. */
  file: z
    .string()
    .meta({ title: 'Baseline file', placeholder: 'layouts/Lead.layout.yaml' })
    .optional(),
  /** Expression that gives the baseline, for `source: variable`. */
  variable: z.string().meta({ title: 'Variable', placeholder: '{LeadLayout}' }).optional(),
  checks: z
    .array(z.enum(LAYOUT_CHECKS))
    .meta({ title: 'Checks' })
    .default(['sections', 'fieldOrder', 'required', 'readOnly']),
  /** Fields left out of the comparison (API name or label). */
  ignoreFields: z.array(z.string()).meta({ title: 'Ignore fields' }).default([]),
  ...common,
  waits: WaitsSchema.prefault({ before: 'auto', after: 'none', timeoutMs: 30000 }),
});
export type UiCheckLayoutStep = z.infer<typeof UiCheckLayoutStepSchema>;

/** Capture Page Layout: reads the record page's sections and fields into a Layout baseline file and/or a variable (`saveTo`). */
export const UiCaptureLayoutStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.captureLayout'),
  /** Project path to write the Layout baseline to (expression); none: only the step output. */
  file: z
    .string()
    .meta({ title: 'Baseline file', placeholder: 'layouts/Lead.layout.yaml' })
    .optional(),
  ...common,
  waits: WaitsSchema.prefault({ before: 'auto', after: 'none', timeoutMs: 30000 }),
});
export type UiCaptureLayoutStep = z.infer<typeof UiCaptureLayoutStepSchema>;

export const UiCloseTabsStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.closeTabs'),
  connection: NameSchema,
  /** `all`: every workspace tab (a clean console); `subtabs`: the sub-tabs of the active workspace tab. */
  scope: z.enum(['all', 'subtabs']).default('all'),
  ...common,
});
export type UiCloseTabsStep = z.infer<typeof UiCloseTabsStepSchema>;

export const UiConsoleTabStepSchema = z
  .strictObject({
    ...stepBase,
    type: z.literal('ui.consoleTab'),
    connection: NameSchema,
    /**
     * `open`: open `record` (id expression) in a workspace tab, or a sub-tab of the active one with
     * `subtab`; `switch`: focus the workspace tab (or sub-tab) whose label matches; `close`: close it.
     */
    action: z.enum(['open', 'switch', 'close']),
    /** Tab label (open: optional check; switch / close: which tab). Expression. */
    tab: z.string().min(1).meta({ title: 'Tab label' }).optional(),
    /** Record id to open (expression). */
    record: z
      .string()
      .min(1)
      .meta({ title: 'Record ID', placeholder: '{LastRecordId}' })
      .optional(),
    subtab: z.boolean().default(false),
    ...common,
    waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 20000 }),
  })
  .refine((s) => (s.action === 'open' ? s.record !== undefined : s.tab !== undefined), {
    message: 'open needs a record; switch and close need a tab label',
  });
export type UiConsoleTabStep = z.infer<typeof UiConsoleTabStepSchema>;

// ---- M8: control flow, Reusable tests, data, Salesforce API -----------------------------------

/** Variable name written by a step (`as`, output mapping): letters, digits and _. */
export const VariableNameSchema = z
  .string()
  .regex(/^[A-Za-z_][\w]*$/, 'Variable names are letters, digits and _');

/** A file under `data/` with an optional sheet, A1 range and row filter. */
export const DataSourceSchema = z.strictObject({
  /** Project-relative path, e.g. `data/leads.xlsx`. */
  file: z
    .string()
    .regex(/^data\/.+\.(xlsx|csv|json)$/i, 'A file under data/ (.xlsx, .csv or .json)')
    .meta({ title: 'Data file', placeholder: 'data/leads.xlsx' }),
  /** xlsx: sheet name (default the first sheet). */
  sheet: z.string().min(1).meta({ title: 'Sheet' }).optional(),
  /** xlsx / CSV: A1 range whose first row is the header, e.g. `A1:C6`. */
  range: z
    .string()
    .regex(/^[A-Za-z]+\d+:[A-Za-z]+\d+$/, 'A1 range such as A1:C6')
    .meta({ title: 'Range', placeholder: 'A1:C6' })
    .optional(),
  /** Expression on the row's columns; rows where it is false are left out. */
  filter: z
    .string()
    .min(1)
    .meta({ title: 'Row filter', placeholder: '{Status = "Open"}' })
    .optional(),
});
export type DataSource = z.infer<typeof DataSourceSchema>;

export const FailStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('fail'),
  message: z.string().min(1).meta({ title: 'Message' }),
  ...common,
});
export type FailStep = z.infer<typeof FailStepSchema>;

export const BreakStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('break'),
  ...common,
});
export type BreakStep = z.infer<typeof BreakStepSchema>;

export const CallTestStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('callTest'),
  /** Project-relative path of the Reusable test. */
  test: z
    .string()
    .regex(/^tests\/.+\.test\.yaml$/, 'A test file under tests/')
    .meta({ title: 'Reusable test', placeholder: 'tests/reusable/CreateLead.test.yaml' }),
  /** Input name → expression. */
  inputs: z.record(z.string(), z.string()).default({}),
  /** Output name → variable in the caller (stored at `options.saveScope`, default test). */
  outputs: z.record(z.string(), VariableNameSchema).default({}),
  /** `shared`: reuse the caller's browsers and API sessions; `new`: own ones, closed afterwards. */
  session: z.enum(['shared', 'new']).default('shared'),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 3_600_000 }),
});
export type CallTestStep = z.infer<typeof CallTestStepSchema>;

export const SfReadStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.read'),
  connection: NameSchema,
  object: ApiNameSchema,
  recordId: z.string().min(1).meta({ title: 'Record ID', placeholder: '{LastRecordId}' }),
  /** Fields to read (default: all). */
  fields: z.array(ApiNameSchema).default([]),
  /** Field API name → expected value expression (equals). */
  expect: z.record(z.string(), z.string()).default({}),
  ...common,
});
export type SfReadStep = z.infer<typeof SfReadStepSchema>;

export const SfUpdateStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.update'),
  connection: NameSchema,
  object: ApiNameSchema,
  recordId: z.string().min(1).meta({ title: 'Record ID', placeholder: '{LastRecordId}' }),
  /** Field API name → expression. */
  fields: z.record(z.string(), z.string()),
  ...common,
});
export type SfUpdateStep = z.infer<typeof SfUpdateStepSchema>;

export const SfApexExecuteStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.apexExecute'),
  connection: NameSchema,
  code: z
    .string()
    .min(1)
    .meta({ title: 'Apex code', multiline: true, placeholder: "System.debug('hello');" }),
  /** Read the debug log back into the output. */
  captureLog: z.boolean().default(true),
  /** `userDebug`: USER_DEBUG lines; `all`: the whole log; anything else: a regular expression. */
  logFilter: z.string().min(1).meta({ title: 'Log filter' }).default('userDebug'),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 120_000 }),
});
export type SfApexExecuteStep = z.infer<typeof SfApexExecuteStepSchema>;

export const SfBulkStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.bulk'),
  connection: NameSchema,
  object: ApiNameSchema,
  operation: z.enum(['insert', 'update', 'upsert', 'delete']),
  /** Expression yielding a list of records (delete: records with Id, or ids). */
  records: z.string().min(1).meta({ title: 'Records', placeholder: '{rows}' }),
  externalIdField: ApiNameSchema.meta({ title: 'External ID field (upsert)' }).optional(),
  /** Pass even when some records fail (their errors are in the output). */
  allowPartial: z.boolean().default(false),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 600_000 }),
});
export type SfBulkStep = z.infer<typeof SfBulkStepSchema>;

export const SfConvertLeadStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.convertLead'),
  connection: NameSchema,
  leadId: z.string().min(1).meta({ title: 'Lead ID', placeholder: '{LastRecordId}' }),
  /** A converted Lead status (default: the org's first converted status). */
  convertedStatus: z.string().min(1).meta({ title: 'Converted status' }).optional(),
  createOpportunity: z.boolean().default(true),
  ...common,
});
export type SfConvertLeadStep = z.infer<typeof SfConvertLeadStepSchema>;

export const SfApprovalStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.approval'),
  connection: NameSchema,
  action: z.enum(['submit', 'approve', 'reject']),
  recordId: z.string().min(1).meta({ title: 'Record ID', placeholder: '{LastRecordId}' }),
  comment: z.string().meta({ title: 'Comment' }).optional(),
  ...common,
});
export type SfApprovalStep = z.infer<typeof SfApprovalStepSchema>;

export const SfRegisterCleanupStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('sf.registerCleanup'),
  connection: NameSchema,
  /** Expression yielding one id, a list, or records with Id. */
  ids: z.string().min(1).meta({ title: 'Record IDs', placeholder: '{RecordId}' }),
  ...common,
});
export type SfRegisterCleanupStep = z.infer<typeof SfRegisterCleanupStepSchema>;

export const UiFillFieldsStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('ui.fillFields'),
  /** Expression yielding a record (column → value). */
  row: z.string().min(1).meta({ title: 'Row', placeholder: '{DataRow}' }).default('{DataRow}'),
  /** Column → field API name; empty: columns that match a field API name or label. */
  fields: z.record(z.string(), ApiNameSchema).default({}),
  ...common,
  waits: WaitsSchema.prefault({ before: 'none', after: 'none', timeoutMs: 300_000 }),
});
export type UiFillFieldsStep = z.infer<typeof UiFillFieldsStepSchema>;

export const WriteExcelStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('writeExcel'),
  file: z
    .string()
    .regex(/^[^\\]+\.xlsx$/i, 'A project-relative .xlsx path with /')
    .meta({ title: 'Excel file', placeholder: 'results/leads.xlsx' }),
  sheet: z.string().min(1).meta({ title: 'Sheet' }).default('Sheet1'),
  /** Expression yielding a list of records (or one record). */
  rows: z.string().min(1).meta({ title: 'Rows', placeholder: '{rows}' }),
  mode: z.enum(['replace', 'append', 'update']).default('append'),
  /** update: expression on each existing row's columns; matching rows get the first record's values. */
  where: z.string().min(1).meta({ title: 'Update where' }).optional(),
  ...common,
});
export type WriteExcelStep = z.infer<typeof WriteExcelStepSchema>;

export const ReadFileStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('readFile'),
  /** Project-relative path or http(s) URL (expression). */
  source: z.string().min(1).meta({ title: 'File or URL', placeholder: 'data/notes.txt' }),
  ...common,
});
export type ReadFileStep = z.infer<typeof ReadFileStepSchema>;

export const ListCompareStepSchema = z.strictObject({
  ...stepBase,
  type: z.literal('listCompare'),
  expected: z.string().min(1).meta({ title: 'Expected list', placeholder: '{expectedRows}' }),
  actual: z.string().min(1).meta({ title: 'Actual list', placeholder: '{rows}' }),
  /** `match`: same rows in any order; `compare`: same rows in the same order. */
  mode: z.enum(['match', 'compare']).default('match'),
  /** Columns that identify a row (match mode); default: all compared columns. */
  keyColumns: z.array(z.string()).default([]),
  ignoreColumns: z.array(z.string()).default([]),
  ignoreCase: z.boolean().optional(),
  ...common,
});
export type ListCompareStep = z.infer<typeof ListCompareStepSchema>;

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
  | UiCheckLayoutStep
  | UiCaptureLayoutStep
  | UiCloseTabsStep
  | UiConsoleTabStep
  | FailStep
  | BreakStep
  | CallTestStep
  | SfReadStep
  | SfUpdateStep
  | SfApexExecuteStep
  | SfBulkStep
  | SfConvertLeadStep
  | SfApprovalStep
  | SfRegisterCleanupStep
  | UiFillFieldsStep
  | WriteExcelStep
  | ReadFileStep
  | ListCompareStep;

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
interface ContainerBase {
  id: string;
  label?: string | undefined;
  /** Skips the whole container when true (leaves use `options.disabled`). */
  disabled?: boolean | undefined;
  steps: Step[];
}
export interface IfStep extends ContainerBase {
  type: 'if';
  condition: string;
}
export interface ElseIfStep extends ContainerBase {
  type: 'elseIf';
  condition: string;
}
export interface ElseStep extends ContainerBase {
  type: 'else';
}
export type ForEachSource =
  | { kind: 'list'; expr: string }
  | { kind: 'query'; connection: string; soql: string }
  | ({ kind: 'data' } & DataSource);
export interface ForEachStep extends ContainerBase {
  type: 'forEach';
  over: ForEachSource;
  as: string;
  indexAs?: string | undefined;
}
export interface WhileStep extends ContainerBase {
  type: 'while';
  condition: string;
  maxIterations: number;
}
export interface SwitchStep extends ContainerBase {
  type: 'switch';
  value: string;
}
export interface CaseStep extends ContainerBase {
  type: 'case';
  values: string[];
}
export interface DefaultCaseStep extends ContainerBase {
  type: 'defaultCase';
}
export interface FinallyStep extends ContainerBase {
  type: 'finally';
}
export type ControlStep =
  | IfStep
  | ElseIfStep
  | ElseStep
  | ForEachStep
  | WhileStep
  | SwitchStep
  | CaseStep
  | DefaultCaseStep
  | FinallyStep;
export type ContainerStep = UiPageContextStep | GroupStep | ControlStep;
export type Step = ContainerStep | LeafStep;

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

/** A container step of `type` with extra fields; children in `steps`. */
function containerObject<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.strictObject({
    ...stepBase,
    type: z.literal(type),
    ...shape,
    disabled: z.boolean().optional(),
    get steps(): StepArray {
      return z.array(StepSchema).default([]);
    },
  });
}

const condition = z.string().min(1).meta({ title: 'Condition', placeholder: '{Status = "Open"}' });

export const ForEachSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('list'),
    /** Expression yielding a list (Salesforce Query rows, StringSplit, a data column…). */
    expr: z.string().min(1).meta({ title: 'List', placeholder: '{rows}' }),
  }),
  z.strictObject({
    kind: z.literal('query'),
    connection: NameSchema,
    soql: z.string().min(1).meta({ title: 'SOQL', multiline: true }),
  }),
  DataSourceSchema.extend({ kind: z.literal('data') }),
]);

const IfObject = containerObject('if', { condition });
const ElseIfObject = containerObject('elseIf', { condition });
const ElseObject = containerObject('else', {});
const ForEachObject = containerObject('forEach', {
  over: ForEachSourceSchema,
  as: VariableNameSchema.meta({ title: 'Item variable' }).default('Item'),
  indexAs: VariableNameSchema.meta({ title: 'Index variable' }).optional(),
});
const WhileObject = containerObject('while', {
  condition,
  maxIterations: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .meta({ title: 'Max iterations' })
    .default(100),
});
const SwitchObject = containerObject('switch', {
  value: z.string().min(1).meta({ title: 'Value', placeholder: '{Status}' }),
});
const CaseObject = containerObject('case', {
  values: z.array(z.string()).min(1).meta({ title: 'Values' }),
});
const DefaultCaseObject = containerObject('defaultCase', {});
const FinallyObject = containerObject('finally', {});

/** Container types: every step with child `steps`. */
export const CONTAINER_TYPES = [
  'ui.pageContext',
  'group',
  'if',
  'elseIf',
  'else',
  'forEach',
  'while',
  'switch',
  'case',
  'defaultCase',
  'finally',
] as const;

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
  UiCheckLayoutStepSchema,
  UiCaptureLayoutStepSchema,
  UiCloseTabsStepSchema,
  UiConsoleTabStepSchema,
  IfObject,
  ElseIfObject,
  ElseObject,
  ForEachObject,
  WhileObject,
  SwitchObject,
  CaseObject,
  DefaultCaseObject,
  FinallyObject,
  FailStepSchema,
  BreakStepSchema,
  CallTestStepSchema,
  SfReadStepSchema,
  SfUpdateStepSchema,
  SfApexExecuteStepSchema,
  SfBulkStepSchema,
  SfConvertLeadStepSchema,
  SfApprovalStepSchema,
  SfRegisterCleanupStepSchema,
  UiFillFieldsStepSchema,
  WriteExcelStepSchema,
  ReadFileStepSchema,
  ListCompareStepSchema,
]);

export const UiPageContextStepSchema = UiPageContextObject as unknown as z.ZodType<
  UiPageContextStep,
  unknown
>;
export const GroupStepSchema = GroupObject as unknown as z.ZodType<GroupStep, unknown>;
export const IfStepSchema = IfObject as unknown as z.ZodType<IfStep, unknown>;
export const ElseIfStepSchema = ElseIfObject as unknown as z.ZodType<ElseIfStep, unknown>;
export const ElseStepSchema = ElseObject as unknown as z.ZodType<ElseStep, unknown>;
export const ForEachStepSchema = ForEachObject as unknown as z.ZodType<ForEachStep, unknown>;
export const WhileStepSchema = WhileObject as unknown as z.ZodType<WhileStep, unknown>;
export const SwitchStepSchema = SwitchObject as unknown as z.ZodType<SwitchStep, unknown>;
export const CaseStepSchema = CaseObject as unknown as z.ZodType<CaseStep, unknown>;
export const DefaultCaseStepSchema = DefaultCaseObject as unknown as z.ZodType<
  DefaultCaseStep,
  unknown
>;
export const FinallyStepSchema = FinallyObject as unknown as z.ZodType<FinallyStep, unknown>;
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
  'ui.checkLayout',
  'ui.captureLayout',
  'ui.closeTabs',
  'ui.consoleTab',
  'if',
  'elseIf',
  'else',
  'forEach',
  'while',
  'switch',
  'case',
  'defaultCase',
  'finally',
  'break',
  'fail',
  'callTest',
  'sf.read',
  'sf.update',
  'sf.apexExecute',
  'sf.bulk',
  'sf.convertLead',
  'sf.approval',
  'sf.registerCleanup',
  'ui.fillFields',
  'writeExcel',
  'readFile',
  'listCompare',
] as const;
export type StepType = (typeof STEP_TYPES)[number];

export function isContainer(step: Step): step is ContainerStep {
  return 'steps' in step;
}

/** Loops: the steps a Break ends. */
export function isLoop(step: Step): step is ForEachStep | WhileStep {
  return step.type === 'forEach' || step.type === 'while';
}
