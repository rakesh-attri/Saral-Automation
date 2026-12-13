# Bugs: Studio flows, M0–M9

Found by `e2e/studio/flows.spec.ts` (real Studio window via Playwright `_electron`, Dev org `saral-dev`,
chromium) on 2026-12-11. Plan: `replica/test-plan.md`.

Severity: S1 data loss / security / core flow blocked · S2 feature broken, no workaround · S3 broken with a
workaround, or visibly wrong · S4 cosmetic.

## Open

| ID  | Sev | Title                                                             | Status               |
| --- | --- | ----------------------------------------------------------------- | -------------------- |
| K01 | —   | Edge: `m3-metadata` network connect timeout                       | known flaky — watch  |
| K02 | —   | Edge: `m7.5-recorder` Setup-page frame never attached within 60 s | known flaky — watch  |
| B05 | S3  | Studio selection jumped to another file during a debug run        | watch — 0/3 on M9.5  |

## Fixed

| ID  | Sev | Title                                                       | Fixed in                    |
| --- | --- | ----------------------------------------------------------- | --------------------------- |
| B01 | S4  | Saral Recorder panel says "Builder is running on…"          | this branch (see CHANGELOG) |
| B02 | S3  | Labels with `&` show HTML-escaped (`D&amp;B Company ID`)    | this branch (see CHANGELOG) |
| B03 | S3  | Field search finds nothing until the object was opened once | this branch (see CHANGELOG) |
| B04 | S3  | Clicking the only selected step deselects it                | this branch (see CHANGELOG) |
| K03 | S3  | Edge: Studio flow F02-H1 captures Last Name as Lead Source  | `fix-k03` (see CHANGELOG)   |
| B06 | S3  | Record ids missing in reports for ids like `00Qg…`          | `m9-runner`                 |

No S1 or S2 bugs were found.

**M9.5 pass (2026-12-13, master @ 17ded21, chromium, `saral-dev`):** the full chain — create project →
connect → Sync Metadata → record with the Saral Recorder → data-driven → run → debug → report — ran 3
times, 15/15 cases each (45/45). No new bugs. B05 did not recur (0/3 runs logged `[B05]`); keep watching.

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

## To check (not reproduced as a product bug)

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
