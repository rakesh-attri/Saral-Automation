# Layout-robustness suite

Tests here drive Salesforce pages only through semantic references (object + field API name +
page context). They must keep passing — **without edits** — after any of the layout changes below.
Run from M4 onward, at every milestone (CLAUDE.md "Definition of done", item 3).

## Run

```powershell
$env:SARAL_SF_CLI_ALIAS = "saral-dev"; pnpm e2e fixtures/robustness
```

Each run logs the winning locator strategy per field (`selectionName`, `fieldName`, `layoutLabel`,
`accessibleName`, `pageObject`). A change of strategy after a layout change is fine; a failure is not.

## Tests

| Test                  | What it does                                                                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lead-fields.spec.ts` | New Lead: sets LastName, Company, Status, Email, Phone, Rating, Industry, AnnualRevenue, Description; reads each back; saves; checks the record through the API; deletes it. |

## Automated variants

`pnpm e2e:robustness` deploys each variant from `fixtures/sf-dev-org`, runs this suite, restores the
original metadata, and writes `test-results/robustness-report.md`:

```powershell
$env:SARAL_SF_CLI_ALIAS = "saral-dev"; pnpm e2e:robustness
```

| Variant          | Change                                                                                                                      | Restore                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `move-field`     | Phone moved from _Lead Information_ to _Additional Information_                                                             | original layout                                                                                 |
| `rename-section` | _Lead Information_ renamed to _Lead Details Renamed_                                                                        | original layout                                                                                 |
| `relabel-field`  | `SICCode__c` label _SIC Code_ → _SIC Code Renamed_                                                                          | original field                                                                                  |
| `record-type`    | New active record type _Saral Partner_ (with Lead Process) made visible to the user; New Lead shows the record-type chooser | visibility removed (Salesforce cannot delete it or deactivate the only active Lead record type) |

Run one variant with `pnpm e2e:robustness move-field`.

## Manual layout changes to verify

Make one change at a time in Setup on the Dev org, run the suite, then revert (or keep, and move on).
After each change, use **Reload Cache → Refresh changed** (or delete `.saral/cache/`) so the layout
metadata is current.

1. **Move a field to another section** — Setup › Object Manager › Lead › Page Layouts › _Lead Layout_:
   drag _Phone_ from _Lead Information_ into _Additional Information_; drag _Rating_ to the other
   column. Save. Expect: pass.
2. **Rename a section** — same layout: edit _Lead Information_ → rename to _Lead Details_. Save.
   Expect: pass (targets carry no section).
3. **Toggle Dynamic Forms** — Object Manager › Lead › Lightning Record Pages › New (Record Page), or
   edit the active one in Lightning App Builder: select the _Record Detail_ component → _Upgrade Now_
   (migrates to Dynamic Forms field sections). Save and **Activate** as org default. Run; then
   deactivate (or reassign the original page) and run again. Expect: pass both ways.
   Note: the New Lead modal still renders the page layout; the M4 e2e test
   `e2e/m4-locators.spec.ts › Dynamic Forms Lead page` covers record-page inline edit once a
   Dynamic Forms Lead page is active.
4. **Add a record type** — Object Manager › Lead › Record Types › New (e.g. _Partner Lead_), assign to
   your profile, keep _Master_ as default. Expect: pass (default record type used when the page
   context has `recordType: null`).
5. **Relabel a field** — Object Manager › Lead › Fields › _Lead Source_ → change label to _Source_.
   Expect: pass (API names do not change; labels come from refreshed metadata).

Record the date, change and result in `docs/CHANGELOG.md` under the milestone when a change is
verified.
