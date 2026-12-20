# Parity report: SaralAutomation vs the target V3

Date: 2026-12-20 · branch `m12a-7-test` (after M12a-6 and the M12a-7 QA pass) · matrix: `features.csv` (224 rows, 206 scored)
Tool: replica-diff `parity.py` (must 3 / should 2 / could 1; partial = ½; skip and ours-only rows excluded).
No layout diff: clean-room rules rule out screenshots of the original (`docs/legal/CLEAN-ROOM.md`), so the scores cover features only.
Verdict: **not shippable** (1 must-have open: installers, M12). Score 82.4, unchanged since M13a: M12a-1…6 improved existing features (notes on F094 custom LWC, F169 evidence, F208 healing; none changes status) and added ours-only rows F221–F224, which are not scored. The M12a-7 pass left no open S1 or S2 bug (`bugs.md`).

## Parity: 82.4 / 100

features 82.4 (206 counted, must-haves 64 of 65 done)

Not shippable yet: 1 must-have features are not done.

## By area, weakest first

- extensibility 0.0 (2 features)
- packaging 0.0 (2 features)
- integrations 0.0 (4 features)
- app testing 0.0 (6 features)
- ai 5.9 (11 features)
- settings 40.0 (3 features)
- connections 65.1 (21 features)
- projects 86.4 (18 features)
- metadata 86.7 (7 features)
- ci 89.1 (12 features)
- reporting 91.7 (7 features)
- sf api 92.0 (13 features)
- page objects 92.3 (7 features)
- ui steps 94.6 (25 features)
- control flow 97.9 (20 features)
- secrets 100.0 (3 features)
- builder 100.0 (12 features)
- editing 100.0 (5 features)
- data 100.0 (12 features)
- running 100.0 (11 features)
- plans 100.0 (5 features)

## Missing, in build order

- [must] packaging: Windows / macOS installers incl. silent install and Apple Silicon, no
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
- [should] connections: Database connection (Oracle PostgreSQL MySQL SQL Server DB2), no
- [should] connections: Email connection Gmail (OAuth or app password), no
- [should] connections: Email connection Microsoft Graph incl. US-gov cloud, no
- [should] connections: REST connection (none basic API key OAuth CC password AWS SigV4), no
- [should] extensibility: Custom step types written in code (typed params + logger), no (our registry already supports it internally; no user-facing API)
- [should] integrations: Jira: create an issue on failure, no (spec M13+)
- [should] integrations: Slack: post results / upload report, no (spec M13+)
- [should] packaging: Auto-update, no
- [should] settings: Settings screen (browsers proxy timeouts AI feature flags), no (spec §8.8)
- [should] ui steps: Download a file into a variable (parsed PDF / text / raw), no
- [should] ai: Self-healing locators at run time, partial (our semantic strategy chain survives layout changes deterministically; no AI healing; M12a-5 fallback locators heal at run time and report Locator healed with Update locator; still no AI healing)
- [should] connections: Cloud browser providers (BrowserStack LambdaTest Sauce Labs), partial (M11 BrowserStack / LambdaTest / Sauce Labs endpoints from keychain or env secrets; unit-tested, not run against a vendor account)
- [should] connections: Experience Cloud / community user connection, partial (M7.5 runAs.site: Run as user into an Experience Cloud site as a member (site log-in-as path, waits for the site home). Not verified against an org: the Dev org has no site (enabling Digital Experiences cannot be undone); e2e m7.5-site-user runs when SARAL_SF_SITE / SARAL_SF_SITE_USER are set)
- [should] ui steps: Component mapping for custom LWC / Screen Flow / OmniStudio / HTML5, partial (M10 custom LWC mapped through page objects (shadowPath); Screen Flow / OmniStudio not tried; Screen Flow / OmniStudio moved to M13; M12a-5 Smart locator records any element of a custom LWC (role / label / stable attributes, fallback locators), checked on saral-dev Saral Tasks and in the M12a-7 journey; Screen Flow / OmniStudio still not mapped)
- [could] ai: AI test data generation, no (spec M13+)
- [could] ai: Image validator, no
- [could] ai: Intent validator, no
- [could] ai: Migration prompts from other test tools, no
- [could] ai: Utterance generator for agent tests, no
- [could] app testing: SOAP request step, no
- [could] ci: Dedicated Jenkins plugin, no
- [could] ci: DevOps-tool hooks (Copado Gearset Flosum via CI webhook), no (covered by CI templates + docs)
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
- [could] settings: Feature flags / properties file, no
- [could] sf api: Generate starter tests + data template per object, no
- [could] ci: CircleCI / Bitbucket / Travis templates, partial (M11 CircleCI and Bitbucket templates; no Travis)
- [could] projects: Skip welcome and reopen last project, partial (recent list exists; no auto-reopen setting)
- [could] sf api: Assert live layout against a saved spreadsheet, partial (M13a Check Page Layout asserts the live page against the page layout or the Lightning record page (Dynamic Forms) in metadata, or a saved YAML baseline; right-click Check page layout in the Recorder; no spreadsheet)
- [could] sf api: Extract an object's layout + field permissions to a spreadsheet, partial (M13a Capture Page Layout saves the record page layout (sections, field order, required, read-only) as a YAML baseline; no spreadsheet or field permissions)

## Left out on purpose (not scored)

- Username + password + security token login: deliberately unsupported: Salesforce is retiring SOAP login and the password flow
- Classic UI vs Lightning UI mode per connection: Skipped by decision (M11): M10 connection `ui: classic` opens Salesforce Classic (UI switcher start page); label / name strategies cover Classic forms. Not run against the org: switching changes the user's UI preference
- Dynamics 365 / Power Apps / Dataverse connections: outside our Salesforce-first scope
- Vendor-hosted parallel execution grid: their hosted infrastructure
- Vendor's own test-management app sync: their separate product
- Legacy AppExchange results package: deprecated upstream
- Salesforce mobile web emulation: Salesforce retired mobile web; upstream dropped it
- Internet Explorer click methods: IE is dead

## Yours, not in the original (not scored)

- Playwright trace + video of failures
- New Test dialog with Salesforce app picker and start page (first steps recorded)
- Docked Recorder: browser and Recorder side by side with a saved split
- Run the whole test or run from a step in the Recorder's browser
- Getting started help and Connect to Salesforce prompt
- Save detection by toast / record id in URL / record header with page and field errors
- Setup guide: first-run wizard project → connect → Sync Metadata → first test
- Record header, highlights, path, record actions and Salesforce controls as semantic targets
- Evidence settings with nearest-wins precedence (run options > step > test > plan > project)
- Recorder Finish and unsaved-changes question on close

## Behaviour notes (M12a-7 QA journey)

- A new user gets from first start to a recorded, passing Account test without writing a locator: Setup guide → CLI alias → Sync Metadata → New Test on Sales · New Account → Set value… / Assert value… popovers → refused Save checked with Check Salesforce message → fixed Save, toast and header asserted → a custom LWC by Smart locator → Finish. 21 journey cases pass in 15.7 min against saral-dev. Keep.
- Assert value… now offers what the page shows for text-field record headers (B08) and for headings / component text (B13); before, the user had to type it or the assert failed. Fixed.
- A custom Lightning tab visited while recording is now recorded as Navigate (B09); before, the recorded test could not replay. Fixed.
- A 2-worker plan reuses the saved browser session and takes the API session from it (B15): no extra login per test, so API steps and _Navigate to app_ stay inside their time limits. Fixed.
- Still visibly rough (S4, open): "Click SaveEdit" step labels (B07), "Page context: sfApp" for custom tabs (B10), the CLI message for a plan passed by path (B16).

## Behaviour notes (M13a)

- First test from scratch: New Test with app and start page opens the browser where the test starts and records Connect / Go To app / Go To page itself. Earlier the user accepted a proposal card for every page change. Keep.
- Recording no longer moves between windows: with the Docked Recorder the browser and the Recorder sit side by side, and the split is remembered. Keep.
- Save: a failed recorded Save now shows the form's errors instead of waiting 30 s in silence. Keep.

## Top five to build next

1. Installers incl. silent install and Apple Silicon (must, M12).
2. Settings screen: browsers, proxy, timeouts, AI flags (should, M12).
3. Auto-update (should, M12).
4. REST connection + REST request step (should, M13b).
5. Email connections and send / receive steps (should, M13b).
