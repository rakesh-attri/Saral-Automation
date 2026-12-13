# Dev org fixtures (`saral-dev`)

SFDX source for the metadata the e2e suites need. Deploy before running `pnpm e2e`:

```powershell
cd fixtures/sf-dev-org; sf project deploy start -o saral-dev -d force-app; sf org assign permset -o saral-dev -n Saral_E2E
```

| Component                             | Why                                                                                                                                                                        |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Project__c` + fields                 | One field per adapter type: text, phone, email, url, picklist, multi-select picklist, date, datetime, checkbox, currency, percent, rich text, lookups to Account and User. |
| `Project__c-Project Layout`           | Puts every field on the New form.                                                                                                                                          |
| `Saral_E2E` permission set            | Field access for the new fields; M10 page and tab access.                                                                                                                  |
| `Lead_Dynamic_Forms` FlexiPage        | Lead record page built from Field Section components (Dynamic Forms).                                                                                                      |
| `standard__LightningSales` app        | Makes `Lead_Dynamic_Forms` the Lead page **for the Sales app only**; the org default Lead page stays the classic layout.                                                   |
| `Lead-Lead Layout`                    | Classic Lead layout; adds the Change Owner action used by the Owner e2e.                                                                                                   |
| `Lead.SICCode__c`                     | Baseline for the robustness "relabel field" variant.                                                                                                                       |
| `SaralM10Page` + `Saral_M10` tab      | M10: Visualforce page (form, tooltip, paged table) shown in Lightning in its frame; page-object e2e.                                                                       |
| `saralRowTable` + `Saral_M10_LWC` tab | M10: custom LWC with an input and a table in its shadow tree; component mapping e2e.                                                                                       |
| `Lead.Saral_Lead_Approval`            | M10: Lead approval process (company starts with "Saral Approval", owner approves) for the Salesforce Approval step.                                                        |

Not in source (set up by hand): a second active System Administrator user for the Owner test.
Left in the org by the robustness "record type" variant (cannot be deleted through the Metadata
API): record type `Lead.Saral_Partner` and Lead Process `Saral_Lead_Process`, hidden from the test
user after each run.
