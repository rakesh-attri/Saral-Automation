# M7.5 backfill: gaps in areas built in M0–M7

Source: `replica/features.csv` (215 rows) and `replica/parity.md`, checked against the code on
`master` @ 9808097 on 2026-12-10. Plan only. Nothing here is built yet.

**Feature id** = `F` + the row's 1-based position in `features.csv` (header excluded). The matrix
has no id column, so these ids break if rows are reordered. Adding an `id` column is worth doing first.

**Scope.** Must/should rows marked `no` or `partial` whose area was built in M0–M7: project files (M1),
connections (M2), Metadata Explorer and Metadata Cache (M3), locators and type adapters (M4), Engine,
waits and expressions (M5), Builder (M6), step tree and Step Library (M7), and properties forms (M7.1).
A row goes in the backfill only if it extends code that already exists and needs no subsystem
from a later milestone. Rows in a built area that *do* need one are listed at the end and stay in
their milestone.

**Totals:** 28 gaps (4 must, 24 should). Effort: 9 S, 17 M, 2 L.

## Connections and secrets

| Id | Pri | Area | What exists | What's missing | Effort | Acceptance check |
|---|---|---|---|---|---|---|
| F025 | must | connections | Four auth kinds (`oauthWeb`, `oauthJwt`, `oauthClientCredentials`, `sfCli`) and frontdoor login in `packages/engine/src/browser.ts` | A connection that signs in as another org user through an admin connection's session. Deferred from M2 with no milestone. | L | e2e: a connection "Dev admin → standard user" opens the Builder as that user. A Lead created by a test has `CreatedById` = that user (checked with `sf.query`). |
| F026 | should | connections | Same as F025 | Experience Cloud site user connection, built on F025 | M | e2e: opens the Dev org's Experience Cloud site home page signed in as a site user. Needs a site added to `fixtures/sf-dev-org`. |
| F029 | must | connections | `EnvironmentSchema` maps connection names → connections, plus variables | Per-environment override of the user or connection settings, and an editor for it in `ConnectionsPanel` | M | One test, run with env `dev` and then env `uat`, uses a different user each time with no change to the test. Both values round-trip through YAML save/load. |
| F046 | must | secrets | Keychain store (`packages/metadata/src/secrets.ts`) | Read secrets from env vars when the keychain has none, with precedence env > keychain. The CLI flag layer comes in M11. | S | Unit: keychain empty + env var set → connection resolves. Both set → env wins. The secret value appears in no log or result. |
| F047 | should | secrets | `redact()` masks session tokens in errors | A password variable type whose value comes from the keychain and is masked in expressions, logs, step results and reports | M | Unit + e2e: a password variable used in a `set` shows `***` in the run log and step result. The test YAML holds no literal value. |

## Metadata Explorer and Metadata Cache

| Id | Pri | Area | What exists | What's missing | Effort | Acceptance check |
|---|---|---|---|---|---|---|
| F051 | should | metadata | Metadata Explorer browses objects and fields. The step tree supports drag within itself. | Drop a field from the Metadata Explorer onto the step tree to create a `ui.action` `set` step with an `sfField` target, placed under the matching UI Page Context. Deferred from M3. API-step variants wait for M8. | M | Drag `Lead.Company` onto a Lead `new` UI Page Context → the step has `target.kind: sfField`, `object: Lead`, `field: Company`, and no selector is persisted. Add & Run passes. |
| F016 | should | projects / metadata | Nothing. Spec §4 lists this for the Metadata Explorer. | List the tests and steps that reference a field or a connection. Page objects and Reusable tests come later. | M | Right-click `Lead.Company` in the Metadata Explorer → lists every referencing step. Clicking one opens the test with that step selected. |
| F054 | should | metadata / locators | Locale date and number formats (`packages/locators/src/locale.ts`) | Labels fetched and matched in the org user's language, so one test runs across languages | M | e2e: the Lead test recorded in English passes when the Dev org user's language is German, and the layout-robustness suite still passes. |

## Locators and UI steps

| Id | Pri | Area | What exists | What's missing | Effort | Acceptance check |
|---|---|---|---|---|---|---|
| F074 | should | ui steps | UI Page Context checks the page. A separate `ui.navigate` step goes there. | Navigate option on UI Page Context: never / always / only if the URL differs | S | e2e: with "only if the URL differs", a UI Page Context on the record already open causes 0 navigations. On another page it navigates. |
| F077 | should | ui steps | `ui.navigate` targets: app, objectHome, list, new, record, url | Refresh, back and forward targets | S | Unit on the schema and executor. e2e: open a record, open the list, go back → the record page is showing. |
| F075 | should | ui steps | One page per context. The Builder lists `context.pages()`. | Step to switch to the main or newest window, close a window, and maximize | M | e2e: a link opens a new tab → switch to newest, assert a field, close it, switch to main → the next step passes. |
| F076 | should | locators | The recorder injects into every frame and records `frameUrl` | Locator and Engine scoping to the captured frame | M | Locator unit fixture with an iframe. e2e: a step recorded inside a Setup page iframe replays. |
| F088 | should | ui steps | `clickAndConfirm` / `clickAndCancel` handle native dialogs raised by a click | Standalone step that accepts or dismisses the next dialog, with an expected-message check and prompt text | S | Unit with a fixture page: the expected message matches → accepted. A mismatch fails with both texts shown. |
| F085 | should | ui steps / locators | `assertState`: visible, enabled, required, readOnly | Asserts on a field's validation message, picklist options (compared against the Metadata Cache), focused, and in view | M | e2e: save a Lead with LastName empty → the validation message assert on LastName passes. Lead Status options equal the cached picklist. |
| F086 | should | ui steps | Nothing | Assert toast and page-level error messages | M | e2e: after save, the toast contains "was created". A failed save shows the page error and the assert passes. |
| F091 | should | locators | `scope.ts` resolves inside the active console sub-tab | Primary / secondary tab context on UI Page Context, and a step to close leftover workspace tabs | L | e2e in the Sales Console app: open a Lead in a primary tab and a related record in a sub-tab, set a field in each, close all tabs → clean workspace. The robustness suite passes. |

## Engine, waits and expressions

| Id | Pri | Area | What exists | What's missing | Effort | Acceptance check |
|---|---|---|---|---|---|---|
| F105 | should | engine / waits | Sleep as a custom wait kind (`waits.ts`) | Sleep as its own step type in the Step Library | S | Unit: a 500 ms sleep takes at least 500 ms. It appears in the Step Library search. |
| F106 | should | engine / waits | Waits poll for element, text, page load and Lightning idle | A wait step on an expression condition, with attempts and interval | M | Unit: the condition turns true on the 3rd poll → passes. Never true → fails after N attempts, and the message names the condition. |
| F108 | should | engine | `AssertOpSchema`: equals, contains, matches, notEquals, notContains, empty, notEmpty | Less-than / greater-than (and or-equal) with locale-aware numbers, plus an ignore-case modifier | S | Unit for each op, including `1.234,5` under de-DE. Legacy test files still load. |
| F110 | should | engine | `saveTo` writes a test variable. Scopes: test, reusable, plan, env. | Pick the scope when storing a result, and add group and step scopes. Run and folder scopes wait for the runner (M9/M11). | M | Unit: a value stored at group scope is gone after the group ends. The test scope keeps it. |
| F113 | should | engine | Per-step `continueOnFail` | Test-level default: skip the test / continue / inherit | S | Unit: a test set to continue runs all steps after a failure and reports failed. |
| F124 | should | expressions | `StringReplace` | Regex match (with groups) and split functions | S | Unit: match returns groups. Split returns a list that `Count` accepts. |
| F127 | should | expressions | `TestCaseName`, `GetEnvironmentVariable` | Selected environment name and test path functions. Outcome and errors wait for M9. | S | Unit with a run context: both return the expected values. |
| F128 | should | properties forms | `SchemaForm` function picker on expression fields | Inline completion for functions, variables in scope and cached field names, and inline parse errors | M | Component test: typing `{Lea` suggests in-scope variables. `Date` suggests the date functions. A broken expression shows an error before save. |
| F159 | must | engine | `chromium.launchPersistentContext` only. The schema already lists Chrome, Edge, Firefox and headless. | Launch the listed browsers (Chrome and Edge channels, Firefox, headless) | M | The Lead e2e passes on each browser in the list. |

## Builder

| Id | Pri | Area | What exists | What's missing | Effort | Acceptance check |
|---|---|---|---|---|---|---|
| F061 | should | Builder | Add and Add & Run for new steps. Builder IPC has no channel to edit an existing step. | Load an existing step into the side panel, edit it, then run it again in place in the open browser | M | Select a step, change its value, press Enter → the step is replaced in place as one undo entry and runs in the same browser. |
| F065 | should | Builder | Engine `Variables` with `scopeOf` | Panel in the Builder listing variables (name, scope, value) and the last step's output | M | After Add & Run of a `read` step with `saveTo`, the variable shows with its scope and value. Password variables (F047) show `***`. |

## Project files

| Id | Pri | Area | What exists | What's missing | Effort | Acceptance check |
|---|---|---|---|---|---|---|
| F015 | should | projects | zod validation on load and save. The "Project problems" list in `Workspace.tsx`. | A "validate project" command that checks every file and its references: connection names, cached fields, legacy ids. Shared with `saral lint` later (M11). | M | A fixture project with one bad connection name and one unknown field → both reported with file and step id. A clean project → none. |

## In a built area, but leave in the planned milestone

These rows need a subsystem that isn't built yet. Backfilling them now would mean building that subsystem early.

| Id | Pri | Area | Why it waits | Milestone |
|---|---|---|---|---|
| F009, F010, F011 | should | projects | Git integration is its own subsystem | M11 |
| F014 | should | projects | Editor tabs share the tab system with run tabs | M9 |
| F017, F062, F063, F142, F143 | must/should | projects, Builder, page objects | Page objects (editor and files) | M10 |
| F030 | should | connections | Classic UI needs a second set of locator strategies and type adapters | M10 |
| F031 | should | connections | Needs Reusable tests | M8 |
| F032 | should | connections | Non-Salesforce pages need page objects | M10 |
| F033, F034, F036, F037 | should | connections | New connection kinds for database, email and REST steps | M13 |
| F040, F041, F044 | should | connections, settings | Remote browsers and proxy profiles | M11 |
| F064 | must | Builder | Debugger (breakpoints, step back) | M9 |
| F087 | should | ui steps | Needs data sources | M8 |
| F089, F090 | must/should | ui steps | Row Scope tables | M10 |
| F092, F093, F094 | must/should | ui steps | Visualforce and custom-component mapping need page objects | M10 |
| F098–F104, F111, F112 | must/should | control flow | New control-flow and Reusable test step family | M8 |
| F151–F154, F161 | must/should | running | Runner UI and process watchdog | M9 / M11 |
| F183 | should | metadata | Metadata Cache modes for CI need the CLI | M11 |

## Glossary entries needed before building

These concepts have no name in `docs/GLOSSARY.md` yet. This doc describes them in plain words.
Each needs an entry, checked against `scripts/denylist.txt`, before code or UI uses a name for it:
the F025 sign-in-as-another-user connection, the F047 password variable type, the F061 edit-and-re-run
action, the F074 UI Page Context navigate option, the F105 sleep step, the F106 condition wait step,
the F065 variables panel, and the F015 validate-project command.
