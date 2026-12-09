# Recon map: target Salesforce test-automation IDE, V3 (desktop)

> Reference material for parity planning only. Never shipped, never copied into the product.
> All descriptions are paraphrased from public sources. No doc text, code, icons, screenshots or
> file formats were taken. The target is called **"the target"** below. Names are ours, per CLAUDE.md.

Scope: the whole V3 desktop product. That covers every feature, step type, interaction, connection, integration and setting, so we can measure SaralAutomation parity.
For: SaralAutomation (our own product). The milestone mapping is in `features.csv` → `milestone`.
Date: 2026-12-09

## Sources

Public documentation, the public CLI README, the marketing site, a third-party pricing estimate and
public video titles only. The source list with URLs is in `docs/legal/parity-sources.md` (the
vendor is named only there). No account, trial, binaries, jars or network capture.

## Core loop

Record a Salesforce business flow by right-clicking in a metadata-aware recorder. Save it as a deterministic test that survives Salesforce's three releases a year. Run it per environment locally or in CI, and report the results.

## Screens

| ID  | screen                                  | how to reach                 | purpose                                                                                             | key components                                                                                                                                             | states seen                        |
| --- | --------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| S01 | Welcome                                 | app start                    | create / import / open project, licence                                                             | create, import folder/zip, import from Git, recent, skip-next-time                                                                                         | first run, returning, skipped      |
| S02 | Create / import project dialogs         | S01                          | new project; import zip/folder; Git clone (URI, branch, auth)                                       | path pickers, branch dropdown, token/SSH auth                                                                                                              | auth error                         |
| S03 | Main shell                              | after project opens          | workspace                                                                                           | left nav tabs, editor area, step palette (right), action bar (bottom: env, browser provider, browser)                                                      | collapsed panels                   |
| S04 | Tests navigator                         | S03 left nav                 | test tree                                                                                           | filters (all/recent/fav), search, + new test/folder/setup/teardown                                                                                         | reusable icon, unsaved             |
| S05 | Files navigator                         | S03                          | page objects, component mappings, templates, custom code                                            | tree, filters                                                                                                                                              | errors                             |
| S06 | Plans navigator + plan editor           | S03                          | plans → folders → test instances                                                                    | drag/paste tests, per-level settings, cycle tab, reporting connections                                                                                     | inherited vs overridden            |
| S07 | Test editor                             | open test                    | edit a test                                                                                         | toolbar (builder, debug, run, run-for-CI, save), step tree, step settings, header tabs (details, input params, output params, data sources, tags/SLA)      | dirty, disabled steps, breakpoints |
| S08 | New test wizard                         | S04 +                        | create test                                                                                         | connection, app, launch-builder checkbox                                                                                                                   | setup/teardown, no connection      |
| S09 | Side-by-side editors                    | drag a tab                   | two panes                                                                                           | tabs per test / page object / plan                                                                                                                         | —                                  |
| S10 | Step palette                            | S03 right / hover "add step" | step library                                                                                        | search, drag in                                                                                                                                            | collapsed                          |
| S11 | Page object editor                      | S05                          | edit a page object                                                                                  | form view (locator, value type, waits) / source view                                                                                                       | compile errors                     |
| S12 | Org / data explorer                     | S03                          | browse SF objects and records, DB tables                                                            | filters, drag row/object → step                                                                                                                            | —                                  |
| S13 | Connection editor                       | Settings → Connections       | all connection kinds                                                                                | type-specific fields, env overrides, Classic/Lightning, Test, Authorise                                                                                    | test fail, token expired           |
| S14 | Reload metadata cache dialog            | right-click connection       | refresh metadata                                                                                    | reconnect / changed / all                                                                                                                                  | —                                  |
| S15 | Settings hub                            | S03 left nav                 | prefs, environments, variables, tags & SLAs, browser providers, test cycles, connections, reporting | + add                                                                                                                                                      | —                                  |
| S16 | Preferences / network                   | S15                          | layout, skip welcome, encryption, AI switch, proxy profiles                                         | proxy test, activate                                                                                                                                       | restart required                   |
| S17 | Secrets dialogs                         | project open / S16           | encrypt, change, lock, reset secrets                                                                | password prompts                                                                                                                                           | 3 failed attempts → close          |
| S18 | Builder window                          | S07 toolbar / S08 checkbox   | live recording against the app                                                                      | step list, draft editor (page, field, interaction, value, element info + locator dropdown), element tree, Add / Add & Run / re-run an edited step, AI chat | draft, paused, paused-on-error     |
| S19 | In-browser context menu                 | right-click in app           | capture                                                                                             | add to test, refresh field locators                                                                                                                        | unmapped element                   |
| S20 | Executions / run tabs                   | run / action bar             | live + past runs                                                                                    | tab per run, status line, step tree with timings, screenshots, abort, export                                                                               | running, pass, fail, aborted       |
| S21 | Debug views                             | debug run                    | inspect                                                                                             | breakpoints, step to, step fwd/back, variables, screenshots                                                                                                | paused                             |
| S22 | Report export dialog                    | S20 export                   | PDF / CSV                                                                                           | thumbnails, skipped steps, group by tag/area/SLA/owner, BDD                                                                                                | —                                  |
| S23 | Problems / progress / find-usages views | action bar / right-click     | errors, background jobs, where-used                                                                 | jump to location                                                                                                                                           | —                                  |
| S24 | Git views                               | action bar                   | staging, commit/push, branches, sync, conflicts                                                     | push dialog                                                                                                                                                | conflict                           |
| S25 | Generate CI build file dialog           | menu                         | export plan for CI                                                                                  | details, email tabs                                                                                                                                        | —                                  |
| S26 | LLM manager                             | settings                     | AI providers                                                                                        | provider, model, endpoint, key; one active                                                                                                                 | none configured                    |
| S27 | AI assistant panel                      | sidebar                      | product help chat                                                                                   | sign-in                                                                                                                                                    | signed out                         |

## Flows

```
F01 First test from scratch
    S01 -> S02 -> S03 -> S13 (add connection) -> S08 -> S18
    happy path clicks: ~12 before the first recorded step
    edge: connection test fails, org blocks third-party apps, MFA prompt

F02 Record steps
    S18 + S19: right-click field -> draft prefilled -> Enter (Add & Run)
    happy path clicks: ~3 per step; ~6 for an unmapped element (page-object route)
    edge: unknown element, stale locator (refresh field locators), modal, console tab

F03 Run and report
    S03 action bar (env, browser) -> S07 Run -> S20 -> S22
    happy path clicks: ~3 to run, ~4 to export
    edge: abort, failure screenshot, retry

F04 reusable test with parameters
    S07 (mark reusable, add in/out params) -> caller S07 (drag reusable from S04)
    happy path clicks: ~8
    edge: reuse browser session, param left empty

F05 Data-driven test
    S07 header "data sources" -> Excel/CSV/JSON -> mark parameterized -> run
    edge: row filter, empty sheet, write results back

F06 Plan + CI
    S06 -> folders/instances -> settings -> S25 -> CI pipeline (Linux, headless)
    edge: rerun-failed cycle, consolidated report, email results

F07 Debug a failure
    S07 Debug -> S21 breakpoint -> step to -> fix -> re-run an edited step in S18

F08 Git round-trip
    S24 create repo -> stage -> commit & push (~10 clicks)
```

Number to beat: ~3 clicks per recorded step. SaralAutomation M6 matches this with right-click → Enter.

## Components

| component            | variants                                          | states                                                       | used on         |
| -------------------- | ------------------------------------------------- | ------------------------------------------------------------ | --------------- |
| Step tree            | test, builder, run result                         | selected, multi, disabled, breakpoint, collapsed, drop guide | S07 S18 S20     |
| Step settings form   | per step type                                     | invalid, inherited                                           | S07 S18         |
| Expression field     | text, choice, date, bool, number, password        | content-assist open, error                                   | all step forms  |
| Searchable dropdown  | field picker, connection, app, locator candidates | loading, empty                                               | S08 S13 S18     |
| Navigator tree       | tests, files, plans                               | filter, search, unsaved                                      | S04–S06         |
| Modal dialog         | wizard, confirm, password                         | error                                                        | S02 S08 S14 S17 |
| Tabs                 | editor, run                                       | dirty, result icon                                           | S09 S20         |
| Action bar selectors | env, browser, provider                            | —                                                            | S03             |
| Toast/status line    | info, error                                       | —                                                            | S18 S20         |

## Inferred data model

```
Project      name, root, tests/, pageobjects/, component maps, custom code, lib, secrets file(s), properties
             evidence: create/import/export/secrets pages. confidence: high
TestCase     name, folder, kind (normal|setup|teardown), reusable, connection, app, errorMode (skip|continue|inherit),
             inputParams[], outputParams[], dataSources[], tags[], steps[]
             evidence: test creation, reusable, params, run pages. confidence: high
Parameter    name, title, default, editorType, direction (in|out), linkedStepField?. confidence: medium
Step         type, children[], disabled, target (page|pageObject + field + locator), interaction, value expr,
             waits, retry override, screenshots before/after, resultName + resultScope, tags. confidence: high
DataSource   kind (excel|csv|json), file, sheet, range, header orientation, where filter, varName. confidence: high
PageObject   name/namespace (from folder), fields[{locatorKind, locator, valueType, waitBefore, waitAfter}], tables[]
             confidence: high
ComponentMap kind (component|element), library id, qualifiers, type/subtype (LWC|Flow|Industries|HTML5). confidence: medium
Connection   kind (sf|sfLogOnAs|sfPortal|sfCommunity|oauthWeb|oauthJwt|sso|db|email*|rest|soap|webUi|dynamics),
             credentials -> secrets, uiMode (classic|lightning), envOverrides[]. confidence: high
Environment  name, description, variables, connection user overrides, own secrets password?. confidence: high
Tag / SLA    kind (owner|area|maintainer|sla), name, description, expectedSec, maxSec. confidence: high
TestPlan     folders[] -> instances[] (test ref), settings with overrides (env, browser provider, ui mode,
             custom vars, reporting connection, notifications), cycle (all|failed|failed+skipped). confidence: high
BrowserProvider kind (local|grid|cloud|device), browser, version, resolution, capabilities. confidence: high
TestRun      number, outcome, start/end, stepResults[{timing, screenshots, vars, recordIds, log}], iterations. confidence: medium
LlmConnection provider, model, endpoint, key (secret), active. confidence: high
```

Relationships: Project 1-n TestCase, TestCase 1-n Step (tree), Step n-1 PageObject|SF metadata, TestCase n-n Tag, Plan 1-n Folder 1-n Instance n-1 TestCase, Environment n-n Connection (overrides), TestRun n-1 Plan|TestCase.

SaralAutomation already has equivalents for Project, TestCase, Step, Connection, Environment, TestPlan (schema), PageObjectRef and Draft. Missing: Parameter, DataSource, PageObject body, Tag/SLA defs, BrowserProvider, TestRun history, LlmConnection.

## Step type inventory (neutral names)

- **UI:** Connect, UI Page Context, Navigate, Action, Assert (field / page messages / table column), Fill, Handle Alert, Row Scope.
- **Control flow:** Group, If/Else, For Each, While, Switch, Break, Fail, Finally, Sleep, Wait For, Assert, Set Values, Call (reusable test), BDD Given/When/Then/And/But.
- **Data:** Read file/URL, Write Excel, Match / Replace / Split, List Compare, Generate test data (AI).
- **Salesforce API:** Create, Read, Update, Delete, SOQL, Apex execute, Bulk, Convert Lead*, Submit/Approve*, Log for cleanup*, Extract layout, Assert layout, Generate test case. (* announced, not yet documented.)
- **App testing:** DB connect/read/insert/update/delete/SQL, Web connect, REST, SOAP, Email send/subscribe.
- **AI:** Utterance generator, Intent validator, Image validator, Agent session/message.
- **Utility:** Page-object cleaner, custom (user-code) steps.

Interactions by element: set, select by position, clear, click, double-click, hover, check / uncheck / toggle, drag and drop, choose file, download, activate inline edit, "today" link, press Tab / Enter after.
Assert attributes: value, validation message, visible, disabled, read-only, focused, inline-editable, in view, picklist options. Operators: equals, contains, starts with, ends with, matches, less/greater than, plus case and regex modifiers.

## Feature matrix

See `features.csv` (extra column `milestone` maps every gap to M8–M13; `done` = already shipped, `out` = skip).
Must: 65, should: 99 (1 skip), could: 51 (6 skip). Total 215 rows: 207 scored, 7 skip, 1 ours-only (not scored).

## Out of scope (cannot or should not be cloned)

- Their hosted parallel grid, test-management app and AppExchange results package: separate products and infrastructure.
- Dynamics 365 / Power Platform / Dataverse: outside our Salesforce-first scope (could revisit).
- Username/password Salesforce login: Salesforce is retiring it, and we removed it on purpose in M2.
- Salesforce mobile-web emulation and IE click modes: dead platforms.
- Their file formats (Java page objects, XML tests, .secrets files) and proprietary locator syntaxes: clean-room rule. We use our own YAML plus semantic targets.

## Where we already differ (keep)

- Secrets live in the OS keychain. Theirs are plain-text or password-encrypted files inside the project.
- Steps hold semantic targets, never XPath. Their self-healing only covers XPath and needs a human to apply fixes. Our strategy chain already passes the layout-robustness suite deterministically.
- Playwright trace/video (planned M9) has no equivalent there.
- Their Docker runner is "experimental, Chrome only". A first-class Docker/CI story (M11) is an opening.

## Size

Screens 27, flows 8, entities 15. Hard parts:

1. Debugger with step-back on a live browser (M9).
2. Custom LWC, Visualforce, console and Row Scope tables on real orgs, while staying layout-robust (M10).
3. Plans, cycles, parallel workers, CI and Docker with consolidated reports (M11).

Also hard: the breadth of M13, which covers email, DB, REST, PDF, AI and MCP.
Size of the remaining gap: **L** (a quarter or more). M13 alone is L and should be split.
