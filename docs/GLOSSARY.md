# SaralAutomation glossary

The single source of truth for product and feature names. New UI labels, step type ids, YAML keys,
code identifiers and docs take their names from this page. If a concept has no entry yet, add one
here in the same change.

Names we must not use are listed in `scripts/denylist.txt`; `pnpm brand:check` (part of
`pnpm lint` and CI) fails when one appears. Background: [legal/CLEAN-ROOM.md](legal/CLEAN-ROOM.md).

## Product

| Term | Meaning |
|---|---|
| **SaralAutomation** | The product. |
| **Studio** | The desktop IDE: project explorer, test editor, Metadata Explorer, runner, reports. |
| **Saral Recorder** | Live browser session plus side panel that turns right-clicks on Salesforce into steps. The name used in all UI text and user docs. |
| **Builder** | Internal name of the Saral Recorder in code and developer docs (`BuilderPanel`, `builder:*` IPC, `packages/engine/src/builder.ts`). Not used in UI text. |
| **Engine** | Headless runtime shared by Studio, the Saral Recorder and the CLI (`saral run`). |
| **Step Library** | The searchable list of step types to insert into a test. |

## Studio panels

| Term | Code / ids | Meaning |
|---|---|---|
| **Metadata Explorer** | `MetadataExplorer`, `openMetadataExplorer`, `.metadata-explorer` | Browse a connection's objects, fields, record types, layouts, apps and components. |
| **Metadata Cache** | `packages/metadata` SQLite store | Local copy of org metadata that the Metadata Explorer and the locators read. |
| **Sync Metadata** | `reloadMetadata` IPC, `ReloadCacheDialog`, modes `reconnect` / `changed` / `all` | Update the Metadata Cache from the org: *Reconnect only*, *Sync changed* (compare `LastModifiedDate`) or *Sync all*. Used in UI text instead of "reload" or "refresh cache". |
| **Validate Project** | `validateProject` (Studio), `saral lint` (CLI, M11) | Check every project file against its schema and its references (connection names, cached fields, legacy ids) and list the problems (M7.5). |
| **Record…** | `ToolbarPopover` (`Record options`) | Studio toolbar panel with the Saral Recorder connection, *Docked*, *Launch Saral Recorder* and *Record web page* (M12a-3). |
| **Project menu** | `RecorderMenu` with `label="Project menu"` | Studio toolbar menu (⋯) with *Proxy profiles…*, *Browser permissions…*, *Validate Project*, *Reload* and *Close project* (M12a-3). |
| **Layout check** | `layoutProblems()` in `e2e/renderer-harness.ts` | Test of a Studio screen at a screen size and display scaling: no sideways scrolling, no scroll area inside another, no clipped or overlapping controls, no text cut off without a tooltip (M12a-2, M12a-3). |
| **Visual baseline** | `e2e/__screenshots__/*-linux.png`, `pnpm visual` / `pnpm visual:update` | Stored screenshot of a Studio screen (size × theme) that CI compares against, made in the Playwright Docker image (M12a-3). |
| **Truncate** | `.truncate` class, `title` attribute | A long name (test, file, step title) shown on one line with an ellipsis and its full text in the tooltip (M12a-3). |
| **Find Usages** | `findUsages`, `project:findUsages`, `UsageList` | List the test steps that reference a field (Metadata Explorer, right-click a field) or a connection (Connections panel), plus Run as user connections and environments that name the connection. A click opens the test with the step selected. Unsaved edits of open tests count (M7.5). Since M8 also a step type (Step Library, right-click), a variable (Variables panel), a Reusable test and a data file (project explorer, right-click). |
| **Field drop** | `fieldDropTarget`, `fieldDropStep`, `application/x-saral-field` | Drag a field from the Metadata Explorer (docked beside the test editor with the *Metadata Explorer* button) onto a UI Page Context for the same object: adds a `ui.action` `set` with an `sfField` target and an empty value; never a selector (M7.5). |
| **Content assist** | `ExpressionInput`, `ExpressionContext`, `variablesInScope` | Suggestions while typing inside `{…}` in an expression field: variables in scope at that step, expression functions, keywords and cached field names; parse errors show under the field before save (M7.5). |
| **Test settings** | `TestSettings` | Form for the test-level fields: parameters, Test error mode, Reusable test inputs / outputs, Data source, Setup / teardown tests and Cleanup. Opened from the test editor toolbar (M8). |
| **Data file viewer** | `DataFileViewer`, `data:preview` | Read-only table of a file under `data/` (xlsx sheets, CSV, JSON): columns and the first rows (M8). |
| **Call by drag** | `application/x-saral-test`, `callDropStep` | Drag a test from the project explorer onto the step tree: adds a Call Test step with the called test's inputs (M8). |
| **Run view** | `RunView`, `run:start` / `run:event` IPC, `RunSetEvent` | Studio panel with one tab per run: the progress tree of each test with per-step status, duration and screenshots, data-row results, Stop, Rerun failed and the report links. Started with *Run* (open test), *Run folder* (explorer, right-click) or *Run selected* (explorer multi-select), with the chosen environment and browser (M9). |
| **Run target** | `RunTargetBar`, `runEnvironment`, `runBrowser` | The environment and browser pickers in the Studio header that every Run and Debug uses (M9). |
| **Stop** | `run:stop`, `RunControl.stop` | Ends a run: the running step's browser closes, the remaining steps and tests are reported as not run (M9). |
| **Rerun failed** | `run:rerunFailed`, `failedTests` | Starts a new run of the tests that failed or did not run in a finished run (M9). |
| **Debugger** | `RunControl`, `run:debug` IPC, `DebugToolbar` | Debug a test from the Run view: *Breakpoints* (click the dot before a step in the tree), *Continue*, *Step over* (a container or Call Test runs as one step), *Step into* (the next step, also inside a Reusable test), *Run to here*, *Pause* and *Pause on failure* (stop after a failed step). The Variables panel shows the paused run's variables (M9). |
| **Breakpoint** | test-editor gutter dot, `breakpoints` | A step where a debug run pauses before the step runs. Kept per test while Studio is open, not in the test file (M9). |
| **Edit and continue** | `RunControl.patch`, `run:patchStep` | While paused, change a step that has not run yet in this run (no child steps, same type) and continue with the edited step. The edit also goes to the open test (unsaved) (M9). |
| **Trace on failure** | `evidence.trace: off \| onFailure \| always` | A Playwright trace of the browser kept for failed tests (`trace-<connection>.zip` in the test's result folder); open it with `npx playwright show-trace` (M9). |
| **Video** | `evidence.video: off \| onFailure \| always` | A video of the browser per test, kept for failed tests or always. Played in the Run view and the HTML report (M9, M12a-6). |
| **Evidence** | `evidence: { screenshots, screenshotArea, video, trace }` on a test, plan or `saral.project.yaml`; `EvidenceSchema`, `resolveEvidence` | What a run keeps besides results: screenshots (`never \| onFailure \| always \| beforeAfter`), screenshot area (`viewport \| fullPage \| element`), video and trace (`off \| onFailure \| always`). The nearest setting wins: run options, then the step's Behaviour (screenshots), test, plan, project; defaults screenshots on failure, video off, trace on failure (M12a-6). |
| **Inherit** | step `options.screenshot: inherit` | Step screenshot setting that takes the test's, plan's or project's Evidence. Default for steps; a step saved earlier with `onFailure` is read as Inherit (M12a-6). |
| **Run options** | `ToolbarPopover` (`Run options`), run `evidence` | Evidence switches for the next runs only: *Screenshots on failure*, *Video*, *Trace*. They win over test, plan and project Evidence (M12a-6). |
| **Finish** | Saral Recorder header, `builder:finish` | Saves the test, stops recording, closes the Recorder browser and returns to Studio. Closing the Recorder any other way with unsaved changes asks Save / Discard / Cancel (M12a-6). |
| **Run report** | `packages/reporter`, `report.html`, `junit.xml`, `report.json`, `results.csv` | What a run writes into `results/runs/<run id>/`: an HTML report (summary, environment and browser, per-test and per-step results, errors, screenshots, data-row results, record ids, Recorder refusals), JUnit XML, JSON and a CSV results export (M9). |
| **Run history** | `ReportsBrowser`, `reports:list` | Studio list of the runs in `results/runs`, newest first, with *Open report*, *Compare runs* (two runs, test by test: fixed, broke, same, added, removed) and *Consolidate reports* (several runs into one report; per test the newest result wins) (M9). |
| **Session reuse** | `SessionStore`, `.saral/sessions/<connection>.<browser>.bin` | A run saves the browser's signed-in session per connection and browser, encrypted with a key kept in the OS keychain (`sessions/key`). The next run opens the org with it instead of logging in again, and logs in again when it expired (M9). |
| **Recorder refusal** | `.saral/recorder-log.jsonl`, `RecorderRefusal` | A right-click the Saral Recorder did not record because the page moved between aiming and clicking. Each refusal (reason and field) is listed in the panel's *Status history* and counted per test in the Run report (M9). |
| **Editor tabs** | `EditorTabs`, *Split right* | Open files as tabs above the editor; *Split right* shows a second tab beside the first (M9). |
| **Explorer filter** | `ExplorerFilter`, *All* / *Recent* / *Favourites* | Filter the project explorer by name, to recently opened files, or to files starred as favourites (kept per project on this computer) (M9). |
| **Object drop** | `application/x-saral-object`, `objectDropStep` | Drag an object from the Metadata Explorer onto the step tree: adds a Salesforce Create for it. A field dropped on a Salesforce Create / Update / Read step adds that field to the step (M8). |
| **New Test dialog** | `NewTestDialog`, `test:create` (`app`, `startPage`), `test:createFolder` | Creates a test: name, folder (or *New folder* inline), connection, *App* (from the org's apps in the Metadata Cache), optional *Start page* and *Launch Saral Recorder*. With a connection it adds the first steps (UI Connect, UI Navigate to the app, UI Page Context for the start page) and the Recorder opens there (M13a). |
| **Start page** | `startPage: { object, kind: new \| list \| record, recordId? }` | Where a new test starts recording: an object's New form, list view or a record (M13a). |
| **Run from step** | `run:start` `fromStepId`, *Run from here*, `builder:checkRunFrom` | Runs the selected step and every step after it; earlier steps are skipped, except UI Connect and the containers that hold the step (M13a). In the Saral Recorder's browser (the default) it starts on the page as the user left it: the user puts the page in the right state first. Before running, the page must match the step's UI Page Context (object and mode); otherwise the Recorder warns and offers *Run whole test instead*. With *Fresh browser*, the last UI Navigate before the step runs first. A variable only skipped steps set is unset, and using it fails with a message naming the skipped step (M12a-1b). |
| **Getting started** | `GettingStarted` | Panel on the Welcome screen with the five steps Connect → Sync Metadata → New Test → Record → Run (M13a). |
| **Connect to Salesforce** | `ConnectPrompt` | Button shown when a project has no connection; opens *Add connection* in the Connections panel (M13a). |
| **Setup guide** | `SetupGuide`, `onboarding:get` / `onboarding:set`, `ui-settings.json` `onboarding` | First-run wizard: Welcome → project → Connect to Salesforce → Test connection → Sync Metadata → Record your first test. *Skip setup* on every step; reopened from the Help menu (M12a-4). |
| **Browser login** | `connection:cliLoginWeb`, `loginWeb()` in `packages/metadata/src/sfCli.ts` | Connect by signing in to Salesforce in the system browser through the Salesforce CLI (`sf org login web`); Studio saves a CLI alias connection. No app setup (M12a-4). |
| **Use my own connected app** | Setup guide link to the OAuth Web form | The OAuth Web connection with the user's own External Client App client id (M12a-4). |
| **Record your first test** | Setup guide last step, `NewTestDialog` `initial` | Opens the New Test dialog filled in with the Sales app and the Lead New start page (M12a-4). |
| **Empty state** | `EmptyState` | What a panel shows when it has nothing yet (no connection, tests, metadata or runs): one sentence and one button for the next action (M12a-4). |
| **Help menu** | `HelpMenu`, `main/menu.ts`, `help:event` | Studio toolbar menu (?) and native Help menu: *Quick start*, *Setup guide…*, *Keyboard shortcuts*, *What's new*, *Report a problem…* (M12a-4). |
| **Quick start** | `docs/quick-start.md`, `QuickStartDialog` | The short guide from install to a first recorded and run test, including how adding steps works (M12a-4). |
| **Keyboard shortcuts** | `renderer/src/shortcuts.ts` | List of Studio and Saral Recorder key bindings (M12a-4). |
| **What's new** | `WhatsNewDialog`, `docs/CHANGELOG.md` | The latest CHANGELOG sections shown in Studio (M12a-4). |
| **Report a problem** | `ReportProblemDialog`, `reportBody()` | Dialog with app version, OS and recent messages, *Copy details* and *Open GitHub issue* (prefilled; no paths, no secrets) (M12a-4). |

## Saral Recorder side panel

| Term | Code / ids | Meaning |
|---|---|---|
| **Location** | `ElementTreeSection`, `data-testid="recorder-section-location"` | Section 1 (named *Element Tree* before M11.6). Where the step happens: page kind, object, mode, record type, breadcrumbs (modal, related list, frame). |
| **Element** | `ElementInfoSection`, `ElementInfo`, `data-testid="recorder-section-element"` | Section 2 (named *Element Info* before M11.6). What element: field picker, value type, metadata chips, locator candidates. |
| **Action** | `InteractionSchema` values, `data-testid="recorder-section-action"` | Section 3. What to do with the element; the list is filtered by target type. |
| **Timing** | `WaitsSection`, `data-testid="recorder-section-timing"` | Section 4 (named *Waits* before M11.6): waits before and after the step. |
| **Behaviour** | `OptionsSection`, `data-testid="recorder-section-behaviour"` | Section 5 (named *Options* before M11.6): how the step runs (screenshots, error handling, disabled and similar options). |
| **Step card** | `StepCard`, `ActionPicker`, `ValueInput`, `AssertEditor` | The step editor of the Saral Recorder since M12a-2: the element as `Object · Field label` (icon by field type), the action as segmented buttons, the value input for the field's type (picklist list, date, lookup, checkbox, text) and, for *Assert*, the check, the expected value and *Use current value*. Everything else is under *Advanced* (M12a-2). |
| **Advanced** | `AdvancedSection`, `advancedSummary()` | Collapsed part of the step card holding Location, Element, Action options, Timing and Behaviour, with a one-line summary such as `Lead, new · no waits · stop on error` (M12a-2). |
| **Use current value** | `builder:readValue` | Assert button that fills the expected value with what the field shows in the Recorder's browser now, read at run time through the locators (M12a-2). |
| **Start a new page section** | `wrap` on `builder:add` | Location option: put the step in a new UI Page Context step instead of the current one (named *Wrap in new Page Context step* before M12a-2). |
| **Save step** | `run: false` on `builder:add` | Save the drafted step without running it (named *Add* before M12a-2). |
| **Save & Run** | `run: true` on `builder:add` / `builder:rerun` | Save the drafted step, then execute it through the Engine in the same browser; Enter key. After saving, the editor closes and the new step is highlighted in the step tree (named *Add & Run* for new steps before M12a-2). |
| **Quick add** | `__saralQuickAdd` binding, `setValue` / `addAssertion` / `clickElement` capture actions, `builder:quickAdd` | Right-click a field in the Recorder's browser and choose *Set value…*, *Assert value…* or *Click*: a small popover next to the field shows the value input (for *Assert value…* filled with the current value) and *Save & Run*; *More options* opens the step in the step card instead. *Open in Recorder* (named *Add to test* before M12a-2) opens the step card directly (M12a-2). |
| **Capture badge** | `__saralRecorder.badge` | Label on the right-clicked element in the Recorder's browser naming what was captured (`Last Name · Set`) (M12a-2). |
| **Recording markers** | `__saralRecorder.mark`, `showMarkers` | Numbered dots on the elements of the current page that already have a step (numbered in step order within the page's UI Page Context); after *Save & Run* the new step's marker flashes a check mark or a cross (M12a-2). |
| **Recording status** | `builder.enabled`, `builder:setRecording` | *Recording* or *Paused* in the Docked Recorder header; *Pause recording* turns the hover highlight and right-click menu off (M12a-2). |
| **Re-run Step** | `builder:rerun`, `ExistingStep` | Load an existing step into the side panel, edit it, then replace it in place and execute it again in the same browser (M7.5). The step tree action is *Re-run Step*; the side panel then shows **Save** (replace only) and **Save & Run** (replace and execute; Enter). One undo entry. |
| **Variables panel** | `VariablesPanel` | Lists the session's variables (name, scope, value) and the last step's output; password variables show masked (M7.5). |
| **Docked Recorder** | `RecorderWindow`, `recorder:dock` / `recorder:undock` / `recorder:state` IPC, `#recorder` route | The Saral Recorder in its own compact window on the right of the screen, with the Salesforce browser on the left, side by side and sized to the screen. Shows one header (test name, *Recording* / *Paused*, *Run test* and the *More* menu), the step tree (resizable), the step card and a footer with *Save & Run*, *Save step* and *Cancel*. *Run from here*, *Fresh browser*, *Record clicks*, *Auto page steps*, *Variables*, *Status history*, *Undock* (puts the panel back into Studio) and *Open in Studio* (brings the main window forward) are in the *More* menu (M13a; layout M12a-2). |
| **Recorder split** | `recorderSplit` in `userData/ui-settings.json` | The share of the screen width the browser takes while the Recorder is docked (default 0.68). Kept when the user resizes the Docked Recorder (M13a). |
| **Auto page steps** | `builder:setAutoNav` | While on, a page change in the Recorder's browser adds its UI Navigate / UI Page Context steps without a proposal card (M13a). |
| **Fresh browser** | `run:start` `inRecorder: false`, `saral.recorderFreshBrowser` (localStorage) | Docked Recorder option for *Run test* and *Run from here*. Off (default): the run drives the Saral Recorder's own browser, already signed in and left open, with recording muted while it runs. On: the run opens a new browser, like a run from Studio (M12a-1). |
| **Continue recording** | `continueRecording` (Workspace), `onContinueRecording` (explorer), `builder:launch` with `replay` | Opens an existing test in the Saral Recorder (docked by default) on the connection of its UI Connect step; its first UI Navigate steps run so the browser opens where the test starts, and new steps go after the selected step. In the test's right-click menu in the explorer and in the Studio toolbar (M12a-3). |
| **Browser closed** | `closed` builder event with `reason: 'browser'` | The Saral Recorder's browser was closed: recording stops quietly (no error dialog), the Docked Recorder window closes, and Studio says so and points to *Continue recording* (M12a-3). |
| **Go to (navigation item)** | `navItem` capture field, `navTo` draft field, `navObject()` | *Click* or *Open in Recorder* on an item of the app's navigation bar (the Leads tab) records a UI Navigate to the object's home and runs it, instead of a page-object element (M12a-3). |
| **Toast check** | `toast` capture / draft field, `assertToast` | *Assert value…* on a toast adds a Check Salesforce message step (toast contains the text read at the right-click). It counts as passed from that reading and is not run again, since the toast has closed by then; in a test run it waits for the toast (M12a-3). |
| **Running indicator** | `Running step` status, `builder:stopStep`, `__saralStopStep` binding, `BuilderSession.stopStep()` | While Save & Run runs a step, the step card and the Quick add chip show `Running · 2.4 s` and *Stop*. Stop ends the step at once; it waits no more and does not act on the page afterwards (M12a-5). |
| **Step timing** | step result `timing: { waitMs, actionMs }`, Status history entry `… · wait 120 ms · action 340 ms` | How long a step waited (before / after waits) and how long it acted (finding the element and acting on it). Each Save & Run adds a Status history line; over 3 s is marked *Slow* (M12a-5). |
| **Failure summary** | test result `failure: { kind: step \| browserClosed \| timeout \| engine, text, stepId, screenshot }`, `failureSummary()`, `FailureSummaryView` | Why a run failed, shown in the Docked Recorder and the Run view instead of a bare "Run failed": the failing step's name, error and screenshot (*Show step* selects it), or the cause outside the steps in plain words — the browser closed, a time-out, or *Saral could not run the test* with the reason (M12a-5). |
| **Self-closing click** | `settled` step outcome | A click whose element goes away (a close button, a link that navigates) counts as done at once, without waiting for the page to go idle (M12a-5). |
| **Locator spot** | `__saralRecorder.spot`, `AttachedRecorder.spot` | *Test locator* outlines the matched element with a short label (`Found · 1 match`) for about 2.5 s; it replaced an overlay that showed the selector and stayed on the page (M12a-3). |

## Steps and YAML

| Term | Id / key | Meaning |
|---|---|---|
| **UI Page Context** | `type: ui.pageContext` (`UiPageContextStep`) | Container step that declares the page its child UI steps act on, and checks that page is showing. |
| **Select by position** | `interaction: selectByPosition` | Pick the option at a 0-based position (picklist, combobox, radio), skipping `--None--`. |
| **Leave field** | `flags.leaveField` | Press Tab after setting a value, so the field loses focus and dependent logic runs. |
| **Reusable test** | test `reusable: true`, `inputs`, `outputs` | A test called from another test by a Call Test step, with input and output parameters (M8). Its `inputs` (name → `default`, `required`) are set in the call's `reusable` scope; its `outputs` are read from there when it ends. |
| **Row Scope** | `row: { where \| index, paginate }` on `ui.action` with a table target | A step that acts on one row of a table: a list view, a related list, a `lightning-datatable` or a Page-object table. The row is found by column values (`where: [{ column, op, value }]`, assert operators) or by a 1-based `index`; with `paginate: true` the locators scroll or page through the table until a row matches (M10). |
| **Cell** | `cell: <column>` on a Row Scope step | The column of the scoped row the step reads, asserts or clicks (a link in a cell opens its record) (M10). |
| **Row action** | `interaction: rowAction`, `menuItem` | Opens the row's action menu (the last-column menu button) and picks the item by label, e.g. *Edit*, *Delete* (M10). |
| **List view table** | `target.kind: sfListView`, `object` | The table of the list view showing on the page, a target for Row Scope and table asserts (M10). |
| **Record header** | `target: { kind: sfField, area: header }`, region `header`, strategy `recordHeader` | The title of a record page (the compact layout's first field, Name for a Lead). The Saral Recorder records *Assert value…* and *Click* on it; it only shows a value, so it is never set (M12a-5). |
| **Highlights field** | `target: { kind: sfField, area: highlights }`, strategy `highlightsLabel` | A field of the highlights panel under the record header, found by its compact layout label. Read, assert or click only (M12a-5). |
| **Compact layout** | `MetadataService.compactLayout(object)`, UI API `layoutType=Compact` | The fields a record page shows in its header and highlights panel, kept in the Metadata Cache (M12a-5). |
| **Path stage** | `target: { kind: sfPath, object, stage? }`, strategy `pathStage` | The path of a record page. With `stage`, *Click* selects that stage; without it, *Assert value…* checks the current stage (M12a-5). |
| **Record action** | `target: { kind: sfAction, name }` (`Global.NewCase`, `Submit`), action `source: quickAction` | A button of the record page's actions (quick actions and standard buttons), named by its API name from the page's selection marker, not its label (M12a-5). |
| **Related list header** | `target: { kind: sfRelatedList }` without a Row Scope, strategy `relatedListHeader` | The title link of a related list card: *Click* opens the list, *Assert value…* checks its title. Rows still need a Row Scope (M12a-5). |
| **Table assert** | `interaction: assertTable`, `attribute: column \| columnVisible \| heading \| rowCount`, `column` | Assert on a whole table: the values of one column (`;`-joined, in order), whether a column shows, the table heading, or the number of rows (M10). |
| **Tooltip** | `attribute: tooltip` on *Read attribute* / *Assert state* | Hover the element and read the tooltip it shows (help text bubble or `title`) (M10). |
| **Console Tab** | `type: ui.consoleTab`, `action: open \| switch \| close`, `tab`, `record`, `subtab` | Step for console apps: open a record (by URL or id) in a new workspace tab or sub-tab, switch to a workspace tab or sub-tab by its label, or close it (M10). |
| **Page object** | `pageobjects/**/*.po.yaml`, `PageObjectSchema` | A declarative file that names the elements and tables of a page the Metadata Cache does not describe: a Visualforce page, an Experience Cloud page, an external web page or a custom component. It holds only locators, never code that runs in Studio or the Engine (M10). The sub-folders under `pageobjects/` are its folder (namespace). |
| **Page-object element** | `elements[]`: `name`, `locators`, `valueType`, `waits` | One named element of a Page object. A step targets it with `target: { kind: poField, pageObject: { path, element } }` (M10). |
| **Locator kind** | `locators[].kind: id \| label \| text \| css \| xpath \| js \| shadowPath` | How a Page-object element is found. The list is ranked: the first locator that matches exactly one visible element wins. `js` is a script string evaluated only inside the browser page (it returns the element); `shadowPath` is a list of CSS selectors, one per shadow root, from the custom component host down to the element (M10). |
| **Smart locator** | `target: { kind: smart, name, locators, within? }`, `SmartLocatorSchema` (`role` \| `label` \| `attr` \| `text`), `within.kind: … \| component`, strategy `smartLocator` | How the Saral Recorder targets an element no metadata or Salesforce pattern describes (a custom LWC, a page part): the element's best locator plus up to two Fallback locators, stored in the step. Each is what a user or a screen reader names the element by — role and accessible name, label, a `data-*` / `aria-label` / `name` / `title` / `placeholder` attribute, its own short text — inside its labelled container or custom component, and matched exactly one element when it was recorded. Never XPath, CSS, a position, a generated or record id, or a value of the record on the page. No page-object form is needed (M12a-5). |
| **Auto name** | Smart locator `name`, `smartName()` | The Smart locator's name from where the element is and what it is called: `Saral Tasks card · Add task`, `Lead page · Print`. Shown in the step tree, editable under *Advanced* (M12a-5). |
| **Fallback locator** | `locators[1..2]` of a Smart locator; page-object element `locators[1..]` | A locator tried, in order, when the ones before it find nothing or more than one element (M12a-5). |
| **Locator healed** | step result `locator: { strategy, matchedIndex, healed, matched }`, `LocatorUse` | A run where a Fallback locator found the element because the primary failed. The Run view and the Run report say which one matched (M12a-5). |
| **Update locator** | `test:updateLocator`, `updateLocator()`, Run view *Update locator* | After Locator healed: the locator that matched becomes the primary — in the step's Smart locator (one undoable edit of the open test) or in the page-object element (saved to its file) (M12a-5). |
| **Save to page object** | Step card *Save to page object* (Smart locator steps), `PoElementForm`, `suggestPoPath()`, `smartElementName()` | Keeps a Smart locator's element in a page object for reuse: the form opens with a suggested file (`pageobjects/lead/LeadRecord.po.yaml`, `SaralRowTable.po.yaml` for a component) and element name (`addTaskButton`); the step then targets it (M10, on demand since M12a-5). |
| **Variable suggestion** | `suggestVariable()`, Quick add `suggestion`, draft `suggestedVariable` | When the value to assert or set is the value of a variable (a test parameter, an earlier step's result), the Saral Recorder offers `{LeadName}` instead of the text, with *Use the text instead* (M12a-5). |
| **Page-object table** | `tables[]`: `name`, `locators`, `row`, `header`, `columns` | A table mapping in a Page object: where the table is, how its rows and header cells are found, and its column names, so Row Scope steps work on it (M10). |
| **Component mapping** | Page-object element with a `shadowPath` locator | How a custom LWC, Screen Flow or OmniStudio component is reached: through its shadow roots, named in the Page object (M10). |
| **Test locator** | `builder:testLocator`, *Test locator* button | In the Saral Recorder, count how many visible elements a locator candidate matches on the live page now (M6; Page-object candidates since M10). |
| **New page-object element** | `builder:poElement`, *Save to page object* | In the Saral Recorder, an element that is not a Salesforce field gets ranked locator candidates (id, label, text, CSS, XPath, JS); the user picks or edits them, names the element and saves it into a new or existing Page object; the step then targets it (M10). |
| **Add required fields** | `builder:addRequired`, *Add required fields* | In the Saral Recorder, add a `ui.action` `set` step (empty value) for every required field of the page's layout that has no step yet, from the Metadata Cache (M10). |
| **Web connection** | connection `auth: web`, `url` | A connection to a non-Salesforce web site: the UI Connect step opens `url` in a plain browser, with no sign-in (M10). |
| **Classic mode** | connection `ui: lightning \| classic` | Which Salesforce UI a connection opens. `classic` opens Salesforce Classic and the locators use the Classic page layout markup (M10). |
| **Run as user** | connection `runAs: { via, user }` | A connection that signs in as another org user through an admin connection's session, instead of storing that user's credentials (M7.5). |
| **Site user** | `runAs: { via, user, site }` | A Run as user connection that opens an Experience Cloud site (by site name) as a site member (customer or partner user) instead of the Lightning app (M7.5). |
| **Password variable** | `{ type: password, key }` in test `parameters` or environment `variables` | A variable whose value comes from the OS keychain (ref `variables`, set under *Password variables* in the Connections panel) or `SARAL_SECRET_VARIABLES_<KEY>` in CI, and is masked as `***` in logs, step labels, step results and reports. The project files hold only the key (M7.5). |
| **Page Context navigate** | `navigate: never \| always \| ifUrlDiffers` on `ui.pageContext` | Whether a UI Page Context opens its page before checking it: never, always, or only when the current URL is a different page (M7.5). |
| **Sleep** | `type: sleep` | Step that pauses for a fixed time (`ms`). The same pause as the `sleep` custom wait, as its own step (M7.5). |
| **Wait until** | `type: waitUntil` | Step that polls an expression until it is true, with `attempts` and `intervalMs`, then fails with the condition in the message (M7.5). |
| **Result scope** | `options.saveScope`, Set Values `scope`: `step \| group \| reusable \| test \| folder \| run \| plan \| env` | Where a stored result or variable lives. `step` lasts while its step runs, `group` while its group (or loop iteration, or branch) runs, `reusable` while the current Call Test runs (outside a call it is the test scope), `test` for the whole test run including the tests it calls (default), `folder` is shared by the tests of one folder in a run, `run` by every test of a run (M7.5, M8, M9). |
| **Screenshot area** | `options.screenshotArea: viewport \| fullPage \| element` | What a step screenshot shows: the visible window (default), the whole page, or the element the step acted on (field area) (M9). |
| **Handle Dialog** | `type: ui.dialog` (`response: accept \| dismiss`, `expectedMessage`, `promptText`) | Step that answers the next native browser dialog (alert, confirm, prompt) raised by a later step. A message that does not match fails the step that raised the dialog (M7.5). |
| **Navigate history** | `ui.navigate` `to.kind: refresh \| back \| forward` | Reload the current page, or go back / forward in the browser history (M7.5). |
| **UI Window** | `type: ui.window`, `action: main \| newest \| close \| maximize` | Step that switches UI steps to the main (first) or newest browser window, closes the current one and returns to main, or sizes the viewport to the screen. Goes between UI Page Contexts, like UI Navigate (M7.5). |
| **Console tab** | `page.consoleTab: primary \| subtab` on `ui.pageContext` | In console apps, the workspace tab's own record (`primary`) or its newest sub-tab (`subtab`); the UI Page Context focuses it before checking the page (M7.5). |
| **Close Console Tabs** | `type: ui.closeTabs`, `scope: all \| subtabs` | Step that closes every console workspace tab (a clean console) or the sub-tabs of the active one (M7.5). |
| **Check Salesforce message** | `type: ui.pageMessage`, `source: toast \| pageError`, `action: check \| read \| close` | Step that checks (assert operators), reads (step output, *Store result in variable*) or closes a Salesforce message: the toast (also one that already closed since the last check), or the form's errors — the "We hit a snag" error dialog, the page-level error box and field errors. *Assert value…* on a toast or on the error dialog in the Saral Recorder adds it. `dismiss` closes the toast after a check. Named *Page Message* before M12a-5 (M7.5, M12a-5). |
| **Expect save error** | `flags.expectSaveError` on a `ui.action` click on Save | The Save passes when Salesforce refuses it (error dialog, field errors) and fails when the record saves; its output is the errors. The Saral Recorder sets it when a Check Salesforce message on the error is recorded right after a Save that Salesforce refused, in the same undo entry (M12a-5). |
| **Salesforce control** | `target: { kind: sfControl, role, name, within? }`, `within.kind: modal \| errorDialog \| toast \| card \| section`, strategies `controlRole` / `controlLabel` | A control of the standard Salesforce UI (Lightning base components and SLDS patterns: modals, cards, sections, toasts, the error dialog) by its role and accessible name inside its labelled container — *Close error dialog* in the error dialog, *New* in the *Contacts* card. No selector is stored. Elements of custom components get a Smart locator instead (M12a-5). |
| **Assert state** states | `attribute: visible \| enabled \| required \| readOnly \| focused \| inView \| validationMessage \| picklistOptions` | What *Assert state* / *Read attribute* check on a field. `validationMessage` is the field's inline error; `picklistOptions` (`;`-joined) is compared with the Metadata Cache unless an expected value is given (M7.5). |
| **Page record** | `page.recordId` on `ui.pageContext` | Expression for the record a record-page UI Page Context opens when it navigates; default `{RecordId}` (M7.5). |
| **Frame scope** | `frame: { url }` on `ui.action` | The frame a UI step acts in, by URL path (no origin, query or hash), as the Saral Recorder captured it. The locators resolve the target inside that frame; with no Frame scope they use the top page (M7.5). |
| **Compare operators** | assert `op: lessThan \| lessOrEqual \| greaterThan \| greaterOrEqual`, `ignoreCase`, `locale` | Numeric comparisons in Assert steps and `ui.action` asserts. Numbers are read in `locale` (default `en-US`), so `1.234,5` is 1234.5 under `de-DE`. `ignoreCase` applies to the text operators (M7.5). In the Action section: *Ignore case* (text operators) and *Number locale* (compare operators). |
| **Test error mode** | test `onError: inherit \| skip \| continue` | What a test does after a failed step: `skip` the remaining steps, `continue` with them (the test still fails), or `inherit` the run's setting (default `skip`) (M7.5). |
| **If / Else if / Else** | `type: if \| elseIf \| else`, `condition` | Containers that run their steps when `condition` is true. An Else if or Else directly follows an If or Else if and runs only when no earlier branch of the chain ran (M8). |
| **For Each** | `type: forEach`, `over: { kind: list \| query \| data }`, `as`, `indexAs` | Container that runs its steps once per item: of a list expression (`{rows}` from Salesforce Query), of a SOQL query, or of the rows of a data file. The item is in `as` (default `Item`), its 0-based position in `indexAs`, both in the iteration's group scope (M8). |
| **While** | `type: while`, `condition`, `maxIterations` | Container that runs its steps while `condition` is true; fails after `maxIterations` (default 100) as a guard against endless loops (M8). |
| **Switch / Case / Default case** | `type: switch \| case \| defaultCase`, `switch.value`, `case.values` | `switch` holds only `case` and `defaultCase` containers; the first case with a value equal to the switch value runs, else the default case (M8). |
| **Break** | `type: break` | Ends the innermost For Each or While (M8). |
| **Fail** | `type: fail`, `message` | Fails the step with the message, which fails the test (M8). |
| **Finally** | `type: finally` | Container that always runs when its step list ends, also after a failed step, a Fail or a Break before it. Last in its list (M8). |
| **Call Test** | `type: callTest`, `test`, `inputs`, `outputs`, `session: shared \| new` | Runs a Reusable test (path from the project root) with input expressions and copies its outputs (output → variable). `shared` reuses the caller's logged-in browsers and API sessions; `new` opens its own and closes them after (M8). |
| **Setup / teardown tests** | test `setup`, `teardown` (test paths) | Tests run before the test's steps and after them (teardown always runs), as calls that share the session (M8). |
| **Data source** | test `data: { file, sheet, range, filter, session }` | Binds a test to a file under `data/` (xlsx, CSV, JSON): the test runs once per row, with the row's columns as variables plus `DataRow` and `DataRowNumber`. `range` is A1 notation (`A1:C6`, header row first), `filter` an expression on the row's columns. `session: shared` (default) keeps one browser for all rows. Each row gets its own result (M8). |
| **Data row** | variables `DataRow`, `DataRowNumber` | The current row (record of column → value) and its 1-based number in a data-driven run (M8). |
| **Fill Fields** | `type: ui.fillFields`, `row`, `fields` | UI step that sets every field of the page whose API name or label matches a column of a row (default `{DataRow}`), or the columns mapped in `fields` (column → field API name) (M8). |
| **Write Excel** | `type: writeExcel`, `file`, `sheet`, `rows`, `mode: replace \| append \| update`, `where` | Writes a list of records to a sheet: replaces it, appends rows, or updates the rows where `where` (an expression on the row's columns) is true (M8). |
| **Read File** | `type: readFile`, `source` | Reads a text file (project path) or an http(s) URL into the step output (M8). |
| **List Compare** | `type: listCompare`, `expected`, `actual`, `mode: match \| compare`, `keyColumns`, `ignoreColumns` | Compares two lists of records: `match` needs the same rows in any order, `compare` the same rows in order; differences fail the step and are its output (M8). |
| **Salesforce Read** | `type: sf.read`, `recordId`, `fields`, `expect` | Reads one record by id through the API; `expect` (field → expression) asserts field values (M8). |
| **Salesforce Update** | `type: sf.update` | Updates one record's fields through the API (M8). |
| **Apex Execute** | `type: sf.apexExecute`, `code`, `captureLog`, `logFilter: userDebug \| all \| <regex>` | Runs anonymous Apex; a compile or run error fails the step. With `captureLog` the debug log is read back and filtered (default: `USER_DEBUG` lines) into the output (M8). |
| **Bulk Load** | `type: sf.bulk`, `operation: insert \| update \| upsert \| delete`, `records` | Loads a list of records with the Bulk API 2.0; any failed record fails the step unless `allowPartial` (M8). |
| **Convert Lead** | `type: sf.convertLead` | Converts a Lead through the API; output holds the new Account, Contact and Opportunity ids (M8). |
| **Approval** | `type: sf.approval`, `action: submit \| approve \| reject` | Submits a record for approval, or approves / rejects its pending work item (M8). |
| **Cleanup** | test `cleanup: auto \| off`; `type: sf.registerCleanup` | Records created by Salesforce Create, Bulk Load (insert) and Convert Lead, plus ids given to Register Cleanup (records made in the UI), are deleted in reverse order when the test (or data row) ends, unless `cleanup: off` (M8). |
| **Save detection** | `waitForSaveOutcome` (`packages/engine/src/save.ts`), `via: toast \| url \| header` | After a click on Save, the first of these counts as saved: a success toast, the record id in the URL, or the record header with no form open. A page error box or a field error that stays counts as failed, with the messages. Used by the Engine and the Saral Recorder (M13a). |
| **Check Page Layout** | `type: ui.checkLayout`, `source: metadata \| file \| variable`, `checks`, `ignoreFields` | UI step that reads the record page's sections and fields (order, required, read-only) and compares them with the layout in the Metadata Cache, a Layout baseline file or a variable. Every difference is listed in the step error and output (M13a). |
| **Capture Page Layout** | `type: ui.captureLayout`, `file` | UI step that reads the record page's sections and fields and saves them as a Layout baseline file and/or (with `saveTo`) a variable (M13a). |
| **Layout baseline** | `layouts/**/*.layout.yaml`, `LayoutBaselineSchema` | A saved record-page layout: object, mode, record type, and per section the fields in order with required and read-only (M13a). |
| **Lightning record page** | `LightningPageMeta`, `MetadataService.lightningPage(name)`, step key `lightningPage` | A record page built in the Lightning App Builder (a Salesforce FlexiPage). Its field sections (Dynamic Forms) are read from metadata so Check Page Layout's `metadata` source works on such pages. Which page applies is read from the page itself, else from the app's page assignment; `lightningPage` names it explicitly (M13a). |
| **Check page layout (Recorder)** | Recorder right-click item `checkLayout` | Right-click on a record page in the Saral Recorder drafts a Check Page Layout step (`source: metadata`) for that page, ready for Add or Add & Run (M13a). |

## Connections, environments and browsers

| Term | Id / key | Meaning |
|---|---|---|
| **Environment override** | `overrides: { <connection>: { … } }` in `environments/<env>.yaml` | Per-environment values that replace a connection's settings (user name, CLI alias, Run as user, login URL, client id…) for runs in that environment, without editing the test or the connection file (M7.5). |
| **Secret env var** | `SARAL_SECRET_<REF>_<KEY>` | Environment variable read in place of the keychain (CI). `<REF>` is the connection's secret ref, `<KEY>` the secret key in `UPPER_SNAKE` (`SARAL_SECRET_ADMINDEV_CLIENT_SECRET`). When set it wins over the keychain; the keychain stays the default store (M7.5). |
| **Browser** | `browser.name: chromium \| chrome \| edge \| firefox`, `browser.headless` in `saral.project.yaml` | Which browser the Engine and the Saral Recorder launch, and whether it shows a window (M7.5). The `SARAL_BROWSER` env var overrides it for a whole run (CI, cross-browser e2e). |
| **Debug port** | `SARAL_DEBUG_PORT` env var | Test hook: opens a remote-debugging port on Chromium-family browsers so the Studio end-to-end tests can drive the Saral Recorder's browser like a user. A second browser open at the same time (a run's fresh browser) gets the next free port (M12a-5). Not for normal use. |

## Test plans and CI

| Term | Id / key | Meaning |
|---|---|---|
| **Test Plan** | `plans/<name>.plan.yaml`, `TestPlanSchema`, `saral run --plan <name>` | A named selection of tests with run settings (environment, browser, workers, retries, tags, SLAs, notifications). Run from Studio (*Run plan*) or the CLI (M11). |
| **Plan Folder** | plan `folders: [{ name, tests, folders, settings }]` | A group inside a Test Plan. Its settings (environment, browser, retries) replace the plan's for the tests it holds; nested folders inherit (M11). |
| **Test Instance** | plan folder `tests: [{ test, name?, settings?, rows? }]` | One entry of a test in a Plan Folder, with its own settings and data-row filter. The same test may appear as several instances (M11). |
| **Plan setup / teardown** | plan or folder `setup`, `teardown` (test paths) | Tests run before the plan or folder's tests and after them; teardown always runs. A failed setup marks the folder's tests as not run (M11). |
| **Test Cycle** | `cycles: { count, rerun: failed \| failedAndSkipped }`, `saral run --cycles` | One more pass of a finished plan run over the tests that failed (or failed and did not run). The Consolidated report shows each test's last result and its history (M11). |
| **Consolidated report** | `consolidated.html`, `report.json` `cycles` | The report of a plan run across all its Test Cycles (M11). |
| **Tag definition** | plan `tagDefinitions: { <tag>: { owner, area, description } }` | Who owns a tag and which functional area it covers; the report groups results by tag, owner and area (M11). |
| **SLA** | plan `sla: { expectedMs, maxMs }` (plan, folder, tag definition) | Time a test is expected to take and must not exceed. A test over `maxMs` is flagged *SLA breach* in the report (does not fail the test) (M11). |
| **Worker** | plan `workers`, `saral run --workers N`, `packages/engine/src/pool.ts` | One of N parallel runners in a run. Each has its own browser context; data rows of a data-driven test are shared out across workers (M11). |
| **Flaky test** | `isFlaky`, `flaky` in the CLI summary, HTML report and Playwright e2e summary | A test that failed, then passed when it was retried in the same run. Counted as passed but listed apart, so real failures stand out (M11.6). |
| **Retry override** | plan `retries`, `--retries`, `SARAL_RETRIES` | Number of times a failed test is run again inside the same run; replaces the step and test retry settings for the whole run (M11). |
| **Watchdog** | `watchdog: { idleMs }`, `--watchdog` | Ends a test (and its browser) that sends no step events for `idleMs`; the test fails with *Stopped by watchdog* (M11). |
| **Config precedence** | `resolveRunConfig` | Run settings come from CLI flags first, then `SARAL_*` env vars, then the plan, then `saral.project.yaml` (M11). |
| **Browser options** | project / plan `browser.args`, `browser.prefs`, `browser.viewport`, `browser.channel` | Extra launch switches, Firefox prefs and window size (M11). |
| **Browser permissions** | project `browser.permissions: { notifications, geolocation, clipboard, camera, microphone }`, each `block \| allow \| ask`; Studio *Browser permissions* dialog | What the browser does when a page asks for a permission. Block answers "no" without a prompt (default for notifications), Allow grants it, Ask leaves the browser's own prompt. Applies to the Saral Recorder, Studio runs, the CLI and Docker. |
| **Proxy profile** | `proxies/<name>.yaml` (`ProxyProfileSchema`: `http \| socks \| pac`), plan / project `proxy` | Proxy the browser and the API calls use; *Test proxy* in Studio checks it can reach the login URL (M11). |
| **Remote grid** | plan / project `grid: { kind: playwright \| selenium \| browserstack \| lambdatest \| saucelabs, url?, secretRef? }` | Runs the browser on a remote grid or cloud browser service instead of locally; keys come from the keychain or Secret env vars (M11). |
| **Cache mode** | `--cache reuse \| refresh \| reload`, `--cache-dir` | How a CLI run uses the Metadata Cache: use as is, sync changed, or sync all before running (M11). |
| **Notification** | plan `notify: { slack?: { webhookRef }, email?: { to, smtpRef } }` | Summary sent when a plan run finishes: Slack incoming webhook and/or SMTP email; webhook URL and SMTP password are secrets (M11). |
| **Run trigger** | `saral serve --port --token-ref` | Small HTTP endpoint that starts a plan run on `POST /runs` with a bearer token (M11). |
| **Saral CLI** | `saral run \| list \| validate (lint) \| sync-metadata \| serve` | Command-line runner for CI. Exit codes: 0 passed, 1 tests failed, 2 bad input or validation errors, 3 could not run (login, browser) (M11). |
| **Docker image** | `docker/Dockerfile`, `saral-automation` | Linux image with the Saral CLI and its browsers, for CI (M11). |
| **CI template** | `templates/ci/*` | Ready pipeline files for GitHub Actions, Azure Pipelines, Jenkins, GitLab CI, CircleCI and Bitbucket that run a plan and keep the HTML and JUnit reports (M11). |
| **Git panel** | `GitPanel`, `git:*` IPC | Studio panel: clone a project, see file status in the explorer, stage, commit, push, pull and switch branch (M11). |
| **Web recording** | `builder:launchWeb`, Studio *Record web page* | Saral Recorder session on a non-Salesforce URL typed in Studio, with no connection file: an in-memory web connection `Web` for that session only (M11). |

## Visual identity

Added in M11.6.

| Term | Code / ids | Meaning |
|---|---|---|
| **Saffron ledger** | `design/tokens.json` | The SaralAutomation visual identity: warm paper neutrals, saffron accent, indigo ink, IBM Plex Sans and Plex Mono. |
| **Design tokens** | `design/tokens.json`, `scripts/gen-tokens.mjs`, `--saral-*` CSS custom properties | Named colour roles, type, spacing, radius, elevation and motion values. Studio and the HTML report use only these, never raw colours. |
| **Theme** | `data-theme="light" \| "dark"`, `uiState.theme` (`light` / `dark` / `system`) | Studio colour scheme, picked in the header; *System* follows the OS. |
| **Saffron** | `--saral-accent` | The accent role: primary buttons, the active Saral Recorder tab, focus rings. |
| **Ink** | `--saral-ink` | The indigo brand role: headings, the logo mark, selected tree rows. |
| **Logo mark** | `apps/studio/resources/logo.svg`, `LogoMark` | Our own mark: a saffron ledger line ending in a play chevron on an indigo tile. |
| **Brand kit** | `docs/brand/BRAND.md`, `design/brand/` | Name usage, tagline, logo files, colour, type and voice rules for SaralAutomation (M11.7). |
| **Tagline** | `docs/brand/BRAND.md` | "Salesforce tests that survive the next layout change." Short form: "Record once. Run on every org." (M11.7). |
| **UI-title denylist** | `scripts/denylist-ui.txt` | Words allowed as keys and identifiers but not as UI titles (for example *Waits*, *Options*); checked by `pnpm brand:check` (M11.7). |
| **Icon** | `Icon`, `components/ui/Icon.tsx` | Studio icons, all from the Lucide open-licence set through one name map. |

## Expression functions

Added in M7.5 (the earlier ones are listed in the spec, section 7):

| Function | Meaning |
|---|---|
| `RegexMatch(text, pattern [, flags])` | List of the whole match and its groups; empty list when nothing matches. Inside an expression string `\` escapes, so a digit class is written `"\\d"`. |
| `StringSplit(text, separator)` | List of the parts; `Count` accepts it. |
| `EnvironmentName()` | Name of the environment the run uses; empty when none. |
| `TestPath()` | Path of the running test file, relative to the project root, with `/`. |
| `TestOutcome()` | `passed` until a step of the test fails, then `failed`; read it in a Finally (M9). |
| `TestErrors()` | List of the messages of the steps that failed so far, oldest first (M9). |
| `LastError()` | Message of the last failed step; empty when none failed (M9). |
| `BrowserName()` | Browser the run uses (`chromium`, `chrome`, `edge`, `firefox`) (M9). |

## Legacy ids

Test files written before 2026-12-10 used older ids. `packages/model/src/legacy.ts` maps them when
a test or draft is loaded, so the next save writes only the ids above. Do not add new uses of the
old ids anywhere else.
