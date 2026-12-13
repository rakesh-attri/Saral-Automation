# Test plan: Studio flows, M0–M9

Scope: the recon flows (`replica/recon.md`) that M0–M7.5 covers, driven through the real Studio window
(Playwright `_electron`) against the Dev org `saral-dev`, on chromium. Spec: `e2e/studio/flows.spec.ts`.
The Saral Recorder's browser is reached over the **Debug port** (`SARAL_DEBUG_PORT`) and used like a user:
right-click → Add to test, then type in the Studio side panel.

Out of scope here (later milestones): F06 plans and CI (M11), F08 Git (M10).

Every case also checks that the Studio window logs no console errors.

| Case   | Flow | What                                                                                        | Kind     | How       |
| ------ | ---- | ------------------------------------------------------------------------------------------- | -------- | --------- |
| F01-H1 | F01  | Welcome → name → folder picker → project opens with the explorer                            | happy    | automated |
| F01-H2 | F01  | Add a Salesforce CLI alias connection, Test connection shows Org ID                         | happy    | automated |
| F01-E1 | F01  | Connection with a bad alias: Test connection shows an error, the row can be deleted         | negative | automated |
| M3-H1  | S12  | Metadata Explorer: Sync Metadata, find Lead Status, see its picklist values                 | happy    | automated |
| M3-E1  | S12  | Labels with `&` show plain (`D&B Company ID`)                                               | edge     | automated |
| F01-H3 | F01  | New Test with Launch Saral Recorder: test opens, recorder starts on the org                 | happy    | automated |
| F02-H1 | F02  | Accept the Navigate proposal; right-click Last Name, Company, Save; Enter = Add & Run       | happy    | automated |
| F02-E1 | F02  | Saved YAML holds semantic targets only (no XPath/CSS)                                       | edge     | automated |
| F07-H1 | F07  | Re-run Step: edit the Company step, Save & Run; replaced in place, not duplicated           | happy    | automated |
| M7-H1  | S07  | Clone, Undo, Redo, Disable, Save; YAML follows                                              | happy    | automated |
| F16-H1 | S23  | Find Usages on a connection lists the test                                                  | happy    | automated |
| F15-H1 | S23  | Validate Project on the recorded project: no problems                                       | happy    | automated |
| F01-H4 | S01  | Close project, reopen from Recent projects                                                  | happy    | automated |
| M2-H1  | S13  | Open browser from a connection signs in (covered by `e2e/m2-connection.spec.ts`)            | happy    | existing  |
| F02-E2 | F02  | Frame scope, console tabs, record clicks (covered by `m7.5-recorder`, `m6.1-builder-nav`)   | edge     | existing  |
| F05-H1 | F05  | Data file, Test settings, Call Test by drag, If step                                        | happy    | automated |
| F03-H1 | F03  | Run the recorded test from the Run view; editor tabs and split                              | happy    | automated |
| F07-H2 | F07  | Debug the data-driven test: breakpoint, variable, continue, per-row HTML report (B05 watch) | happy    | automated |
| F03-H2 | F03  | Reports: run history, compare two runs, consolidate                                         | happy    | automated |
