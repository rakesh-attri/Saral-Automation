# SaralAutomation — Desktop App & Builder Build Spec

Metadata-driven Salesforce test automation IDE. Clean-room build: we replicate *behaviour and workflow*, never another vendor's code, file formats, text, icons or names (see `docs/legal/CLEAN-ROOM.md`; our terms are in `docs/GLOSSARY.md`).

---

## 1. Product shape

A desktop IDE (Windows / macOS / Linux) with three cooperating pieces:

| Piece | What it is | Tech |
|---|---|---|
| **Studio** | The IDE: project explorer, test editor, metadata explorer, runner, reports | Electron + React + TypeScript |
| **Builder** | Live browser session + side panel that turns right-clicks on Salesforce into test steps | Playwright-driven Chromium + injected recorder script + React panel |
| **Engine** | Headless runtime shared by Studio, Builder ("Add & Run"), CLI and CI | Node + Playwright + jsforce |

Everything executes through one Engine, so a step behaves identically in the Builder, in a Studio run, and in `saral run` on CI.

---

## 2. Monorepo layout

```
saral-automation/
├─ apps/
│  └─ studio/                 Electron app
│     ├─ main/                main process: IPC, windows, engine host, secrets (keytar)
│     ├─ preload/             typed IPC bridge (contextIsolation on)
│     └─ renderer/            React UI (Studio + Builder side panel)
├─ packages/
│  ├─ model/                  zod schemas: project, test case, step, page object, plan, env
│  ├─ metadata/               SF connections, describe/UI-API fetch, SQLite cache, diff refresh
│  ├─ locators/               semantic ref -> DOM resolution strategies (Lightning, Classic, VF, LWC, Community)
│  ├─ recorder/               script injected into the browser: hover highlight, right-click capture
│  ├─ engine/                 step executors, waits, retries, variables, expressions, functions, debugger
│  ├─ steps/                  one folder per step type (ui-connect, ui-navigate, ui-page-context, ui-action, sf-api-*, if, for-each…)
│  ├─ reporter/               HTML, JUnit XML, JSON, screenshots, video
│  ├─ cli/                    `saral` command
│  └─ mcp/                    MCP server (later phase)
├─ fixtures/sf-dev-org/       sample metadata + e2e tests against a Developer Edition org
└─ docs/
```

Tooling: pnpm workspaces, TypeScript strict, Vitest (unit), Playwright Test (e2e), electron-builder (installers), SQLite via better-sqlite3, jsforce v3, Monaco for the expression editor.

---

## 3. Project files on disk (our own format)

```
my-project/
├─ saral.project.yaml          name, default env, browser defaults
├─ environments/uat.yaml        connection refs, variables per env
├─ connections/*.yaml           connection definitions (secrets stored in OS keychain, never in files)
├─ tests/**/*.test.yaml         test cases
├─ pageobjects/**/*.po.yaml     page objects for non-metadata pages (declarative, zod-validated)
├─ data/                        xlsx / csv / json for data-driven runs
├─ plans/*.plan.yaml            test plans (folders of tests + tags + env + parallelism)
└─ .saral/cache/<org-id>.db     metadata cache (git-ignored)
```

### A UI step (the thing the Builder produces)

```yaml
- id: s_7f2a
  type: ui.pageContext           # UI-page-context container
  connection: AdminUAT
  page:
    kind: sfRecord            # sfRecord | sfList | sfHome | sfApp | vf | community | pageObject
    object: Lead
    mode: new                 # new | edit | view | clone
    recordType: null
  steps:
    - id: s_7f2b
      type: ui.action
      target:
        kind: sfField          # sfField | sfButton | sfRelatedList | sfTab | sfAction | poField
        object: Lead
        field: Status          # API name — NOT a selector
        section: null
      interaction: set
      value: { type: text, expr: "New" }
      flags: { leaveField: false, pressEnter: false }
      waits: { before: auto, after: auto, timeoutMs: 30000 }
      options: { screenshot: onFailure, continueOnFail: false, retries: inherit, disabled: false }
```

**Page objects (decided 2026-12-13, M10):** page objects are declarative YAML files (`*.po.yaml`, `PageObjectSchema` in `packages/model`), not TypeScript, so Studio can edit them in a form and source view, refactor them (rename / move with every reference) and list their usages. Each element has ranked locators (`id`, `label`, `text`, `css`, `xpath`, `js`, `shadowPath`); a `js` locator is a script string evaluated only inside the browser page. Page objects never contain code that runs in Studio or the Engine. User-written code (custom step types, M13) will live in separate, clearly marked code files, never in page objects.

**Key design rule:** steps store a *semantic reference* (object + field API name + page context), not an XPath. The locator package resolves it to DOM at run time. This is what makes tests survive layout moves, Classic↔Lightning, Dynamic Forms, etc.

---

## 4. Metadata engine (`packages/metadata`)

### Connections
OAuth Web Server flow (PKCE, local loopback redirect `http://localhost:<port>/callback`, refresh token stored), OAuth JWT Bearer (key file path + consumer key + username), OAuth Client Credentials (My Domain URL + consumer key/secret), and Salesforce CLI alias (instance URL from `sf org display --target-org <alias> --json`, access token from `sf org auth show-access-token` when the CLI hides it). Later: "login as" user, Experience Cloud / portal user. Username/password/security-token login (SOAP `login()` or the OAuth password flow) is not supported — Salesforce is retiring it. Refresh tokens, consumer secrets and private keys go to the OS keychain via `keytar`. Setup guide: `docs/connections-setup.md`.

### What to fetch per org
| Data | API |
|---|---|
| Object list | `/sobjects` (global describe) |
| Fields, types, picklists, lookups, labels | `/ui-api/object-info/{obj}` (+ `/picklist-values/{rtId}`) |
| Record types | object-info `recordTypeInfos` |
| Page layouts (sections, field order, required) | `/ui-api/layout/{obj}?mode=Create|Edit|View` |
| Lightning record pages / Dynamic Forms | Tooling API `FlexiPage` |
| Actions & buttons | `/ui-api/actions/record/{id}` + describe layouts |
| Apps & tabs | `/ui-api/apps`, `/tabs` |
| LWC / Aura bundles | Tooling `LightningComponentBundle`, `AuraDefinitionBundle` |
| VF pages | Tooling `ApexPage` |

### Cache
SQLite per org: `objects`, `fields`, `picklists`, `layouts`, `flexipages`, `actions`, plus `etag/lastModified`. Load lazily (object on first use) with a background warm-up of the objects the project references.

**Sync Metadata** dialog: *Reconnect only* · *Sync changed* (compare `LastModifiedDate` via Tooling) · *Sync all*.

### Metadata Explorer (Studio panel)
Tree: Objects → Fields / Record Types / Layouts / Actions; Apps; LWC; VF. Drag a field into a test to create a step; "Find usages" shows tests referencing it.

---

## 5. Locator engine (`packages/locators`)

`resolve(ref, pageContext, page) → Locator` tries an ordered chain of strategies and records which one won (used later for self-healing and reporting).

For `sfField` on a Lightning record form:

1. `[data-target-selection-name="sfdc:RecordField.{Object}.{Field}"]` (layout item)
2. `lightning-input-field[field-name="{Field}"]` / `records-record-layout-item[field-label="{label}"]`
3. Label match from metadata label → nearest input in the same `force-record-layout-item`
4. Accessible-name match (`getByLabel(label, {exact:true})`) scoped to the active modal / tab
5. Page-object fallback (user-defined CSS / XPath / JS)

Then a **type adapter** picks the concrete control from the field's metadata type:

| SF type | Control adapter |
|---|---|
| string, email, phone, url, textarea | `lightning-input` / `textarea` |
| picklist | `lightning-combobox` (open → pick option by label or index) |
| multipicklist | dual listbox (move items) |
| boolean | checkbox |
| date / datetime | `lightning-datepicker` / `lightning-datetimepicker` (type text, locale-aware formatting) |
| reference (lookup) | `lightning-lookup` / `lightning-grouped-combobox` (type → wait for results → pick) |
| currency, double, percent | numeric input with locale formatting |
| richtext | `lightning-input-rich-text` |

Scoping: always resolve inside the **active** context first (topmost modal → active console sub-tab → active page), because Lightning keeps hidden duplicate DOM for cached tabs.

Shadow DOM: Playwright pierces open shadow roots; for synthetic-shadow LWC use the CSS engine. Keep a `deepQuery` helper for closed/edge cases.

---

## 6. The Builder (the part in your screenshot)

### 6.1 How it runs

```
┌──────────────── Studio (Electron) ────────────────┐
│ Test editor      │  Builder side panel (React)    │
│ (step tree)      │  ┌ Location     ┐            │
│                  │  ├ Element       ┤            │
│                  │  ├ Interaction    ┤  Add | Add & Run
│                  │  ├ Waits          ┤            │
│                  │  └ Options        ┘            │
└────────▲─────────┴───────────▲────────────────────┘
         │ IPC                 │ IPC (capture events)
   Engine (main process) ── Playwright ── Chromium window (real Salesforce)
                                         └─ recorder script injected
```

1. User clicks **Launch Builder** (or ticks it when creating a test). Main process starts Chromium via Playwright `launchPersistentContext` (keeps the session), logs in using the selected connection (frontdoor.jsp with session id — no password typing), opens the app.
2. `page.addInitScript(recorder.js)` + `page.exposeBinding('__saralCapture', …)` on every page/frame.
3. Recorder shows a hover highlight. Right-click → custom menu: **Add to test**, **Add assertion**, **Refresh locators**, **Inspect**.
4. Recorder sends a raw capture: element path, attributes, nearest LWC/Aura host tags, `data-target-selection-name`, label text, URL, frame, modal/tab context.
5. Engine **interprets** the capture (section 6.2) into a *draft step* and sends it to the side panel.
6. User edits the panels → **Add** (save only) or **Add & Run** (save, then execute through the Engine in the same browser; Enter = Add & Run).
7. The step appears in the test tree at the current insertion point (after the selected step, or as child of the selected container).

### 6.2 Capture → draft step (the interpreter)

```
pageContext = parseUrl(url)
  /lightning/o/{Obj}/new          → sfRecord, mode=new
  /lightning/r/{Obj}/{id}/view    → sfRecord, mode=view
  /lightning/r/{Obj}/{id}/edit    → sfRecord, mode=edit
  /lightning/o/{Obj}/list         → sfList
  /apex/{Page}                    → vf
  /s/…                            → community
  modal "New Lead" over list view → sfRecord(new) inside modal
target = classify(capture)
  layout item with sfdc:RecordField.X.Y → sfField(X, Y)
  button in record header / modal footer → sfButton(name from actions metadata or label)
  related list card                      → sfRelatedList
  row in list/related table               → table row target (Row Scope)
  anything unknown                        → offer "Create page object field" (generates PO entry + locator candidates)
fieldMeta = cache.field(X, Y)          → label, type, picklist values, required, updateable
draft.valueType   = from fieldMeta.type
draft.interaction = default for type/context (editable → set, read-only/view mode → read/assert, button → click)
draft.value       = current DOM value (if any)
draft.locatorCandidates = ranked list from locator engine (shown in Element ▸ advanced)
```

### 6.3 Side-panel sections — what each one does

**① Location** (Element Tree before M11.6) — *where* the step happens
- **Main page**: auto-filled ("Lead · New"); dropdown to switch between *Salesforce layout* (metadata) and *Page object*.
- Page mode (New/Edit/View/Clone), record type, app.
- Sub-context: modal, console sub-tab, related list, section, frame. Shown as breadcrumbs; editable.
- "Wrap in new Page Context step" vs "Add to current Page Context step" (auto-decided: same page context → reuse).

**② Element** (Element Info before M11.6) — *what* element
- **Field name**: searchable dropdown of all fields of that object from the cache (label + API name), "Existing field" vs "New page object field".
- **Value type**: derived from metadata (Text, Picklist, Boolean, Date, Lookup, Number…); overridable.
- Read-only metadata chips: required, updateable, length, picklist values.
- **Locator** (advanced, collapsed): strategy chain preview, chosen locator, "Refresh locators", "Pick again", "Test locator" (highlights match count live).
- **AI Steps** toggle (later phase): natural-language → steps.

**③ Action** — *what to do*. The list is filtered by target type:

| Interaction | Applies to | Value input |
|---|---|---|
| Set | editable fields | value / expression / variable; picklist → value dropdown from metadata |
| Select by position | picklist, combobox, radio | integer |
| Clear | editable fields | — |
| Read / Assert | any field | assertion builder: equals / contains / matches / not / empty, save to variable |
| Click | buttons, links, tabs, fields | — |
| Click and confirm / Click and cancel | buttons that open a confirm dialog | — |
| Double click, Right click / Context menu, Hover | any | context menu → item label |
| Select / Deselect (multi) | multipicklist, dual listbox | list |
| Upload file | file input | path / data file |
| Drag to | drag targets | target ref |
| Read attribute / Assert state | any | visible, enabled, required, read-only, attribute name |

Plus per-interaction flags: **Leave field**, **Press Enter after**, **Type slowly** (char delay), **Clear before set**.
Value editor accepts literals, `{Variable}`, functions (`{DateAdd(TODAY, 3)}`, `{UniqueId()}`), and data-row columns.

**④ Timing** (Waits before M11.6) — *when*
- Before: Auto (recommended) / none / custom.
- After: Auto / none / wait for page load / wait for element / wait for text / fixed sleep.
- **Auto wait** = element attached + visible + enabled + stable, **and** "Lightning idle": no visible `lightning-spinner` / `.slds-spinner`, no pending XHR to `/aura` or `/webruntime` for N ms, and (if present) Aura's pending-action queue empty.
- Timeout (ms), polling interval, "wait for field to refresh after set" (dependent picklists, formula updates).

**⑤ Behaviour** (Options before M11.6) — *how to behave*
- Screenshot: never / on failure / always / before & after.
- On failure: fail test / continue / retry N times (override project auto-retry).
- Disabled, Description/Comment, Tags.
- Scroll into view, highlight during run, store result in variable.

Footer: **Add** · **Add & Run** · **Cancel**, status line ("Resolved via data-target-selection-name ✓ 1 match").

### 6.4 Test tree editing (Studio and Builder share it)
Multi-select (Ctrl/Cmd), group, drag with drop-guide, clone, disable, delete, "add step before/after/as child" via a searchable step palette. Undo/redo through an operation log on the test document.

### 6.5 Debugging inside the Builder
Breakpoints on steps, Run to here, Step over, Step back (re-runs from last checkpoint), pause on failure, live variables panel, screenshot strip, console + network log tail.

### 6.6 New Test dialog and Docked Recorder (M13a)
- **New Test dialog**: name, folder (pick or *New folder*), connection, *App* (the org's apps from the Metadata Cache), optional *Start page* (object + New / List / Record), *Launch Saral Recorder*, *Docked Recorder*. The test starts with UI Connect, UI Navigate to the app and UI Navigate to the start page; the Recorder replays the UI Navigate steps through the Engine after login, so the browser opens there.
- **Docked Recorder**: the browser on the left and a compact Recorder window on the right, side by side over the screen's work area; the split is saved (`userData/ui-settings.json`). The window has the step tree (Step Library, delete, move, group, disable, Save), the five sections, *Run test*, *Run from here*, *Open in Studio* and *Undock*. While docked, page changes are recorded as steps without proposal cards (Auto page steps).
- **Save detection** (Engine and Recorder): after Save, the first of a success toast, the record id in the URL or the record header counts as saved; page or field errors that stay count as failed.

---

## 7. Engine (`packages/engine`)

- Step executor registry: each step type = `{ schema, defaultUI, execute(ctx) }`.
- Context: variables (scopes: test, reusable, plan, env), connection sessions, data row, browser/page handles.
- Expression language: `{Var}`, `{Obj.Field}`, functions (Count, DateAdd, DateFormat, DateParse, NumberFormat, Round, StringReplace, StringTrim, StringNormalize, UniqueId, IsSorted, Not, GetEnvironmentVariable, TestCaseName, …) — implement our own parser (e.g. with `chevrotain`).
- Control flow steps: Group, If, For Each, While, Switch, Break, Fail, Finally, Sleep, Wait For, Set Values, Assert, List Compare, Call Test (parameters in/out).
- Salesforce API steps: Connect, Create, Read, Update, Delete, Query (SOQL), Apex Execute (anonymous), Bulk; results bind to variables.
- Auto-retry, step timeouts, global "Lightning idle" hook, video/trace (Playwright trace viewer for failures).

---

## 8. Studio screens (desktop)

1. Welcome / open project / new project / clone from Git
2. Project explorer (tests, page objects, data, plans) + Git status
3. Test editor: step tree + properties panel (same five sections as the Builder)
4. Metadata Explorer + Connections + Environments + Secrets
5. Test Plans editor (folders, tags, env, browser, parallel workers)
6. Run view: live progress, per-step results, screenshots, rerun failed
7. Reports browser (history, compare runs)
8. Settings (browsers, proxy, timeouts, AI provider, feature flags)

---

## 9. CLI & CI

```
saral run tests/lead/*.test.yaml --env uat --browser chrome --headless --workers 4
saral run --plan regression --tags smoke --report html,junit --out results/
saral cache refresh --connection AdminUAT --changed
saral lint
```
Ship: Docker image, GitHub Actions / Azure Pipelines / Jenkins / GitLab templates, secrets from env vars.

---

## 10. Build order for Claude Code

Each milestone ends with a green e2e test against a free Developer Edition org. Feed Claude Code one milestone at a time.

| # | Milestone | Done when |
|---|---|---|
| M0 | Monorepo scaffold, Electron shell, typed IPC, CI lint/test | App opens, `pnpm test` green |
| M1 | `model` schemas + YAML load/save + project explorer | Create/open project, edit raw test |
| M2 | Connections (pwd, OAuth web, JWT) + keychain + frontdoor login | Browser opens logged in to Dev org |
| M3 | Metadata fetch + SQLite cache + Metadata Explorer + Reload dialog | Lead fields/picklists browsable |
| M4 | Locator engine for `sfField`/`sfButton` on Lightning record pages + type adapters | Unit + e2e: set every Lead field type on New Lead |
| M5 | Engine core: executor, variables, expressions, waits, UI Connect/Navigate/Page Context/Action | YAML test creates a Lead end-to-end |
| M6 | **Builder v1**: recorder injection, right-click capture, interpreter, side panel 5 sections, Add / Add & Run | Record the Lead test by clicking, replay passes |
| M7 | Test tree editing (multi-select, drag, group, clone, disable, undo) + step palette | — |
| M8 | Control-flow + SF API steps + reusable tests + data-driven (xlsx/csv/json). Includes: If/Else, For Each, While, Switch, Break, Fail, **Finally**, Sleep, Wait For; numeric/regex assert operators; test-level error mode (skip / continue); result scopes (run / folder / test / group / step); reusable tests with in/out params, call step by drag, browser-session reuse across calls; SF API Read, Update, Apex execute, Bulk, Convert Lead, Submit/Approve, **record cleanup registry**; drag object/field from the Metadata Explorer into a test; fill fields from a data row; standalone alert step; asserts for page messages, validation message, picklist options; Navigate refresh/back/forward; Excel/CSV/JSON sources plus a row filter, run-per-row, write to Excel, read file/URL, regex match/split, list compare; password-type variables | Data-driven Lead test with 5 rows |
| M9 | Runner UI, debugger (breakpoints, step), HTML/JUnit reports, screenshots/video. Includes: run from editor / folder, abort, a run tab per run; environment + browser selector in the IDE; edit an existing Builder step and run it again; Builder variables / step-output view; editor tabs + side-by-side split; explorer filters (recent / favourites); CSV results export; record ids in reports; screenshot area (field vs full page); run-introspection functions (selected env, test path, outcome, errors); expression editor with content assist | — |
| M10 | Page objects for VF / external pages, list & related-list (Row Scope), console apps, modals, LWC. Includes: page-object editor (form + source), locator kinds, per-field waits, table mapping, folders; map an unknown element to a page-object field from the Builder; recording on non-SF pages; component mapping for custom LWC / Screen Flow / OmniStudio; table-column and tooltip asserts; window handling (main / newest / close); frame scoping; console tab context; **run-as-user (via an admin connection) and Experience Cloud / portal users** (deferred since M2); Classic UI mode; find usages; page-object rename/move refactoring; non-English org labels; "add all required fields" in the Builder | Layout-change robustness suite passes |
| M11 | Test plans, tags, parallel workers, CLI, Docker, CI templates. Includes: plan folders / instances with overrides; setup & teardown tests; test cycles (rerun failed / failed + skipped) with consolidated report; tag + SLA definitions and report grouping; per-environment connection overrides; secrets from env vars (CLI > env > project precedence); global retry override; process watchdog; Firefox / Edge / headless launch + browser options; proxy profiles; remote grids (Playwright / Selenium) and BrowserStack / LambdaTest / Sauce Labs; CI cache mode (reuse / refresh / reload); email results; remote trigger via webhook; Git clone / status / commit / push in Studio; `saral lint` | Runs in GitHub Actions |
| M12 | Packaging: electron-builder installers, auto-update, code signing. Includes: silent install, Apple Silicon build; Settings screen (browsers, proxy, timeouts, AI, feature flags) + properties file; dark theme; reopen last project; project zip import/export | Installable on Win/Mac |
| M13+ | Recorder UX, DB / email / PDF / REST steps, Jira/Slack, BDD, AI (self-heal, NL steps, data gen), MCP server. Split (decided 2026-12-17): **M13a** Saral Recorder UX (New Test dialog with app + start page, Docked Recorder, run / edit from the Recorder, Getting started), layout steps (Check / Capture Page Layout) and Save detection; **M13b** app testing (DB, email send/receive, REST, SOAP, file download + PDF/Word text asserts); **M13c** integrations (Jira, Slack, Zephyr, TestRail, DevOps-tool webhooks, Jenkins plugin, real-device clouds, SSO + TOTP); **M13d** AI (NL authoring in the Builder, LLM provider manager + admin off switch, AI self-heal, data generation, utterance / intent / image validators, Agentforce API steps) and MCP server; **M13e** extensibility & org tools (custom step API, layout extract to a spreadsheet, starter-test generation, record explorer, page-object cleaner, Git conflict view) | — |

Milestone scope above was widened on 2026-12-09 from a public-docs parity review of the incumbent tool (`replica/parity.md`, `replica/features.csv` → `milestone` column; sources in `docs/legal/parity-sources.md`). Out of scope by decision: username/password login, Dynamics 365 / Power Platform, mobile-web emulation, vendor-hosted grid / test-management sync.

**Robustness suite (run every milestone from M4):** move fields between sections, switch Lead to Dynamic Forms, rename a section, add a record type → recorded tests must still pass without edits.
