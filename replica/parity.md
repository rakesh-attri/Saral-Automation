# Parity report: SaralAutomation vs the target V3

Date: 2026-12-12 · branch `m8-flow-data` (after M8) · matrix: `features.csv` (215 rows, 207 scored)
Tool: replica-diff `parity.py` (must 3 / should 2 / could 1; partial = ½; skip and ours-only rows excluded).
No layout diff: clean-room rules rule out screenshots of the original (`docs/legal/CLEAN-ROOM.md`), so the scores cover features only.

## Verdict: **not shippable as a replacement yet**: 57.2 / 100, must-haves 47 of 65

Up from 44.0 and 39/65 after M7.5. No open S1/S2 bugs (`replica/bugs.md`).

### M0–M8 must-have check: complete

All **47 of 47** must-haves mapped to M0–M8 are `yes` (M8 added 8: If / Else, For Each, Finally,
Reusable tests, Excel and CSV sources, run per row, API update). The 18 must-haves still missing
are planned for later milestones: M9 ×8, M10 ×5, M11 ×4, M12 ×1. Rows left `partial`, each with a note:

- F016 Find Usages: every kind that exists today (fields, connections, step types, variables, Reusable tests, data files); page objects come with M10.
- F026 Experience Cloud site user: not proven against an org (the Dev org has no site; enabling one can't be undone).
- F110 Result scope: step, group, reusable (the call) and test; run and folder scopes come with M9/M11.
- F137 Approval (could): unit-tested; not run against an org, because the Dev org has no approval process.

## Trajectory if milestones land as mapped

| after | parity | must-haves done |
| ----- | ------ | --------------- |
| today | 57.2   | 47/65           |
| M9    | 64.0   | 55/65           |
| M10   | 72.2   | 60/65           |
| M11   | 83.0   | 64/65           |
| M12   | 85.6   | 65/65           |
| M13   | 99.7   | 65/65           |

M13 stops short of 100 because F026 and F137 stay partial until an org with a site and an approval process proves them.

## Behaviour differences (from the Studio flow tests, `e2e/studio/flows.spec.ts`)

| Flow                            | Original does                             | We do                                                                                                                                            | Fix or keep                        |
| ------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| F02 record a step               | ~3 clicks per step (recon)                | right-click → Add to test → type the value → Enter (Add & Run): 2 clicks plus typing                                                             | keep                               |
| F02 page change                 | not covered in recon                      | shows a Navigate proposal you Accept or Ignore, or turn it into a UI Page Context                                                                | keep (explicit, fewer stray steps) |
| F07 re-run an edited step       | edit in the builder, re-run               | Re-run Step: Save & Run replaces it in place as one undo entry                                                                                   | keep                               |
| S12 metadata search             | —                                         | a search that starts with an object name loads that object on demand (B03)                                                                       | keep                               |
| F01 first test                  | ~12 clicks before the first recorded step | ~9: name → folder → Connections → Add → fill → Save → New Test → Create                                                                          | keep                               |
| F-data build a data-driven test | —                                         | data file opens as a table; Test settings binds it; drag a Reusable test onto the tree for a Call Test with its inputs; If from the Step Library | keep                               |

## Top five to build next (M9)

1. Studio run UI: run from the editor or a folder, a run tab per run, abort (with per-row results for data-driven tests).
2. Debugger: breakpoints, step, run to here, pause on failure (spec §6.5).
3. HTML / JUnit reports (reporter package is a stub), with record ids and screenshots.
4. Environment and browser selector in the IDE.
5. Then M10: page objects for non-metadata pages and the Builder's "map unknown element".

## Scorer output

### Parity: 57.2 / 100

features 57.2 (207 counted, must-haves 47 of 65 done)

Not shippable yet: 18 must-have features are not done.

## By area, weakest first

- settings 0.0 (3 features)
- extensibility 0.0 (2 features)
- packaging 0.0 (2 features)
- integrations 0.0 (4 features)
- app testing 0.0 (6 features)
- reporting 4.2 (7 features)
- ai 5.9 (11 features)
- ci 6.5 (12 features)
- page objects 19.2 (7 features)
- running 39.7 (11 features)
- plans 45.8 (5 features)
- projects 50.0 (18 features)
- connections 51.1 (22 features)
- builder 69.0 (12 features)
- ui steps 74.1 (25 features)
- sf api 86.0 (13 features)
- metadata 86.7 (7 features)
- control flow 91.5 (20 features)
- data 96.3 (12 features)
- secrets 100.0 (3 features)
- editing 100.0 (5 features)

## Missing, in build order

- [must] builder: Debug inside the builder (breakpoints step to step back pause on error), no (spec §6.5)
- [must] builder: Map an unknown element to a new page-object field from the builder, no (deferred from M6)
- [must] ci: CLI runner (env browser plan tags report options), no (cli package is a stub)
- [must] ci: GitHub Actions / Azure Pipelines / Jenkins / GitLab templates, no (spec §9)
- [must] packaging: Windows / macOS installers incl. silent install and Apple Silicon, no
- [must] reporting: HTML / PDF run report, no (reporter package is a stub)
- [must] reporting: JUnit / xUnit XML, no
- [must] running: Abort a running test, no
- [must] running: Debug mode (breakpoints step forward/back run to here pause on error), no
- [must] running: Environment and browser selector in the IDE, no
- [must] running: Run tab per run (step tree timings screenshots data), no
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
- [should] control flow: Setup and teardown tests per folder, no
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
- [should] ui steps: Assert table column values / visibility / heading, no
- [should] ui steps: Component mapping for custom LWC / Screen Flow / OmniStudio / HTML5, no
- [should] ui steps: Download a file into a variable (parsed PDF / text / raw), no
- [should] ai: Self-healing locators at run time, partial (our semantic strategy chain survives layout changes deterministically; no AI healing)
- [should] connections: Experience Cloud / community user connection, partial (M7.5 runAs.site: Run as user into an Experience Cloud site as a member (site log-in-as path, waits for the site home). Not verified against an org: the Dev org has no site (enabling Digital Experiences cannot be undone); e2e m7.5-site-user runs when SARAL_SF_SITE / SARAL_SF_SITE_USER are set)
- [should] control flow: Result scope per step (run / folder / test / group / step), partial (M7.5 step / group frames; M8 reusable scope = the Call Test (isolated from caller frames), test = the whole run including calls; labelled Result scope choices. Run and folder scopes wait for the runner (M9/M11))
- [should] data: Run-introspection functions (selected env / test path / outcome / errors), partial (M7.5 EnvironmentName() and TestPath(); outcome and errors functions wait for the runner)
- [should] page objects: Locator kinds (label id xpath css JS shadow-path), partial (pageObject strategy accepts CSS/XPath/JS resolver)
- [should] plans: Tag and SLA definitions (owner area maintainer expected/max time), partial (step tags + plan tag filters; no SLA)
- [should] projects: Find usages of a field / connection / reusable test / page object, partial (M8 Find Usages also for step types and variables (step menu), Reusable tests (Call Test, setup / teardown) and data files (data source, For Each, Write Excel, Read File) from the explorer; M7.5 fields and connections. Page objects come with M10)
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
- [could] sf api: Extract an object's layout + field permissions to a spreadsheet, no
- [could] sf api: Generate starter tests + data template per object, no
- [could] projects: Skip welcome and reopen last project, partial (recent list exists; no auto-reopen setting)
- [could] reporting: Salesforce record ids captured in the report, partial (LastRecordId variable only)
- [could] sf api: Submit for approval / approve work item, partial (M8 type: sf.approval submit / approve / reject (REST process/approvals). Unit-tested; not run against an org: the Dev org has no approval process)
- [could] ui steps: Screenshot area choice (field area vs full page), partial (we have never/failure/always/before-after)
- [could] ui steps: Tooltip text assert (hover then read), partial (hover + read attribute works; no tooltip target)

## Left out on purpose (not scored)

- Username + password + security token login: deliberately unsupported: Salesforce is retiring SOAP login and the password flow
- Dynamics 365 / Power Apps / Dataverse connections: outside our Salesforce-first scope
- Vendor-hosted parallel execution grid: their hosted infrastructure
- Vendor's own test-management app sync: their separate product
- Legacy AppExchange results package: deprecated upstream
- Salesforce mobile web emulation: Salesforce retired mobile web; upstream dropped it
- Internet Explorer click methods: IE is dead

## Yours, not in the original (not scored)

- Playwright trace + video of failures
