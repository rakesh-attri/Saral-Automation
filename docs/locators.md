# Locator strategies observed on the Dev org

`packages/locators` resolves a semantic target through an ordered chain (spec §5):
`selectionName` → `fieldName` → `layoutLabel` → `accessibleName` → `pageObject`. The winner is
recorded per field. The tables below are from e2e runs against `saral-dev`
(`e2e/m4-locators.spec.ts`; each run attaches its full table to the Playwright report).

## Winning strategy by page and field type

| Page | Field type (UI API) | Adapter | Fields | Winning strategy |
|---|---|---|---|---|
| Lead New (classic layout) | String, Phone, Email, Url, TextArea | text | Phone, MobilePhone, Fax, Company, Title, Email, Website, Description, SICCode\_\_c, CurrentGenerators\_\_c | selectionName |
| Lead New (classic layout) | String / TextArea / Picklist inside Name, Address | text, picklist | Salutation, FirstName, LastName, Street, City, PostalCode, CountryCode, StateCode | selectionName (parent marker `Lead.Name` / `Lead.Address`, then `data-field` sub-input) |
| Lead New (classic layout) | Picklist | picklist | LeadSource, Industry, Status, Rating, ProductInterest\_\_c, Primary\_\_c | selectionName |
| Lead New (classic layout) | Currency, Int, Double | number | AnnualRevenue, NumberOfEmployees, NumberofLocations\_\_c | selectionName |
| Project\_\_c New | String, Phone, Email, Url | text | Name, Project\_Description\_\_c, Contact\_Phone\_\_c, Contact\_Email\_\_c, Website\_\_c | selectionName |
| Project\_\_c New | Picklist | picklist | Project\_Status\_\_c | selectionName |
| Project\_\_c New | MultiPicklist | multipicklist | Regions\_\_c | selectionName |
| Project\_\_c New | Date / DateTime | date / datetime | Start\_Date\_\_c / Kickoff\_\_c | selectionName |
| Project\_\_c New | Boolean | checkbox | Completed\_\_c | selectionName |
| Project\_\_c New | Currency, Percent | number | Budget\_\_c, Progress\_\_c | selectionName |
| Project\_\_c New | TextArea (rich text) | richtext | Notes\_\_c | selectionName |
| Project\_\_c New | Reference (Account, User) | lookup | Account\_\_c, Manager\_\_c | selectionName |
| Lead record, Dynamic Forms (`Lead_Dynamic_Forms`, Sales app) inline edit | String, Phone, Email, Url, TextArea, Picklist, Currency | text, picklist, number | Title, Status, Phone, Email, Website, Rating, Industry, AnnualRevenue, LeadSource, Description | selectionName |
| Lead record, Change Owner dialog | Reference (User) | lookup | OwnerId ("Select New Owner") | pageObject |
| Lead record actions | button | — | Change Owner (overflow menu) | accessibleName |
| New / inline edit forms | button | — | Save (`SaveEdit`) | buttonName |
| Change Owner dialog | button | — | Submit | accessibleName |

## Notes

- `fieldName` and `layoutLabel` won on the classic New form during the first M4 run, before the
  compound-field parent marker was added; Salesforce now exposes `sfdc:RecordField.*` markers on
  New/Edit modals and Dynamic Forms alike, so `selectionName` wins almost everywhere. The later
  strategies stay as fallbacks (unit-tested against fixtures) for pages without markers.
- The marker sits inside the layout item's shadow root while the inputs are slotted, so the host
  returned is the layout item (`records-record-layout-item` or `record_flexipage-record-field`).
- Lead Owner is read-only on New and Edit; ownership changes go through the Change Owner action,
  whose picker is not a record field and needs a page-object fallback.
- The owner e2e picks the newest active System Administrator other than the logged-in user. That
  user is set up by hand in the org; tests never create or modify users.
