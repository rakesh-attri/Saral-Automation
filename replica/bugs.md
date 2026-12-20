# Bugs: Studio, CLI and Docker flows, M0–M12a-6

Found by `e2e/studio/flows.spec.ts` (real Studio window via Playwright `_electron`, Dev org `saral-dev`,
chromium) on 2026-12-11. Plan: `replica/test-plan.md`.

Severity: S1 data loss / security / core flow blocked · S2 feature broken, no workaround · S3 broken with a
workaround, or visibly wrong · S4 cosmetic.

## Open

| ID  | Sev | Title                                                             | Status                  |
| --- | --- | ----------------------------------------------------------------- | ----------------------- |
| K01 | —   | Edge: `m3-metadata` network connect timeout                       | known flaky — watch     |
| K02 | —   | Edge: `m7.5-recorder` Setup-page frame never attached within 60 s | known flaky — watch     |
| B05 | S3  | Studio selection jumped to another file during a debug run        | watch — 0/3 on M9.5     |
| K05 | —   | `m10-pages` Console Tab: browser login `ERR_NETWORK_CHANGED`      | known flaky — watch     |
| K08 | —   | saral-dev: "Navigate to app" over 30 s with 2 plan workers        | known org limit — watch |
| B07 | S4  | Recorded Save step reads "Click SaveEdit" (API name)              | open                    |
| B10 | S4  | A custom tab's Page Context reads "Page context: sfApp"           | open                    |
| B16 | S4  | `saral run plans/qa.plan.yaml` says only "No tests match"         | open                    |

## Fixed

| ID  | Sev | Title                                                        | Fixed in                    |
| --- | --- | ------------------------------------------------------------ | --------------------------- |
| B01 | S4  | Saral Recorder panel says "Builder is running on…"           | this branch (see CHANGELOG) |
| B02 | S3  | Labels with `&` show HTML-escaped (`D&amp;B Company ID`)     | this branch (see CHANGELOG) |
| B03 | S3  | Field search finds nothing until the object was opened once  | this branch (see CHANGELOG) |
| B04 | S3  | Clicking the only selected step deselects it                 | this branch (see CHANGELOG) |
| K03 | S3  | Edge: Studio flow F02-H1 captures Last Name as Lead Source   | `fix-k03` (see CHANGELOG)   |
| B06 | S3  | Record ids missing in reports for ids like `00Qg…`           | `m9-runner`                 |
| K04 | —   | Studio flow M10-ROW: Lead row below the list view's fold     | `m11.5-test` (test only)    |
| B08 | S3  | Assert value… on a text-field record header shows it empty   | `m12a-7-test`               |
| B09 | S3  | Going to a custom Lightning tab records no step to get there | `m12a-7-test`               |
| B11 | S3  | Run view failure summary has no _Show step_                  | `m12a-7-test`               |
| B12 | S3  | First click on another step after a Properties edit ignored  | `m12a-7-test`               |
| B13 | S3  | Assert value… on text (heading, component text) prefills ""  | `m12a-7-test`               |
| K06 | —   | Journey: success toast closed before the right-click         | `m12a-7-test` (test only)   |
| B14 | S3  | A plan runs a test twice when a pattern and its path match   | `m12a-7-test`               |
| K07 | —   | Test hook: two plan workers took the same debug port         | `m12a-7-test` (test hook)   |
| B15 | S3  | First API step times out after a reused browser session      | `m12a-7-test`               |

No S1 or S2 bugs were found.

**M12a-7 pass (2026-12-19/20, branch `m12a-7-test` off master @ 1528062, chromium, `saral-dev`):** a new
QA user's journey through everything up to M12a-6 in the real Studio window, `e2e/studio/m12a7-journey.spec.ts`
(cases M12A7-J01…J19, E1…E4 in `replica/test-plan.md`). Found 10 product bugs (B07–B16), **none S1 or S2**;
the seven S3s were fixed anyway (each with a test that failed first) because they broke or misled the
journey; the three S4s stay open. Two harness issues (K06, K07).

**M9.5 pass (2026-12-13, master @ 17ded21, chromium, `saral-dev`):** the full chain — create project →
connect → Sync Metadata → record with the Saral Recorder → data-driven → run → debug → report — ran 3
times, 15/15 cases each (45/45). No new bugs. B05 did not recur (0/3 runs logged `[B05]`); keep watching.

**M11.5 pass (2026-12-14, master @ fdaa056, chromium unless noted, `saral-dev`):** 45 cases in
`replica/test-plan.md`. Studio flows 19/19, `m10-pages` 3/3, `m9-runner` 1/1, `m11.5-studio` 4/4,
`m11.5-cli-docker` 8/8 (incl. Docker DK-H1 / DK-N1), `m11-ci` on firefox and edge 1/1 each, robustness
suite (see CHANGELOG). Covered by existing specs: F02-H3/H4, PO-H1/H2 (M10-PO1/PO2, `m11-studio`),
F06-H1 (`m11-studio`), CLI-H1 (`m11-ci`), F07-H3 (F07-H1 + M9 Debug), F03-H4 (M9 Reports + Consolidated
report), F04-H1 (`call-test.test.ts`), CLI-E1 precedence (`cli/index.test.ts`); PO-E1 added to
`web.int.test.ts` (first ranked locator misses, the next is used). **No S1 or S2 bugs found**, so
nothing product-side to fix. Two harness issues (K04 fixed, K05 watch), one "to check" item.

---

### B01 · S4 · Saral Recorder panel uses the internal name "Builder"

- **Steps**: New Test with Launch Saral Recorder → look at the help text under the panel.
- **Expected**: "Saral Recorder is running on AdminDev…" (`docs/GLOSSARY.md`: "Builder" is a code name,
  never UI text).
- **Actual**: "Builder is running on AdminDev, recording into …".
- **Evidence**: F01-H3 aria snapshot. **Fix**: `BuilderPanel.tsx` text; F01-H3 now asserts the panel never
  contains "Builder".

### B02 · S3 · Metadata labels with `&` are HTML-escaped

- **Steps**: Metadata Explorer → open Lead → fields; or right-click any Lead field in the Saral Recorder and
  open the Field name list.
- **Expected**: `D&B Company ID` (what the page and REST describe show).
- **Actual**: `D&amp;B Company ID`. The UI API escapes labels; the Metadata Cache stored them as sent, so
  label-based locator matching would also miss such fields.
- **Evidence**: Field name list in the side panel; `sf sobject describe -s Lead` shows `D&B Company ID`.
- **Fix**: `decodeEntities` in `packages/metadata/src/fetchers.ts` for object, field, help-text, picklist
  and layout labels; cache schema version 2 so old caches refetch. Test first:
  `packages/metadata/src/fetchers.test.ts`; M3-E1 checks it in Studio.

### B03 · S3 · Field search finds nothing until the object was opened once

- **Steps**: new project → Metadata Explorer → Sync Metadata → search "Status".
- **Expected**: Lead Status (and other objects' Status fields) listed, or a hint to open an object.
- **Actual**: "Objects (0)", no field matches, no hint. Field search only covers objects whose describe is
  already in the Metadata Cache.
- **Workaround** (before the fix): search the object ("Lead"), expand it, then its fields are searchable.
- **Fix**: `MetadataService.searchFields`: a query starting with an object's label or API name ("Lead Status", "Lead.Status") loads that object and searches its fields. Otherwise, when no field matches, a hint explains how to search another object. Tests first: `service.test.ts`, `MetadataExplorer.test.tsx`; M3-H1 now searches "Lead Status" directly.
- **Evidence**: M3-H1 snapshot before the test was moved onto the workaround.

### B04 · S3 · Clicking the only selected step deselects it

- **Steps**: record a step (it becomes selected) → click that step in the tree to edit it.
- **Expected**: it stays selected (Escape or a click on empty tree space clears the selection).
- **Actual**: the selection clears; the Properties panel and Re-run Step lose the step. Deliberate in
  `clickSelection` ("Builder: insert at the end"), but users click a step to work on it.
- **Fix**: a plain click always selects. Ctrl+click, Escape or a click on empty tree space still clears the selection (Saral Recorder: insert at the end). Test first: `StepTree.test.tsx`; the Studio flow clicks a selected step twice and checks it stays selected.
- **Evidence**: event trace in F07-H1: the row already selected → click → selection empty after 55 ms.

### K01 · known flaky — watch · Edge `m3-metadata` network timeout

`TypeError: fetch failed` / `ConnectTimeoutError` to the org during the Edge pass of the 2026-12-10
cross-browser run. A network failure, not a browser difference; passed on the rerun.

### K02 · known flaky — watch · Edge Setup-page frame timeout

`m7.5-recorder` on Edge: `FrameNotFoundError: Frame /setup/ui/listCustomSettings.apexp is not on the page
(frames: /)` after 60 s in the 2026-12-10 run; passed on the rerun. No cause found yet.

### K03 · S3 · fixed · Edge: right-click on Last Name captured as Lead Source

Studio flow F02-H1 on Edge, twice in a row on 2026-12-12: the right-click on Last Name in the New Lead
modal drafts a step for `LeadSource`. Chromium passes, and Chrome passed on its rerun. Likely the same
modal scroll between aiming and clicking as the Company/Industry case below, but slower to settle on Edge.
The recorder is unchanged in M8; Studio flows ran on Edge for the first time in M8.

- **Cause**: not a stale capture. The recorder already took the element from the `contextmenu` event's own
  composed path, never from the last hover. The hover only drew the highlight. The form moved between
  aiming (Last Name highlighted) and the right-click, so the click itself landed on Lead Source, and the
  recorder recorded what was clicked instead of what was aimed at.
- **Fix**: an aim guard (`packages/recorder/src/aim.ts`, `aimMismatch`). On a pointer right-click the
  recorder compares three field labels: the highlighted field, the event target's field, and the field
  under the pointer (`elementFromPoint`, re-read through shadow roots). If any of them differ it opens no
  menu, records nothing and shows a warning, both in the page and in the Saral Recorder status line. When a
  menu item is picked, a right-clicked element that was redrawn or now belongs to another field is refused
  the same way. `recordViaMenu` re-aims after a refusal, as a user would (up to 3 times).
- **Tests**: `aim.test.ts` (guard unit tests); `recorder.int.test.ts` adds 4 in-browser cases (stale
  highlight, moved pointer, redrawn field, normal capture with no warning).
- **Verified**: Studio flows 3 times on Edge and 3 times on Chrome, 12/12 each time, on 2026-12-12.

### K04 · test only · fixed · Studio flow M10-ROW: Lead row below the list view's fold

M10-ROW failed 4 runs in a row on 2026-12-14: the Lead recorded in F02 exists (checked through the API)
but "All Open Leads" is sorted by Name and Lightning only renders the rows in view; 12 `Rowtest …` Leads
(see "To check") sort before `Studio …` and pushed it off screen. The spec now types the name into the
list's search box (placeholder ends in `…`, not `...`) and reloads if the list was cached. 19/19 after.

### K05 · known flaky — watch · `m10-pages` Console Tab: `ERR_NETWORK_CHANGED`

Browser login in `s_t01 Connect` failed with `net::ERR_NETWORK_CHANGED` once (2026-12-14); a local network
change, passed on the rerun.

## To check (not reproduced as a product bug)

- **Typed URL right after a step** (M12a-7): a page change within 8 s of a Save & Run is taken as that
  step's result (`ACTION_WINDOW_MS` in `packages/engine/src/builder.ts`), so a URL typed or pasted that
  quickly is recorded as a Page Context, not a Navigate, and the test does not replay. Seen only when the
  journey spec navigated at machine speed; a user rarely types a URL that fast. The spec now pauses 9 s.
- **Record id prompt left pending** (M12a-7): after the Account Save the Docked Recorder shows _Store record
  id in variable_ (Store / Skip); recording carries on fine if it is ignored. Not a bug as such; worth
  checking that it does not pile up over a long recording.

- 12 `Rowtest …` Leads (from `fixtures/sample-project/data/leads.csv`) were left in `saral-dev`, created
  2026-12-14 04:21. Auto cleanup ran correctly in every run tried (CLI single worker, plan with 2 workers,
  a failing plan): the count stayed 12. Most likely runs that were killed mid-row (a test timeout closing
  Studio). `scripts/e2e-cleanup.mjs` now also deletes `Rowtest %` Leads.

- The first right-click on Company in a fresh New Lead modal was captured as Industry: the modal scrolled
  between Playwright aiming and clicking. The recorder takes the element actually right-clicked; a user
  aims at what they see. The spec now waits for the modal to settle before aiming.
- Over CDP the Saral Recorder page's cached URL missed Lightning's history update after Save; the page's
  own `location.href` was right. A test-harness detail only.

### B05 · S3 · watch · Selection jumped to another file during a debug run

Seen once in `M9 Debug` (Studio flows, chromium, 2026-12-12): after Debug started on
`tests/m9/RunLeads.test.yaml`, the editor showed `connections/AdminDev.yaml` (opened as a new tab)
while the run was paused, so the paused-step highlight was not visible. No code path that selects a
file was found to run then; 2 later runs did not repeat it; on 2026-12-13 3 more full runs (M9.5) did not either. The flow test logs `[B05]` and reselects
the test if it happens again.

### B06 · S3 · fixed · Record ids missing for ids whose 4th character is a letter

The record-id check required a digit at position 4; this org's Lead ids start `00Qg…`, so reports
listed no record ids. Found by the M9 Debug flow (per-row HTML report); fixed in `m9-runner`.

### B07 · S4 · open · Recorded Save step reads "Click SaveEdit"

- **Steps**: record on New Account (or New Lead): click Save (Quick add _Click_, or Record clicks on).
- **Expected**: "Click Save" in the step tree, the Run view and the report.
- **Actual**: "Click SaveEdit s_…": the step label uses the button's API name (`sfButton name: SaveEdit`).
  Also in Properties → Element → Button name. The step runs correctly.
- **Evidence**: M12A7-J06 tree dump and `studio.png` in the J12 run.

### B08 · S3 · fixed · Assert value… on a text-field record header shows it empty

- **Steps**: record a new Account and save it → right-click the record header title → _Assert value…_.
- **Expected**: Expected value prefilled with the name shown; hint "On page now: QA Acc …".
- **Actual**: empty Expected value and "The field is empty now." (Lead headers worked: their Name is a
  compound name field.) Workaround: type the name. Saving it empty made the assert fail.
- **Cause**: the capture read the title right (checked live), but Studio replaces the popover's current
  value with `readValue`, which read the header through the field's type adapter. The text adapter looks
  for a formatted output _inside_ the element, and an Account title is that `lightning-formatted-text`.
- **Fix**: `fieldHandle().read()` reads record header and Highlights regions with `readRegionValue`, as steps
  already do at run time (`packages/locators/src/index.ts`). Test first: `regions.int.test.ts` "B08".
- **Evidence**: M12A7-J08 diagnostics: page `innerText` "QA Acc Café Ünïcode 🚀 …", popover "".

### B09 · S3 · fixed · Going to a custom Lightning tab records no step to get there

- **Steps**: while recording, open a custom tab (`/lightning/n/Saral_M10_LWC`) → record steps on its LWC →
  Finish → Run test.
- **Expected**: a Navigate step to the tab, then the tab's steps; the run passes.
- **Actual**: only a "Page context: sfApp" with the LWC steps; the run stays on the previous page and fails.
  Workaround: add a UI Navigate step with the tab URL from the Step Library.
- **Fix**: `proposeNavigation` proposes Navigate to `/lightning/n/<Tab>` (the one URL a proposal may carry:
  a tab API name, no org or record id; `isTabUrl`), also tab to tab. The Studio builder records it with
  Auto page steps and still refuses any other URL. Tests first: `navigation.test.ts` "B09",
  `recorder-m13a.test.ts`.
- **Evidence**: J10 YAML before the fix (no `ui.navigate` to the tab).

### B10 · S4 · open · A custom tab's Page Context reads "Page context: sfApp"

- **Steps**: as B09; look at the step tree.
- **Expected**: a plain name, e.g. "Page context: Saral M10 LWC tab".
- **Actual**: "Page context: sfApp (QADev)": the internal page kind is shown.
- **Evidence**: `studio.png` of the J12 run.

### B11 · S3 · fixed · Run view failure summary has no _Show step_

- **Steps**: run a test that fails on a step → Run view.
- **Expected**: the failure summary offers _Show step_ (M12a-5 CHANGELOG: "The Docked Recorder and the Run
  view show it with _Show step_").
- **Actual**: no button in the Run view; `RunView` never passed `onShowStep`. Workaround: find the step by
  its name.
- **Fix**: `onOpenStep` from the Workspace through `RunPanel` → `RunTab` → `TestBlock`; it opens the test
  and selects the step. Test first: `RunView.test.tsx` "B11".

### B12 · S3 · fixed · First click on another step after a Properties edit is ignored

- **Steps**: select a step → change its Value in Properties → at once click another step.
- **Expected**: the clicked step is selected.
- **Actual**: the selection jumps back to the edited step; a second click works. The click flushes the
  pending edit, and the `replace` it applies returns the edited step as the selection.
- **Fix**: Properties edits are applied without moving the selection (`sendEdit` in `TestViewer.tsx`).
  Test first: `StepTree.test.tsx` "B12". Seen 5 of 5 times in M12A7-J18 before, 0 after.

### B13 · S3 · fixed · Assert value… on text prefills an empty expected value

- **Steps**: Lead → Convert → right-click "Your lead has been converted" → _Assert value…_ → Save & Run.
- **Expected**: Expected value = the heading's text.
- **Actual**: empty, and Save & Run fails ("expected … to equal \"\""). Any element outside a field that
  only shows text (headings, a component's text) was captured with no value. Workaround: type the text.
- **Fix**: an _Assert value…_ capture outside a field takes the element's text (through shadow roots) as its
  value (`inject.ts`). Test first: `controls.int.test.ts` "B13".

### K06 · test only · fixed · Journey: success toast closed before the right-click

M12A7-J07 once: the "Account … was created" toast closed by itself before the spec's right-click reached
it. Salesforce keeps a toast while it is hovered; the spec now hovers it first, as a user would.

### B14 · S3 · fixed · A plan runs a test twice when a pattern and its path both match it

- **Steps**: New test plan (it starts with `include: tests/**/*.test.yaml`) → Include: add
  `tests/account/AccountSmoke.test.yaml` and `tests/opportunity/OppSmoke.test.yaml` → Workers 2 → Run plan.
- **Expected**: 3 tests (Account, Opportunity, Lead Convert), each once.
- **Actual**: "4 of 5 passed": the Account and Opportunity tests ran twice; the data-driven Account test
  created its 3 rows twice. Workaround: remove the pattern or the explicit paths.
- **Fix**: `resolvePlan` keeps each test of the plan's own include once (`packages/engine/src/plan.ts`;
  Plan Folder instances stay as written, as they can repeat a test on purpose). Test first:
  `plan.test.ts` "B14".

### K07 · test hook · fixed · Two plan workers took the same debug port

M12A7-J15: row 1 failed at _Connect_ after 180 s, Chromium logging `bind() … Only one usage of each socket
address` for `--remote-debugging-port=9361`. `SARAL_DEBUG_PORT` (e2e only) marked a port in use after the
launch finished, so two browsers launched together both took it. Now reserved when chosen and released
if the launch fails (`packages/engine/src/browser.ts`); test first: `browser.int.test.ts` "K07". Users
without `SARAL_DEBUG_PORT` were never affected. The same run's row 3 timed out on _Navigate to app_ at
30 s with two sessions on the org at once, the known slow-org case in `playwright.config.ts`.

### B15 · S3 · fixed · First API step of a test times out after a reused browser session

- **Steps**: a test with UI Connect then a Salesforce Query (Lead Convert, J19) in a plan with 2 workers,
  sfCli connection, session reuse on (default).
- **Expected**: the query takes about a second, as when the test runs on its own.
- **Actual**: "Query SELECT Id FROM Account … failed: Step timed out after 30000 ms". Connect reused the
  saved browser session, so no API session was opened at login; the first API step opened one itself
  (`sf org display`, slow with two workers calling the CLI) inside its own 30 s. Workaround: a longer
  step time-out.
- **Fix**: when Connect reuses a saved session, the API session is the browser's own session cookie, as
  Run as already does (`sessionFromBrowser`; `RunContext.browser` in `packages/engine/src/context.ts`), so
  no second login runs. A first fix opened the API session in the background with `sf org display`; with
  two workers those CLI processes slowed _Navigate to app_ past 30 s, so it was replaced. Test first:
  `sessionReuse.int.test.ts`.

### K08 · org limit — watch · "Navigate to app" over 30 s with two plan workers

M12A7-J15 on 2026-12-20: all three tests of the 2-worker plan failed at _Navigate to app LightningSales_
("Step timed out after 30000 ms"). On its own that step takes 13–18 s on saral-dev (Developer Edition:
`goto /lightning/app/06m…` until the app shell is idle); two sessions at once push it past 30 s. The run
before passed with the same plan. Same cause as the `workers: 1` note in `playwright.config.ts`. The
journey's plan now sets _Retries 1_, which a QA user on a slow org would do. Worth a look later: why the
app shell takes 13 s to settle on this org.

### B16 · S4 · open · `saral run plans/qa.plan.yaml` says only "No tests match"

- **Steps**: `saral run plans/qa.plan.yaml --workers 2` (a plan passed by its file path).
- **Expected**: the plan runs, or the message says to use `--plan qa`.
- **Actual**: `error: No tests match plans/qa.plan.yaml`, exit 2. `saral run --plan qa` works.
- **Evidence**: M12A7-J16 attachment `cli-plan.txt` (first try).
