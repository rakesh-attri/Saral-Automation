# Parity report: SaralAutomation vs the target V3

Date: 2026-12-13 · branch `m10-pages` (after M10) · matrix: `features.csv` (215 rows, 207 scored)
Tool: replica-diff `parity.py` (must 3 / should 2 / could 1; partial = ½; skip and ours-only rows excluded).
No layout diff: clean-room rules rule out screenshots of the original (`docs/legal/CLEAN-ROOM.md`), so the scores cover features only.
Verdict: **not shippable** (5 must-haves open, all CI / packaging / plans: M11–M12). Score 71.4 (from 64.0 after M9); target ~71 met.

## Parity: 71.4 / 100

features 71.4 (207 counted, must-haves 60 of 65 done)

Not shippable yet: 5 must-have features are not done.

## By area, weakest first

- settings 0.0 (3 features)
- extensibility 0.0 (2 features)
- packaging 0.0 (2 features)
- integrations 0.0 (4 features)
- app testing 0.0 (6 features)
- ai 5.9 (11 features)
- ci 6.5 (12 features)
- plans 45.8 (5 features)
- connections 57.8 (22 features)
- reporting 66.7 (7 features)
- projects 68.2 (18 features)
- running 86.2 (11 features)
- metadata 86.7 (7 features)
- sf api 88.0 (13 features)
- page objects 92.3 (7 features)
- control flow 93.6 (20 features)
- ui steps 94.6 (25 features)
- builder 96.6 (12 features)
- secrets 100.0 (3 features)
- editing 100.0 (5 features)
- data 100.0 (12 features)

## Missing, in build order

- [must] ci: CLI runner (env browser plan tags report options), no (cli package is a stub)
- [must] ci: GitHub Actions / Azure Pipelines / Jenkins / GitLab templates, no (spec §9)
- [must] packaging: Windows / macOS installers incl. silent install and Apple Silicon, no
- [must] ci: Linux headless execution, partial (e2e runs headless locally; not proven in Linux CI)
- [must] plans: Test plans with folders and test instances, partial (TestPlanSchema include/exclude/tags/env/browser/workers; no editor or runner)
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
- [should] ci: Config precedence CLI > env var > project file, no
- [should] ci: Docker image, no (theirs is experimental)
- [should] ci: Email results after a run (SMTP), no
- [should] ci: Metadata cache mode for CI (reuse / refresh / reload + path), no (`saral cache refresh` deferred from M3)
- [should] ci: Parallel workers, no (workers field only)
- [should] connections: Cloud browser providers (BrowserStack LambdaTest Sauce Labs), no
- [should] connections: Database connection (Oracle PostgreSQL MySQL SQL Server DB2), no
- [should] connections: Email connection Gmail (OAuth or app password), no
- [should] connections: Email connection Microsoft Graph incl. US-gov cloud, no
- [should] connections: REST connection (none basic API key OAuth CC password AWS SigV4), no
- [should] connections: Remote browser grid (Selenium / Playwright grid), no
- [should] control flow: Setup and teardown tests per folder, no
- [should] extensibility: Custom step types written in code (typed params + logger), no (our registry already supports it internally; no user-facing API)
- [should] integrations: Jira: create an issue on failure, no (spec M13+)
- [should] integrations: Slack: post results / upload report, no (spec M13+)
- [should] packaging: Auto-update, no
- [should] plans: Plan settings with folder / instance overrides, no
- [should] plans: Test cycles (rerun failed / failed + skipped), no
- [should] projects: Clone a project from a Git remote (HTTPS or SSH), no (spec §8.1 clone from Git)
- [should] projects: Git stage / commit / push / switch branch from the IDE, no
- [should] projects: Git status shown in the explorer, no (spec §8.2)
- [should] reporting: Consolidated report across rerun cycles, no
- [should] running: Global auto-retry override (CLI / env / variable), no
- [should] settings: Proxy profiles (HTTP SOCKS PAC) with connectivity test, no (spec §8.8)
- [should] settings: Settings screen (browsers proxy timeouts AI feature flags), no (spec §8.8)
- [should] ui steps: Download a file into a variable (parsed PDF / text / raw), no
- [should] ai: Self-healing locators at run time, partial (our semantic strategy chain survives layout changes deterministically; no AI healing)
- [should] builder: Record on non-Salesforce pages, partial (M10 the recorder captures Visualforce frames (cross-origin) and custom components into page objects; the Saral Recorder still starts from a Salesforce connection)
- [should] connections: Classic UI vs Lightning UI mode per connection, partial (M10 connection `ui: classic` opens Salesforce Classic (UI switcher start page); label / name strategies cover Classic forms. Not run against the org: switching changes the user's UI preference)
- [should] connections: Experience Cloud / community user connection, partial (M7.5 runAs.site: Run as user into an Experience Cloud site as a member (site log-in-as path, waits for the site home). Not verified against an org: the Dev org has no site (enabling Digital Experiences cannot be undone); e2e m7.5-site-user runs when SARAL_SF_SITE / SARAL_SF_SITE_USER are set)
- [should] plans: Tag and SLA definitions (owner area maintainer expected/max time), partial (step tags + plan tag filters; no SLA)
- [should] running: Watchdog for frozen runs, partial (step timeouts exist; no process watchdog)
- [should] ui steps: Component mapping for custom LWC / Screen Flow / OmniStudio / HTML5, partial (M10 custom LWC mapped through page objects (shadowPath); Screen Flow / OmniStudio not tried)
- [could] ai: AI test data generation, no (spec M13+)
- [could] ai: Image validator, no
- [could] ai: Intent validator, no
- [could] ai: Migration prompts from other test tools, no
- [could] ai: Utterance generator for agent tests, no
- [could] app testing: SOAP request step, no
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
- [could] page objects: Unused page-object element cleaner, no
- [could] projects: Dark theme, no
- [could] projects: Export a project to a zip archive, no
- [could] projects: Git merge-conflict resolution view, no
- [could] projects: Import a project from a zip archive, no
- [could] reporting: Custom run-monitor hooks in code, no
- [could] reporting: Report summary by tag / owner / functional area / SLA, no
- [could] running: Browser options (switches / prefs / window size), no
- [could] settings: Feature flags / properties file, no
- [could] sf api: Assert live layout against a saved spreadsheet, no
- [could] sf api: Extract an object's layout + field permissions to a spreadsheet, no
- [could] sf api: Generate starter tests + data template per object, no
- [could] projects: Skip welcome and reopen last project, partial (recent list exists; no auto-reopen setting)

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
