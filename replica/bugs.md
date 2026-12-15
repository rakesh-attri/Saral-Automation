# Bugs: Studio, CLI and Docker flows, M0–M11

Found by `e2e/studio/flows.spec.ts` (real Studio window via Playwright `_electron`, Dev org `saral-dev`,
chromium) on 2026-12-11. Plan: `replica/test-plan.md`.

Severity: S1 data loss / security / core flow blocked · S2 feature broken, no workaround · S3 broken with a
workaround, or visibly wrong · S4 cosmetic.

## Open

| ID  | Sev | Title                                                             | Status              |
| --- | --- | ----------------------------------------------------------------- | ------------------- |
| K01 | —   | Edge: `m3-metadata` network connect timeout                       | known flaky — watch |
| K02 | —   | Edge: `m7.5-recorder` Setup-page frame never attached within 60 s | known flaky — watch |
| B05 | S3  | Studio selection jumped to another file during a debug run        | watch — 0/3 on M9.5 |
| K05 | —   | `m10-pages` Console Tab: browser login `ERR_NETWORK_CHANGED`      | known flaky — watch |

## Fixed

| ID  | Sev | Title                                                       | Fixed in                    |
| --- | --- | ----------------------------------------------------------- | --------------------------- |
| B01 | S4  | Saral Recorder panel says "Builder is running on…"          | this branch (see CHANGELOG) |
| B02 | S3  | Labels with `&` show HTML-escaped (`D&amp;B Company ID`)    | this branch (see CHANGELOG) |
| B03 | S3  | Field search finds nothing until the object was opened once | this branch (see CHANGELOG) |
| B04 | S3  | Clicking the only selected step deselects it                | this branch (see CHANGELOG) |
| K03 | S3  | Edge: Studio flow F02-H1 captures Last Name as Lead Source  | `fix-k03` (see CHANGELOG)   |
| B06 | S3  | Record ids missing in reports for ids like `00Qg…`          | `m9-runner`                 |
| K04 | —   | Studio flow M10-ROW: Lead row below the list view's fold    | `m11.5-test` (test only)    |

No S1 or S2 bugs were found.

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
