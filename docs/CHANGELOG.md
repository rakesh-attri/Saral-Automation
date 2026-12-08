# Changelog

## M0 — Monorepo scaffold (2026-12-08)
- pnpm workspace with `apps/studio` and empty `packages/*` (model, metadata, locators, recorder, engine, steps, reporter, cli, mcp).
- Electron + React + TypeScript Studio shell (electron-vite) with a typed preload IPC bridge (`window.saral`), `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- TypeScript strict, ESLint (flat config) + Prettier, Vitest; root scripts `dev`, `lint`, `typecheck`, `test`; GitHub Actions CI.

## M1 — Model & project explorer (2026-12-08)
- `packages/model`: zod schemas for project, environment, connection (rejects secret keys — keychain only), test case, steps (`ui.onScreen`, `ui.action` with semantic targets only, `group`), page object ref and test plan.
- YAML load/save (`parseYaml` / `toYaml`) with `ModelValidationError` reporting `file:line:col path: message`; Node helpers in `@saral/model/node` (`loadProject`, `loadFile`, atomic `saveFile`, `createProject`).
- Studio: Welcome screen (new / open / recent projects), project explorer tree with error badges, read-only test viewer showing the step tree, problems panel with file:line.
- `fixtures/sample-project` with a Create Lead test, dev environment, connection and smoke plan.
- Spec's "edit raw test" deferred: M1 viewer is read-only by request. No Dev-org e2e for M1.

## M2 — Connections, keychain, frontdoor login (2026-12-08)
- Connection types: OAuth Web (PKCE S256 + local loopback redirect, refresh token in keychain), OAuth JWT Bearer (key file or keychain key), OAuth Client Credentials (My Domain URL required), Salesforce CLI alias (`sf org display`, falling back to `sf org auth show-access-token` when the CLI hides the token; ANSI colour stripped from CLI output).
- Username/password/security-token login removed (SOAP `login()` and the OAuth password flow): Salesforce is retiring SOAP `login()`, and the Dev org rejects it with "SOAP Login Disabled". `auth: password` YAML no longer validates.
- `packages/model`: connections gain `apiVersion` (default 62.0) and `secretRef` on every type; typed secret keys per auth; CLI aliases restricted to letters, digits and `. @ + - _`.
- `packages/metadata` (jsforce v3): `connect()`, `authorizeWeb()`, `testConnection()` (org name, org id, user, API version), `KeytarSecretStore` (service `SaralAutomation`); errors redact secrets and `sid`.
- `packages/engine`: `launchLoggedIn()` starts Chromium with a Playwright persistent context and logs in through `frontdoor.jsp?sid=…` straight to Lightning home.
- Studio: Connections panel (add / edit / rename / delete, write-only secret fields, Test connection result card, Authorize… for OAuth web, Open browser); `connection:*` IPC channels; secret values never reach the renderer. keytar is rebuilt for Electron on install; jsforce / playwright / keytar stay external to the main bundle.
- Docs: `docs/connections-setup.md` (External Client App setup, callback `http://localhost:<port>/callback`, scopes `api refresh_token web`); spec §4 Connections updated.
- e2e (`pnpm e2e`): uses `SARAL_SF_CLI_ALIAS`, else `SARAL_SF_CLIENT_ID` + `SARAL_SF_USERNAME` + `SARAL_SF_JWT_KEY_FILE`; skips otherwise. **Passed against the Dev org via CLI alias**; the JWT path is covered by unit tests only.
- Deferred: "login as" user and Experience Cloud / portal users.

## M3 — Metadata fetch, SQLite cache, Org Browser (2026-12-08)
- `packages/model`: zod schemas for normalized org metadata (object summary, object/fields/record types, picklists per record type, layouts, actions, apps/FlexiPages/LWC/Aura/VF, reload modes).
- `packages/metadata` (REST, UI API and Tooling only — no SOAP): global describe, `ui-api/object-info` (types, lengths, required/createable/updateable, lookups, controllers, record types), picklist values per record type, `ui-api/layout` in Create/Edit/View, object actions (UI API + describe-layout buttons), `ui-api/apps`, Tooling `FlexiPage`, `LightningComponentBundle`, `AuraDefinitionBundle`, `ApexPage`.
- SQLite cache per org in `.saral/cache/<orgId>.db` (better-sqlite3, WAL); every row validated with the model schemas on write and read. `MetadataService` loads lazily (object on first use, concurrent loads de-duplicated) and warms up the objects referenced by project tests in the background (3 at a time, progress events).
- Reload: *Reconnect only* (new session, cache kept) · *Refresh changed* (Tooling `LastModifiedDate` on CustomObject / CustomField / Layout / RecordType / FlexiPage / LWC / Aura / VF since the last sync, plus a UI API eTag check for cached objects, since standard picklist edits carry no Tooling date) · *Refresh all*.
- Studio: Org Browser panel (connection picker, search box over objects and cached fields, tree Objects › Fields / Record Types / Layouts / Actions, Apps, Lightning Pages, LWC, Aura, VF; field details pane with label, API name, type, length, lookup targets, required/updateable chips, picklist values per record type; New/Edit/View layout view) and Reload Cache dialog. `metadata:*` IPC channels plus a `metadata:progress` event on the preload bridge.
- better-sqlite3 13 ships N-API prebuilds, so one binary loads under Node (Vitest, Playwright) and Electron 45 — no Electron rebuild needed (verified by launching Studio).
- e2e `e2e/m3-metadata.spec.ts` (`SARAL_SF_CLI_ALIAS=saral-dev`): **passed against the Dev org** — Lead Status = Open - Not Contacted, Working - Contacted, Closed - Converted, Closed - Not Converted; New (Create) layout sections = Lead Information, Address Information, Additional Information, Description Information; second open served from the cache. Shared env helper moved to `e2e/env.ts`.
- Deferred: record-level actions (`/ui-api/actions/record/{id}` needs a record), drag a field into a test, "Find usages", `saral cache refresh` CLI command.
