# Parity report: SaralAutomation vs the target V3

Date: 2026-12-09 · branch `m7.1-props` (after M7.1) · matrix: `features.csv` (215 rows, 207 scored)
Tool: replica-diff `parity.py` (must 3 / should 2 / could 1; partial = ½; skip and ours-only rows excluded).
No layout diff: no screenshots of the original were taken (public-only, no account). Scores are features only.

## Verdict: **not shippable as a replacement yet** — 35.1 / 100, must-haves 35 of 65

What is done is the hard core. That covers metadata-aware recording, semantic locators that pass the robustness suite, the engine, and tree editing. The editing area is at 100%. The builder is at 55% and the metadata area at 67%. What is missing is everything around the core: control flow and data, running and reporting, CI, and page objects for non-metadata pages.

## Trajectory if milestones land as mapped

| after | parity | must-haves done |
| ----- | ------ | --------------- |
| today | 35.1   | 35/65           |
| M8    | 52.3   | 43/65           |
| M9    | 60.2   | 51/65           |
| M10   | 70.9   | 57/65           |
| M11   | 83.3   | 64/65           |
| M12   | 86.0   | 65/65           |
| M13   | 100.0  | 65/65           |

M11 is the point where we have a credible replacement for CI-driven teams: 83 / 100 with 64 of 65 must-haves. After M12, all must-haves are done. M13 is only should/could items, but it is the largest bucket by count (43 rows).

## Area scores today (weakest first)

- settings 0.0 (3 features)
- extensibility 0.0 (2 features)
- packaging 0.0 (2 features)
- integrations 0.0 (4 features)
- app testing 0.0 (6 features)
- reporting 4.2 (7 features)
- ai 5.9 (11 features)
- ci 6.5 (12 features)
- data 18.5 (12 features)
- page objects 19.2 (7 features)
- control flow 31.9 (20 features)
- connections 34.4 (22 features)
- running 34.5 (11 features)
- sf api 36.0 (13 features)
- projects 43.9 (18 features)
- plans 45.8 (5 features)
- secrets 50.0 (3 features)
- ui steps 50.9 (25 features)
- builder 55.2 (12 features)
- metadata 66.7 (7 features)
- editing 100.0 (5 features)

## Gap list mapped to milestones

Sorted must, then should, then could. `(partial)` means something exists but it falls short of the target.

### M8 — 39 gaps

- [must] control flow: If / Else (no)
- [must] control flow: For Each over a list (no)
- [must] control flow: Finally (always-run cleanup block) (no)
- [must] control flow: reusable tests with input / output parameters (no)
- [must] data: Excel data source on a test or group (no)
- [must] data: CSV data source (no)
- [must] data: Run a whole test once per data row (no) — M8 done-when: 5-row Lead test
- [must] sf api: API update record (no)
- [should] connections: Reuse one browser session across called tests (no)
- [should] control flow: While loop with counter (no)
- [should] control flow: Switch / case / default (no)
- [should] control flow: Break (no)
- [should] control flow: Fail test with message (no)
- [should] control flow: Sleep step (partial) — sleep exists as a custom wait only
- [should] control flow: Wait For condition (poll attempts + interval) (no)
- [should] control flow: Assert numeric less-than / greater-than and regex/case modifiers (no)
- [should] control flow: Result scope per step (run / folder / test / group / step) (partial) — four scopes today
- [should] control flow: Call step created by dragging a reusable test (no)
- [should] control flow: Test-level error mode (skip test / continue / inherit) (partial) — per-step continueOnFail only
- [should] data: JSON data source (no)
- [should] data: Row filter on a data source (no)
- [should] data: Write results to Excel (replace / append / update by condition) (no)
- [should] data: String steps: regex match / replace / split (partial) — StringReplace function only
- [should] data: List Compare (match / compare / ignore columns) (no)
- [should] metadata: Drag an object or field from the Metadata Explorer into a test (no) — deferred from M3; creates API / UI steps
- [should] secrets: Password-type variables masked in expressions logs and reports (partial) — RunContext redacts secrets; no password variable type
- [should] sf api: API read record by id (+ assert fields) (no)
- [should] sf api: Anonymous Apex execute with output filter (no)
- [should] sf api: Bulk API load from a data variable (no)
- [should] sf api: Register records for automatic cleanup after the test (no) — announced upstream; e2e-cleanup script exists outside engine
- [should] ui steps: UI Page Context navigate modes (never / always / only if URL differs) (partial) — we use a separate Navigate step
- [should] ui steps: Navigate refresh / back / forward (partial) — ui.navigate has app/objectHome/new/record/list/url only
- [should] ui steps: Assert field validation message / picklist options / focused / in view (no)
- [should] ui steps: Assert page messages (toasts / page errors) (no)
- [should] ui steps: Fill many fields from a data row or list (no)
- [should] ui steps: Handle browser alert / confirm by expected message (partial) — click-and-confirm/cancel handles native dialogs; no standalone step
- [could] data: Read a text file or URL into a variable (no)
- [could] sf api: Convert Lead step (no) — announced upstream
- [could] sf api: Submit for approval / approve work item (no) — announced upstream

### M9 — 17 gaps

- [must] builder: Debug inside the builder (breakpoints step to step back pause on error) (no) — spec §6.5
- [must] reporting: HTML / PDF run report (no) — reporter package is a stub
- [must] reporting: JUnit / xUnit XML (no)
- [must] running: Run a test from the editor / right-click a folder (partial) — engine runTest exists; no Studio run UI
- [must] running: Abort a running test (no)
- [must] running: Run tab per run (step tree timings screenshots data) (no)
- [must] running: Debug mode (breakpoints step forward/back run to here pause on error) (no)
- [must] running: Environment and browser selector in the IDE (no)
- [should] builder: Edit an existing step and re-run it (re-run an edited step) (no)
- [should] builder: Variables and step-output view in the builder (no) — spec §6.5
- [should] data: Run-introspection functions (selected env / test path / outcome / errors) (no)
- [should] data: Expression editor with content assist (partial) — value editor lists functions; no Monaco autocomplete yet
- [should] projects: Editor tabs and side-by-side split editors (no) — M7.1 has one editor + properties panel
- [could] projects: Explorer filters (recent / favourites / search) (no)
- [could] reporting: CSV export of results (no)
- [could] reporting: Salesforce record ids captured in the report (partial) — LastRecordId variable only
- [could] ui steps: Screenshot area choice (field area vs full page) (partial) — we have never/failure/always/before-after

### M10 — 26 gaps

- [must] builder: Map an unknown element to a new page-object field from the builder (no) — deferred from M6
- [must] connections: Run as another user via an admin connection (log-on-as) (no) — deferred from M2; recommended main way to get role users
- [must] page objects: Page objects for non-metadata pages (partial) — pageObject locator fallback + model ref; no editor or files
- [must] ui steps: Row Scope on list views and related lists (row number or where-condition + auto-paginate) (no) — spec M10
- [must] ui steps: Visualforce pages (no) — spec M10
- [must] ui steps: Custom LWC components (shadow DOM) (partial) — open shadow pierced for standard components; no custom-component mapping
- [should] builder: Record on non-Salesforce pages (no)
- [should] connections: Experience Cloud / community user connection (no) — deferred from M2
- [should] connections: Classic UI vs Lightning UI mode per connection (no) — locators are Lightning-only; classic _layout_ in Lightning works
- [should] connections: Generic non-Salesforce web UI connection (no)
- [should] metadata: Non-English org labels (one test across locales) (partial) — locale date/number formats done; label-language matching untested
- [should] page objects: Locator kinds (label id xpath css JS shadow-path) (partial) — pageObject strategy accepts CSS/XPath/JS resolver
- [should] page objects: Per-field value type and before/after waits in a page object (no)
- [should] page objects: Table mapping in page objects (table / row / header / columns) (no)
- [should] page objects: Page-object editor (form view + source view) (no)
- [should] projects: Find usages of a field / connection / reusable test / page object (no) — deferred from M3
- [should] projects: Rename or move a page object updates every reference (no)
- [should] ui steps: Window handling (switch to main / newest window; close; maximize) (no)
- [should] ui steps: Automatic iframe handling (partial) — recorder spans frames; engine frame scoping partial
- [should] ui steps: Assert table column values / visibility / heading (no)
- [should] ui steps: Console apps (primary / secondary tab context; close leftover tabs) (partial) — locators scope to active sub-tab
- [should] ui steps: Component mapping for custom LWC / Screen Flow / OmniStudio / HTML5 (no)
- [could] builder: Add all (or all required) fields of a screen in one go (no) — theirs is AI; ours can be metadata-driven
- [could] connections: Legacy customer-portal user connection (no)
- [could] page objects: Page-object folders / namespaces (no)
- [could] ui steps: Tooltip text assert (hover then read) (partial) — hover + read attribute works; no tooltip target

### M11 — 30 gaps

- [must] ci: CLI runner (env browser plan tags report options) (no) — cli package is a stub
- [must] ci: GitHub Actions / Azure Pipelines / Jenkins / GitLab templates (no) — spec §9
- [must] ci: Linux headless execution (partial) — e2e runs headless locally; not proven in Linux CI
- [must] connections: Per-environment connection overrides (partial) — environment maps aliases → connections; no per-env user override UI
- [must] plans: Test plans with folders and test instances (partial) — TestPlanSchema include/exclude/tags/env/browser/workers; no editor or runner
- [must] running: Chrome / Edge / Firefox / headless browsers (partial) — schema lists them; engine launches Chromium only
- [must] secrets: Secrets from env vars in CI (CLI > env > project precedence) (no) — spec §9
- [should] ci: Config precedence CLI > env var > project file (no)
- [should] ci: Parallel workers (no) — workers field only
- [should] ci: Docker image (no) — theirs is experimental
- [should] ci: Metadata cache mode for CI (reuse / refresh / reload + path) (no) — `saral cache refresh` deferred from M3
- [should] ci: Email results after a run (SMTP) (no)
- [should] connections: Remote browser grid (Selenium / Playwright grid) (no)
- [should] connections: Cloud browser providers (BrowserStack LambdaTest Sauce Labs) (no)
- [should] control flow: Setup and teardown tests per folder (no)
- [should] plans: Plan settings with folder / instance overrides (no)
- [should] plans: Tag and SLA definitions (owner area maintainer expected/max time) (partial) — step tags + plan tag filters; no SLA
- [should] plans: Test cycles (rerun failed / failed + skipped) (no)
- [should] projects: Clone a project from a Git remote (HTTPS or SSH) (no) — spec §8.1 clone from Git
- [should] projects: Git status shown in the explorer (no) — spec §8.2
- [should] projects: Git stage / commit / push / switch branch from the IDE (no)
- [should] projects: Project validation / recompile (lint all files) (partial) — zod validation on load/save; `saral lint` not built
- [should] reporting: Consolidated report across rerun cycles (no)
- [should] running: Global auto-retry override (CLI / env / variable) (no)
- [should] running: Watchdog for frozen runs (partial) — step timeouts exist; no process watchdog
- [should] settings: Proxy profiles (HTTP SOCKS PAC) with connectivity test (no) — spec §8.8
- [could] ci: CircleCI / Bitbucket / Travis templates (no)
- [could] ci: Remote-trigger a run via webhook (no)
- [could] reporting: Report summary by tag / owner / functional area / SLA (no)
- [could] running: Browser options (switches / prefs / window size) (no)

### M12 — 8 gaps

- [must] packaging: Windows / macOS installers incl. silent install and Apple Silicon (no)
- [should] packaging: Auto-update (no)
- [should] settings: Settings screen (browsers proxy timeouts AI feature flags) (no) — spec §8.8
- [could] projects: Skip welcome and reopen last project (partial) — recent list exists; no auto-reopen setting
- [could] projects: Import a project from a zip archive (no)
- [could] projects: Export a project to a zip archive (no)
- [could] projects: Dark theme (no)
- [could] settings: Feature flags / properties file (no)

### M13 — 43 gaps

- [should] ai: AI test authoring from plain language inside the builder (no) — authoring-time only; runs stay deterministic
- [should] ai: LLM provider manager (bring your own key; OpenAI Anthropic Gemini; custom endpoint) (no)
- [should] ai: Admin switch to turn AI off (no)
- [should] ai: Self-healing locators at run time (partial) — our semantic strategy chain survives layout changes deterministically; no AI healing
- [should] ai: Agentforce agent API steps (start session / send message / assert) (no)
- [should] ai: MCP server (inspect validate generate run root-cause) (no) — mcp package is a stub
- [should] app testing: Send email step (no) — spec M13+
- [should] app testing: Receive / wait for email and assert (no) — spec M13+
- [should] app testing: REST request step (no) — spec M13+
- [should] app testing: PDF / Word text extraction and assert (no) — spec M13+
- [should] app testing: Database query / insert / update / delete steps (no) — spec M13+
- [should] connections: Database connection (Oracle PostgreSQL MySQL SQL Server DB2) (no)
- [should] connections: Email connection Gmail (OAuth or app password) (no)
- [should] connections: Email connection Microsoft Graph incl. US-gov cloud (no)
- [should] connections: REST connection (none basic API key OAuth CC password AWS SigV4) (no)
- [should] extensibility: Custom step types written in code (typed params + logger) (no) — our registry already supports it internally; no user-facing API
- [should] integrations: Jira: create an issue on failure (no) — spec M13+
- [should] integrations: Slack: post results / upload report (no) — spec M13+
- [should] ui steps: Download a file into a variable (parsed PDF / text / raw) (no)
- [could] ai: AI test data generation (no) — spec M13+
- [could] ai: Utterance generator for agent tests (no)
- [could] ai: Intent validator (no)
- [could] ai: Image validator (no)
- [could] ai: Migration prompts from other test tools (no)
- [could] app testing: SOAP request step (no)
- [could] ci: Dedicated Jenkins plugin (no)
- [could] ci: DevOps-tool hooks (Copado Gearset Flosum via CI webhook) (no) — covered by CI templates + docs
- [could] connections: Generic SSO via identity-provider login page + TOTP (no)
- [could] connections: Email connection Exchange (EWS / IMAP) (no)
- [could] connections: SOAP connection from a WSDL (no)
- [could] connections: Real-device clouds (Sauce real devices Perfecto AWS Device Farm) (no)
- [could] control flow: BDD Given / When / Then grouping steps (no) — spec M13+
- [could] extensibility: Third-party libraries for custom steps (no)
- [could] integrations: Zephyr two-way test sync + results (no)
- [could] integrations: TestRail / ALM result reporting (no)
- [could] metadata: Record data explorer (browse records → API step) (no)
- [could] metadata: Extra metadata downloads (reports etc.) (no)
- [could] page objects: Unused page-object element cleaner (no)
- [could] projects: Git merge-conflict resolution view (no)
- [could] reporting: Custom run-monitor hooks in code (no)
- [could] sf api: Extract an object's layout + field permissions to a spreadsheet (no)
- [could] sf api: Assert live layout against a saved spreadsheet (no)
- [could] sf api: Generate starter tests + data template per object (no)

## Gaps the spec's milestone table does not mention yet

I assigned these to milestones myself. The spec §10 should name them:

- **M8:**
  - Finally block.
  - Fill-from-row step.
  - Page-message, validation-message and picklist-options asserts.
  - Standalone alert step.
  - API update / read / Apex / Bulk.
  - Record cleanup registry.
  - List Compare.
  - Write to Excel.
  - Test-level error mode.
  - Browser-session reuse across calls.
- **M9:** re-run an edited step on an existing step; editor tabs / split view; IDE environment and browser selector.
- **M10:**
  - Log-on-as and community users (deferred since M2, with no milestone).
  - Window handling.
  - Classic UI mode.
  - Find usages.
  - Page-object refactoring.
  - Component mapping for Screen Flow / OmniStudio.
- **M11:**
  - Setup/teardown tests.
  - Test cycles (rerun failed).
  - SLA tags.
  - Consolidated reports.
  - Proxy profiles.
  - Env-var secret precedence.
  - Global retry override.
  - Watchdog.
  - Git UI.
- **M12:** settings screen, dark theme, project zip import/export.

## Behaviour differences (from docs; not walked live)

| flow                | target does                                   | we do                                   | fix or keep                                  |
| ------------------- | --------------------------------------------- | --------------------------------------- | -------------------------------------------- |
| F02 record a field  | right-click → draft → Enter (~3 clicks)       | same (~3)                               | keep                                         |
| F02 unknown element | page-object route (~6 clicks), stores XPath   | not possible yet                        | M10 — keep semantic first, PO fallback only  |
| F01 connection      | username + password the norm; OAuth optional  | OAuth / JWT / CLI only                  | keep (Salesforce is retiring password login) |
| secrets             | file in the project, plain text by default    | OS keychain                             | keep (differentiator)                        |
| layout change       | XPath self-heal (AI, beta), human applies fix | semantic strategy chain, no edit needed | keep (differentiator)                        |
| CI                  | Ant build file, Docker experimental           | planned CLI + Docker first-class        | M11 — make it the selling point              |
| tests on disk       | Java page objects + XML                       | YAML, schema-validated                  | keep                                         |

## Top five to build next

1. **M8 control flow + reusable tests:** If/Else, For Each, Finally, Call with params. These close 4 must-haves.
2. **M8 data-driven:** Excel/CSV source plus run-per-row. These close 3 must-haves and are the spec's M8 done-when.
3. **M8 API update / read:** a cheap must-have that also unblocks cleanup.
4. **M9 runner UI + debugger + HTML/JUnit reports:** this closes 7 must-haves.
5. **M10 Row Scope + Visualforce + log-on-as:** these are the three Salesforce-surface must-haves.

Next: `/replica-build` on M8. `/replica-entrepreneur` is worth running once M11 lands.
