# Changelog

## M0 — Monorepo scaffold (2026-12-08)
- pnpm workspace with `apps/studio` and empty `packages/*` (model, metadata, locators, recorder, engine, steps, reporter, cli, mcp).
- Electron + React + TypeScript Studio shell (electron-vite) with a typed preload IPC bridge (`window.saral`), `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- TypeScript strict, ESLint (flat config) + Prettier, Vitest; root scripts `dev`, `lint`, `typecheck`, `test`; GitHub Actions CI.
