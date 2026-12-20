# Test plan: Studio, CLI and Docker flows, M0–M12a-6

Scope: the recon flows (`replica/recon.md`) that M0–M7.5 covers, driven through the real Studio window
(Playwright `_electron`) against the Dev org `saral-dev`, on chromium. Spec: `e2e/studio/flows.spec.ts`.
The Saral Recorder's browser is reached over the **Debug port** (`SARAL_DEBUG_PORT`) and used like a user:
right-click → Add to test, then type in the Studio side panel.

Out of scope: F08 Git round-trip beyond the Studio commit (G-H1). Browser: chromium unless a case names another.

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

## M10–M11 cases (added for the M11.5 pass)

| Case   | Flow | What (steps → expected)                                                                                                 | Kind     | Where  |
| ------ | ---- | ----------------------------------------------------------------------------------------------------------------------- | -------- | ------ |
| F01-H5 | F01  | New project → CLI alias `saral-dev` → Test connection → Sync Metadata → Org ID shown, Account/Lead listed               | happy    | Studio |
| F01-N1 | F01  | Create a project in a folder that already holds one → clear error, nothing overwritten                                  | negative | Studio |
| F02-H2 | F02  | Record on Salesforce: New Lead, 3 fields, Save, Add & Run each → steps pass, YAML has semantic targets only             | happy    | Studio |
| F02-H3 | F02  | Record on a non-Salesforce web page: click, type, assert text → page-object refs saved, run passes                      | happy    | Studio |
| F02-H4 | F02  | Unknown element → map to a page-object field from the Saral Recorder panel → element in `*.po.yaml`, step uses it       | happy    | Studio |
| PO-H1  | M10  | Page-object editor: edit locators in form, switch to source and back, save → both views agree, schema-valid             | happy    | Studio |
| PO-H2  | M10  | Rename / move a page object → every referencing test updated; Find Usages lists them                                    | happy    | Studio |
| PO-E1  | M10  | Element whose first locator fails and second works → run falls back and passes                                          | edge     | Studio |
| F04-H1 | F04  | Reusable test with in/out params called from another → values pass through; empty required param → clear error          | happy    | Studio |
| F05-H2 | F05  | Data-driven test on a 3-row CSV, then a row filter → 3 (or filtered) iterations, per-row report                         | happy    | Studio |
| F05-E1 | F05  | Data-driven test on an empty CSV → reported as "no rows", not passed                                                    | edge     | Studio |
| F06-H1 | F06  | Plan: folder + 2 instances, tags, setup/teardown, 2 workers → Run plan → rows split across workers, setup/teardown once | happy    | Studio |
| F06-H2 | F06  | Run the plan filtered by tag `smoke` → only tagged tests run                                                            | happy    | Studio |
| F06-E1 | F06  | Rerun-failed cycle after one forced failure → only the failed test reruns; consolidated report                          | edge     | Studio |
| F06-N1 | F06  | Plan with an unknown tag / missing test ref → validation error, no run                                                  | negative | Studio |
| F03-H3 | F03  | Abort a running plan → run stops, report marks it aborted                                                               | edge     | Studio |
| F07-H3 | F07  | Debug a failing step: breakpoint, step over, edit the step, re-run → edited step passes in place                        | happy    | Studio |
| F03-H4 | F03  | Report: open HTML, failure screenshot, JUnit export, grouped by tag → files exist, counts match                         | happy    | Studio |
| G-H1   | M11  | Git in Studio: init, status, commit → commit in `git log`                                                               | happy    | Studio |
| CLI-H1 | F06  | `saral run <plan> --workers 2 --browser chromium --headless` → exit 0, HTML + JUnit written                             | happy    | CLI    |
| CLI-N1 | F06  | Same plan with a forced failing test → exit ≠ 0, failed step's error printed                                            | negative | CLI    |
| CLI-E1 | M11  | Secret precedence CLI flag > env var > project → CLI value wins; no secret in logs or report                            | edge     | CLI    |
| CLI-H2 | M11  | `saral lint` on the project → no problems; broken YAML → file and line reported                                         | happy    | CLI    |
| CLI-H3 | M11  | Same plan on firefox and edge, headless → passes                                                                        | happy    | CLI    |
| DK-H1  | F06  | Build `docker/Dockerfile`, run the plan with OAuth JWT (key file) → exit 0, artifacts on the mounted volume             | happy    | Docker |
| DK-N1  | F06  | Docker run without `SARAL_SF_*` env → clear auth error, exit ≠ 0, no secret echoed                                      | negative | Docker |

## M13a cases (Saral Recorder UX, layout steps)

| ID         | Flow | Case                                                                                                                                                                                           | Kind  | Where  |
| ---------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------ |
| M13A-HELP1 | F01  | Welcome shows Getting started (Connect → Sync Metadata → New Test → Record → Run); a new project shows Connect to Salesforce → Connections                                                     | happy | Studio |
| M13A-NT1   | F01  | New Test: New folder, app Sales, start page Lead · New, docked → browser logged in, in Sales, on New Lead; tree: Connect, Go To app, Go To New Lead                                            | happy | Studio |
| M13A-DK1   | F02  | Docked Recorder right of the browser; drag the split → browser follows, split saved; Undock → panel in Studio; Dock Recorder → window back                                                     | happy | Studio |
| M13A-REC1  | F02  | Record Last Name, Company, Status and an assertion on Status, Save (Save detection) → YAML semantic, app LightningSales                                                                        | happy | Studio |
| M13A-RUN1  | F03  | Run test from the Docked Recorder → passed; delete the assertion, run again → passed; Run from here (Company) → passed                                                                         | happy | Studio |
| M13A-LAY1  | F02  | Step Library → Capture Page Layout after Company; Run from here → baseline file written                                                                                                        | happy | Studio |
| M13A-LAY2  | —    | Check Page Layout on New Lead vs metadata and a captured baseline → passed; fixture move-field deployed → baseline check fails on Phone, metadata check passes                                 | edge  | Engine |
| M13A-LAY3  | F02  | Right-click Company on the Sales app's Dynamic Forms New Lead → Check page layout → step added in the Page Context, runs and passes against Lead_Dynamic_Forms                                 | happy | Studio |
| M13A-LAY4  | —    | Sales app New Lead: Check Page Layout (metadata) compares with Lead_Dynamic_Forms (found from the page) → passed; fixture df-move-field → baseline check fails on Phone, metadata check passes | edge  | Engine |
| M13A-SAVE1 | —    | Save detection: toast before redirect, header without URL change, URL, field error with label, page error, timeout                                                                             | edge  | Unit   |

## M12a-7 cases — new-QA-user journey through M12a-6

One serial journey in the real Studio window (Playwright `_electron`, fresh user data, first run) on chromium
against `saral-dev` (`SARAL_SF_CLI_ALIAS=saral-dev`). Spec: `e2e/studio/m12a7-journey.spec.ts`. The Saral
Recorder's browser is driven over the Debug port like a user: right-click → _Set value…_ / _Assert value…_
Quick add popovers, _Save & Run_. Account New is the start page (the earlier journeys all used Lead).
Every case also checks: no Studio console errors, no 5xx from Studio's own IPC, YAML has semantic targets only.

Order note: the header Name can only be asserted once the Account exists, so the header assert (J08) runs
after the fixed Save, not before the failed one. Run order: J01–J14, J17, J18, J19, then J15 and J16 (the plan
uses the J17 and J18 tests). E1 runs inside J04, E2 inside J10, E3 is the J07 Account Name, E4 inside J12.

| ID        | Flow | Case (steps → expected)                                                                                                                                                                                                                                                                                                                                                | Kind     | Where  |
| --------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------ |
| M12A7-J01 | F01  | First run → Setup guide: Get started → create project → _Salesforce CLI alias_ `saral-dev` → Save connection → Test connection shows the Org ID                                                                                                                                                                                                                        | happy    | Studio |
| M12A7-J02 | F01  | Setup guide _Sync Metadata_: progress bar to done; Metadata Explorer lists Account with its fields; New Test app list reads from the cache (no "Loading apps…")                                                                                                                                                                                                        | happy    | Studio |
| M12A7-J03 | F01  | New Test (not the guide's pre-filled one): name `Account smoke`, folder `account`, app **Sales**, start page _New record · Account_, Docked → Recorder on New Account; tree Connect, Go To app, Go To New Account                                                                                                                                                      | happy    | Studio |
| M12A7-J04 | F02  | Right-click Phone → _Set value…_ popover → `+1 555 0100` → Save & Run ✓; right-click Rating → _Set value…_ picklist `Hot` ✓                                                                                                                                                                                                                                            | happy    | Studio |
| M12A7-J05 | F02  | Right-click Rating → _Assert value…_ shows current value `Hot` → Save & Run ✓; Running indicator and Step timing in Status history                                                                                                                                                                                                                                     | happy    | Studio |
| M12A7-J06 | F02  | Click Save with Account Name empty → "We hit a snag" dialog; _Assert value…_ on the dialog adds _Check Salesforce message_ (Name required) ✓; the Save step gets _Expect save error_                                                                                                                                                                                   | negative | Studio |
| M12A7-J07 | F02  | Close the error dialog (Salesforce control `Close error dialog`) ✓ → _Set value…_ Account Name `QA Acc <ts>` → Save ✓ → success toast asserted (toast control) ✓                                                                                                                                                                                                       | happy    | Studio |
| M12A7-J08 | F02  | On the new Account record: _Assert value…_ on the record header Name → offered as text / variable; Save & Run ✓; YAML `area: header`                                                                                                                                                                                                                                   | happy    | Studio |
| M12A7-J09 | F02  | Go to the _Saral M10 LWC_ tab → _Set value…_ on the Saral Tasks `Task note`, _Click_ Add task → both saved as `kind: smart` with Auto names, no page-object form; _Save to page object_ offered on demand                                                                                                                                                              | happy    | Studio |
| M12A7-J10 | F02  | _Finish_ in the Recorder → test saved, Recorder browser and window closed, back in Studio; explorer shows `Account smoke` (no `.test.yaml`) with a Git **N** badge if the project is a repo                                                                                                                                                                            | happy    | Studio |
| M12A7-J11 | F02  | Select the last step → _Continue recording_ → Recorder opens on the start page; go to the Saral M10 LWC tab, _Set value…_ Task note `QA again` → Finish → one new step after the last one, nothing duplicated                                                                                                                                                          | happy    | Studio |
| M12A7-J12 | F03  | Test settings → Evidence: Video **On failure**, Screenshots On failure; break one assert (Rating `Cold`) → _Run test_ → failed; Run view shows Failure summary + _Show step_, failure screenshot, inline video, trace with _Open trace folder_                                                                                                                         | negative | Studio |
| M12A7-J13 | F03  | Open the HTML report from Run history: failure screenshot at the top, embedded video plays, trace link + hint, Evidence line; HTML · JUnit · JSON · CSV chips open                                                                                                                                                                                                     | happy    | Studio |
| M12A7-J14 | F03  | Fix the assert back to `Hot` → _Run test_ passes; Evidence line "video on failure · from test", no video kept for a pass                                                                                                                                                                                                                                               | happy    | Studio |
| M12A7-J15 | F06  | New test plan `qa` with the data-driven Account test (J18) and the Opportunity test (J17), _Workers 2_ → Run plan → passed, every test passed, consolidated report                                                                                                                                                                                                     | happy    | Studio |
| M12A7-J16 | F06  | `saral run <plan> --workers 2 --browser chromium --headless` (CLI, same project) → exit 0, HTML + JUnit written; a forced failure → exit ≠ 0 with the step error; trace kept for the failure (new CLI default)                                                                                                                                                         | happy    | CLI    |
| M12A7-J17 | F02  | New Test on _New record · Opportunity_: Name `QA Opp <ts>`; Account Name lookup → type `QA Acc` → pick the J07 Account from the results; Stage picklist `Prospecting`; Close Date via the date picker = `{DateAdd(TODAY, 30)}`; Amount `12500` → Save → toast ✓ → _Assert value…_ on Stage in the header / highlights ✓; YAML holds the expression, not a literal date | happy    | Studio |
| M12A7-J18 | F05  | Make `Account smoke` data-driven: `data/accounts.xlsx` with 3 rows (Name `QA Acc Row1..3 <ts>`, Phone, Rating `Hot`/`Warm`/`Cold`), steps use `{Name}`, `{Phone}`, `{Rating}` → Run → 3 iterations passed; Run view and HTML report list 3 rows passed with record ids                                                                                                 | happy    | Studio |
| M12A7-J19 | F02  | New Lead `QA Lead <ts>`, Company `QA Lead Co <ts>` → Save ✓ → _Convert_ record action → Convert dialog → Convert → "Your lead has been converted" ✓ → SOQL step (Salesforce Query) on Account by Name and Contact by LastName → 1 row each ✓ → Register cleanup / delete steps remove Lead, Contact, Account, Opportunity                                              | happy    | Studio |
| M12A7-E1  | F02  | Double-click _Save & Run_ in a Quick add popover → one step, not two                                                                                                                                                                                                                                                                                                   | edge     | Studio |
| M12A7-E2  | F02  | Close the Recorder window by its title bar with unsaved changes → Save / Discard / Cancel; Cancel keeps it open                                                                                                                                                                                                                                                        | edge     | Studio |
| M12A7-E3  | F01  | Account Name with emoji and accents (`Café Ünïcode 🚀 <ts>`) → saved, header assert passes on re-run                                                                                                                                                                                                                                                                   | edge     | Studio |
| M12A7-E4  | F03  | Studio at 1280×800: Recorder header (Finish, Run test, More) and Run view evidence not clipped                                                                                                                                                                                                                                                                         | edge     | Studio |
| M12A7-R   | —    | Regression afterwards: `studio/flows`, `setup-guide`, `m12a5-auto-locators`, `m12a6-evidence`, `m13a-recorder` (run one at a time, nothing else on the machine)                                                                                                                                                                                                        | regress  | Studio |

**Result (2026-12-20)**: all M12A7 cases pass (`m12a7-journey` 15/15, 15.7 min) after the fixes in `bugs.md`
(B08, B09, B11–B15). M12A7-R regression: 45/45 across 8 specs, robustness 4/4.

Cleanup: records named `QA Acc %`, `QA Opp %`, `QA Lead %` / `Café Ünïcode %` (and their Contacts / Opportunities) are deleted by `scripts/e2e-cleanup.mjs` after the run.
Not covered: Browser login and own connected app (need a human at the Salesforce login page), video playback
quality (checked only that the `<video>` element loads and has a duration).
