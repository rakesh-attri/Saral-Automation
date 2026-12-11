# Parity report: SaralAutomation vs the target V3

Date: 2026-12-11 · branch `m7.5-backfill` (after M7.5) · matrix: `features.csv` (215 rows, 207 scored)
Tool: replica-diff `parity.py` (must 3 / should 2 / could 1; partial = ½; skip and ours-only rows excluded).
No layout diff: clean-room rules rule out screenshots of the original (`docs/legal/CLEAN-ROOM.md`), so the scores cover features only.

## Verdict: **not shippable as a replacement yet**: 44.0 / 100, must-haves 39 of 65

Up from 35.1 and 35/65 after M7.1. No open S1/S2 bugs (`replica/bugs.md`).

### M0–M7.5 must-have check: complete

All **39 of 39** must-haves mapped to M0–M7.5 are `yes`. The 26 must-haves still missing are all
planned for later milestones: M8 ×8, M9 ×8, M10 ×5, M11 ×4, M12 ×1. Four M7.5 _should_ rows are
`partial`, each with a note:

- F016 Find Usages: fields and connections only; reusable tests and page objects come with M8/M10.
- F026 Experience Cloud site user: not proven against an org, because the Dev org has no site and enabling one can't be undone.
- F051 Field drop: UI steps only; API steps come with M8.
- F110 Result scope: step and group only; run and folder scopes come with M9/M11.

## Trajectory if milestones land as mapped

| after | parity | must-haves done |
| ----- | ------ | --------------- |
| today | 44.0   | 39/65           |
| M8    | 57.1   | 47/65           |
| M9    | 63.7   | 55/65           |
| M10   | 71.6   | 60/65           |
| M11   | 82.4   | 64/65           |
| M12   | 85.1   | 65/65           |
| M13   | 99.1   | 65/65           |

M13 stops short of 100 because the four M7.5 partials above have no later milestone yet.

## Behaviour differences (from the Studio flow tests, `e2e/studio/flows.spec.ts`)

| Flow                      | Original does                             | We do                                                                                | Fix or keep                        |
| ------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------- |
| F02 record a step         | ~3 clicks per step (recon)                | right-click → Add to test → type the value → Enter (Add & Run): 2 clicks plus typing | keep                               |
| F02 page change           | not covered in recon                      | shows a Navigate proposal you Accept or Ignore, or turn it into a UI Page Context    | keep (explicit, fewer stray steps) |
| F07 re-run an edited step | edit in the builder, re-run               | Re-run Step: Save & Run replaces it in place as one undo entry                       | keep                               |
| S12 metadata search       | —                                         | a search that starts with an object name loads that object on demand (B03)           | keep                               |
| F01 first test            | ~12 clicks before the first recorded step | ~9: name → folder → Connections → Add → fill → Save → New Test → Create              | keep                               |

## Top five to build next (M8)

1. If / Else, For Each and Finally (control flow musts).
2. Reusable tests with input and output parameters.
3. Data-driven runs: CSV / Excel source, run once per row (M8 done-when: 5-row Lead test).
4. SF API update record (with the record cleanup registry).
5. Then M9: Studio run UI (run tab, abort, environment and browser selector) and the HTML / JUnit reports.

## Scorer output

### Parity: 44.0 / 100

features 44.0 (207 counted, must-haves 39 of 65 done)

Not shippable yet: 26 must-have features are not done.

### By area, weakest first

- settings 0.0 (3 features)
- extensibility 0.0 (2 features)
- packaging 0.0 (2 features)
- integrations 0.0 (4 features)
- app testing 0.0 (6 features)
- reporting 4.2 (7 features)
- ai 5.9 (11 features)
- ci 6.5 (12 features)
- page objects 19.2 (7 features)
- data 29.6 (12 features)
- sf api 36.0 (13 features)
- running 39.7 (11 features)
- control flow 44.7 (20 features)
- plans 45.8 (5 features)
- connections 46.7 (22 features)
- projects 50.0 (18 features)
- builder 69.0 (12 features)
- ui steps 70.5 (25 features)
- metadata 80.0 (7 features)
- secrets 100.0 (3 features)
- editing 100.0 (5 features)

### Missing, in build order

- [must] builder: Debug inside the builder (breakpoints step to step back pause on error), no (spec §6.5)
- [must] builder: Map an unknown element to a new page-object field from the builder, no (deferred from M6)
- [must] ci: CLI runner (env browser plan tags report options), no (cli package is a stub)
- [must] ci: GitHub Actions / Azure Pipelines / Jenkins / GitLab templates, no (spec §9)
- [must] control flow: Finally (always-run cleanup block), no
- [must] control flow: For Each over a list, no
- [must] control flow: If / Else, no
- [must] control flow: reusable tests with input / output parameters, no
- [must] data: CSV data source, no
- [must] data: Excel data source on a test or group, no
- [must] data: Run a whole test once per data row, no (M8 done-when: 5-row Lead test)
- [must] packaging: Windows / macOS installers incl. silent install and Apple Silicon, no
- [must] reporting: HTML / PDF run report, no (reporter package is a stub)
- [must] reporting: JUnit / xUnit XML, no
- [must] running: Abort a running test, no
- [must] running: Debug mode (breakpoints step forward/back run to here pause on error), no
- [must] running: Environment and browser selector in the IDE, no
- [must] running: Run tab per run (step tree timings screenshots data), no
- [must] sf api: API update record, no
- [must] ui steps: Row Scope on list views and related lists (row number or where-condition + auto-paginate), no (spec M10)
- [must] ui steps: Visualforce pages, no (spec M10)
- [must] ci: Linux headless execution, partial (e2e runs headless locally; not proven in Linux CI)
- [must] page objects: Page objects for non-metadata pages, partial (pageObject locator fallback + model ref; no editor or files)
- [must] plans: Test plans with folders and test instances, partial (TestPlanSchema include/exclude/tags/env/browser/workers; no editor or runner)
- [must] running: Run a test from the editor / right-click a folder, partial (engine runTest exists; no Studio run UI)
- [must] ui steps: Custom LWC components (shadow DOM), partial (open shadow pierced for standard components; no custom-component mapping)
- [should] ai: AI test authoring from plain language inside the builder, no (authoring-time only; runs stay deterministic)
- [should] ai: Admin switch to turn AI off, no
- [should] ai: Agentforce agent API steps (start session / send message / assert), no
- [should] ai: LLM provider manager (bring your own key; OpenAI Anthropic Gemini; custom endpoint), no
- [should] ai: MCP server (inspect validate generate run root-cause), no (mcp package is a stub)
- [should] app testing: Database query / insert / update / delete steps, no (spec M13+)
- [should] app testing: PDF / Word text extraction and assert, no (spec M13+)
- [should] app testing: REST request step, no (spec M13+)
- [should] app testing: Receive / wait for email and assert, no (spec M13+)
- [should] app testing: Send email step, no (spec M13+)
- [should] builder: Record on non-Salesforce pages, no
- [should] ci: Config precedence CLI > env var > project file, no
- [should] ci: Docker image, no (theirs is experimental)
- [should] ci: Email results after a run (SMTP), no
- [should] ci: Metadata cache mode for CI (reuse / refresh / reload + path), no (`saral cache refresh` deferred from M3)
- [should] ci: Parallel workers, no (workers field only)
- [should] connections: Classic UI vs Lightning UI mode per connection, no (locators are Lightning-only; classic _layout_ in Lightning works)
- [should] connections: Cloud browser providers (BrowserStack LambdaTest Sauce Labs), no
- [should] connections: Database connection (Oracle PostgreSQL MySQL SQL Server DB2), no
- [should] connections: Email connection Gmail (OAuth or app password), no
- [should] connections: Email connection Microsoft Graph incl. US-gov cloud, no
- [should] connections: Generic non-Salesforce web UI connection, no
- [should] connections: REST connection (none basic API key OAuth CC password AWS SigV4), no
- [should] connections: Remote browser grid (Selenium / Playwright grid), no
- [should] connections: Reuse one browser session across called tests, no
- [should] control flow: Break, no
- [should] control flow: Call step created by dragging a reusable test, no
- [should] control flow: Fail test with message, no
- [should] control flow: Setup and teardown tests per folder, no
- [should] control flow: Switch / case / default, no
- [should] control flow: While loop with counter, no
- [should] data: JSON data source, no
- [should] data: List Compare (match / compare / ignore columns), no
- [should] data: Row filter on a data source, no
- [should] data: Write results to Excel (replace / append / update by condition), no
- [should] extensibility: Custom step types written in code (typed params + logger), no (our registry already supports it internally; no user-facing API)
- [should] integrations: Jira: create an issue on failure, no (spec M13+)
- [should] integrations: Slack: post results / upload report, no (spec M13+)
- [should] packaging: Auto-update, no
- [should] page objects: Page-object editor (form view + source view), no
- [should] page objects: Per-field value type and before/after waits in a page object, no
- [should] page objects: Table mapping in page objects (table / row / header / columns), no
- [should] plans: Plan settings with folder / instance overrides, no
- [should] plans: Test cycles (rerun failed / failed + skipped), no
- [should] projects: Clone a project from a Git remote (HTTPS or SSH), no (spec §8.1 clone from Git)
- [should] projects: Editor tabs and side-by-side split editors, no (M7.1 has one editor + properties panel)
- [should] projects: Git stage / commit / push / switch branch from the IDE, no
- [should] projects: Git status shown in the explorer, no (spec §8.2)
- [should] projects: Rename or move a page object updates every reference, no
- [should] reporting: Consolidated report across rerun cycles, no
- [should] running: Global auto-retry override (CLI / env / variable), no
- [should] settings: Proxy profiles (HTTP SOCKS PAC) with connectivity test, no (spec §8.8)
- [should] settings: Settings screen (browsers proxy timeouts AI feature flags), no (spec §8.8)
- [should] sf api: API read record by id (+ assert fields), no
- [should] sf api: Anonymous Apex execute with output filter, no
- [should] sf api: Bulk API load from a data variable, no
- [should] sf api: Register records for automatic cleanup after the test, no (announced upstream; e2e-cleanup script exists outside engine)
- [should] ui steps: Assert table column values / visibility / heading, no
- [should] ui steps: Component mapping for custom LWC / Screen Flow / OmniStudio / HTML5, no
- [should] ui steps: Download a file into a variable (parsed PDF / text / raw), no
- [should] ui steps: Fill many fields from a data row or list, no
- [should] ai: Self-healing locators at run time, partial (our semantic strategy chain survives layout changes deterministically; no AI healing)
- [should] connections: Experience Cloud / community user connection, partial (M7.5 runAs.site: Run as user into an Experience Cloud site as a member (site log-in-as path, waits for the site home). Not verified against an org: the Dev org has no site (enabling Digital Experiences cannot be undone); e2e m7.5-site-user runs when SARAL_SF_SITE / SARAL_SF_SITE_USER are set)
- [should] control flow: Result scope per step (run / folder / test / group / step), partial (M7.5 Result scope: step and group frames plus test / reusable / plan / env; options.saveScope and Set Values scope. Run and folder scopes wait for the runner (M9/M11))
- [should] data: Run-introspection functions (selected env / test path / outcome / errors), partial (M7.5 EnvironmentName() and TestPath(); outcome and errors functions wait for the runner)
- [should] metadata: Drag an object or field from the Metadata Explorer into a test, partial (M7.5 Field drop: drag a field from the Metadata Explorer (docked in the test editor) onto a UI Page Context for its object → ui.action set with an sfField target, no selector. API-step variants and dragging objects wait for M8)
- [should] page objects: Locator kinds (label id xpath css JS shadow-path), partial (pageObject strategy accepts CSS/XPath/JS resolver)
- [should] plans: Tag and SLA definitions (owner area maintainer expected/max time), partial (step tags + plan tag filters; no SLA)
- [should] projects: Find usages of a field / connection / reusable test / page object, partial (M7.5 Find Usages for fields (Metadata Explorer right-click) and connections (Connections panel): ui.action targets, sf.create fields, sf.query SOQL, Run as user, environments; unsaved edits count. Reusable tests (M8) and page objects (M10) when they exist)
- [should] running: Watchdog for frozen runs, partial (step timeouts exist; no process watchdog)
- [could] ai: AI test data generation, no (spec M13+)
- [could] ai: Image validator, no
- [could] ai: Intent validator, no
- [could] ai: Migration prompts from other test tools, no
- [could] ai: Utterance generator for agent tests, no
- [could] app testing: SOAP request step, no
- [could] builder: Add all (or all required) fields of a screen in one go, no (theirs is AI; ours can be metadata-driven)
- [could] ci: CircleCI / Bitbucket / Travis templates, no
- [could] ci: Dedicated Jenkins plugin, no
- [could] ci: DevOps-tool hooks (Copado Gearset Flosum via CI webhook), no (covered by CI templates + docs)
- [could] ci: Remote-trigger a run via webhook, no
- [could] connections: Email connection Exchange (EWS / IMAP), no
- [could] connections: Generic SSO via identity-provider login page + TOTP, no
- [could] connections: Legacy customer-portal user connection, no
- [could] connections: Real-device clouds (Sauce real devices Perfecto AWS Device Farm), no
- [could] connections: SOAP connection from a WSDL, no
- [could] control flow: BDD Given / When / Then grouping steps, no (spec M13+)
- [could] data: Read a text file or URL into a variable, no
- [could] extensibility: Third-party libraries for custom steps, no
- [could] integrations: TestRail / ALM result reporting, no
- [could] integrations: Zephyr two-way test sync + results, no
- [could] metadata: Extra metadata downloads (reports etc.), no
- [could] metadata: Record data explorer (browse records → API step), no
- [could] page objects: Page-object folders / namespaces, no
- [could] page objects: Unused page-object element cleaner, no
- [could] projects: Dark theme, no
- [could] projects: Explorer filters (recent / favourites / search), no
- [could] projects: Export a project to a zip archive, no
- [could] projects: Git merge-conflict resolution view, no
- [could] projects: Import a project from a zip archive, no
- [could] reporting: CSV export of results, no
- [could] reporting: Custom run-monitor hooks in code, no
- [could] reporting: Report summary by tag / owner / functional area / SLA, no
- [could] running: Browser options (switches / prefs / window size), no
- [could] settings: Feature flags / properties file, no
- [could] sf api: Assert live layout against a saved spreadsheet, no
- [could] sf api: Convert Lead step, no (announced upstream)
- [could] sf api: Extract an object's layout + field permissions to a spreadsheet, no
- [could] sf api: Generate starter tests + data template per object, no
- [could] sf api: Submit for approval / approve work item, no (announced upstream)
- [could] projects: Skip welcome and reopen last project, partial (recent list exists; no auto-reopen setting)
- [could] reporting: Salesforce record ids captured in the report, partial (LastRecordId variable only)
- [could] ui steps: Screenshot area choice (field area vs full page), partial (we have never/failure/always/before-after)
- [could] ui steps: Tooltip text assert (hover then read), partial (hover + read attribute works; no tooltip target)

### Left out on purpose (not scored)

- Username + password + security token login: deliberately unsupported: Salesforce is retiring SOAP login and the password flow
- Dynamics 365 / Power Apps / Dataverse connections: outside our Salesforce-first scope
- Vendor-hosted parallel execution grid: their hosted infrastructure
- Vendor's own test-management app sync: their separate product
- Legacy AppExchange results package: deprecated upstream
- Salesforce mobile web emulation: Salesforce retired mobile web; upstream dropped it
- Internet Explorer click methods: IE is dead

### Yours, not in the original (not scored)

- Playwright trace + video of failures
