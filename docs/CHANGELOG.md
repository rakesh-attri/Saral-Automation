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
