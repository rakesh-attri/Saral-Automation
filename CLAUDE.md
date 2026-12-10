# SaralAutomation — instructions for Claude Code

Read `docs/SaralAutomation-Build-Spec.md` before any task. Work one milestone (M0, M1, …) at a time.

## Clean-room rules

- Never copy another vendor's code, XML schemas, docs text, icons, screenshots, product names or feature terms (see `docs/legal/CLEAN-ROOM.md`). Only our own names and formats.
- New names (UI labels, step type ids, YAML keys, identifiers, docs) must come from `docs/GLOSSARY.md`; add a glossary entry first if the concept is new. Never use the terms in `scripts/denylist.txt`. `pnpm brand:check` (part of `pnpm lint`) enforces this.
- Do not decompile or inspect any third-party jar.

## Architecture rules

- Steps store semantic targets (object + field API name + page context). Never persist raw XPath/CSS for Salesforce metadata fields; selectors are resolved at run time by `packages/locators`.
- All execution goes through `packages/engine` — Builder "Add & Run", Studio runs and the CLI share it.
- Renderer never touches Node APIs directly; use the typed preload IPC bridge. `contextIsolation: true`, `nodeIntegration: false`.
- Secrets (passwords, tokens, keys) only in the OS keychain via keytar; never in YAML, logs or reports.
- All schemas in `packages/model` with zod; validate on load and save.

## Code conventions

- TypeScript strict, ESM, pnpm workspaces. No `any` without a comment.
- Each step type lives in `packages/steps/<type>/` with `schema.ts`, `execute.ts`, `ui.tsx`, `*.test.ts`.
- Unit tests with Vitest; e2e with Playwright against the Dev org in `fixtures/sf-dev-org` (creds from env vars `SARAL_SF_*`).

## Definition of done for every milestone

1. `pnpm lint && pnpm typecheck && pnpm test` green.
2. The milestone's e2e check in the spec passes against the Dev org.
3. From M4 onward, the layout-robustness suite still passes.
4. Short note appended to `docs/CHANGELOG.md`.
