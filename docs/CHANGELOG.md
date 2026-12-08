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
- `packages/model`: connections gain `apiVersion` (default 62.0) and `secretRef` on every type; typed secret keys per auth (`password`/`securityToken`, `refreshToken`, `privateKey`).
- `packages/metadata` (jsforce v3): `connect()` for username/password+token, OAuth JWT bearer (RS256 assertion, key from keychain or `certPath`) and OAuth Web (refresh token); `authorizeWeb()` runs the web-server flow with PKCE S256 and a local `localhost:<callbackPort>/callback` redirect, storing the refresh token. `testConnection()` returns org name, org id, user, API version. Secrets only via `KeytarSecretStore` (service `SaralAutomation`); errors redact secrets and `sid`.
- `packages/engine`: `launchLoggedIn()` starts Chromium with a Playwright persistent context and logs in through `frontdoor.jsp?sid=…` straight to Lightning home.
- Studio: Connections panel (add / edit / rename / delete, write-only secret fields, Test connection result card, Authorize… for OAuth web, Open browser). New `connection:*` IPC channels; secret values never cross to the renderer. keytar is rebuilt for Electron on install (`@electron/rebuild`), and jsforce / playwright / keytar stay external to the main bundle.
- e2e: `pnpm e2e` (`e2e/m2-connection.spec.ts`) connects with `SARAL_SF_USERNAME`, `SARAL_SF_PASSWORD`, `SARAL_SF_TOKEN` (optional `SARAL_SF_LOGIN_URL`) and asserts Lightning home is open; it skips when the variables are missing. Run `pnpm e2e:install` once for Chromium.
- Deferred: "login as" user and Experience Cloud / portal users.
- Not yet verified against the Dev org: the e2e was skipped in this environment (no `SARAL_SF_*` set).
