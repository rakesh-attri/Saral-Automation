# SaralAutomation glossary

The single source of truth for product and feature names. New UI labels, step type ids, YAML keys,
code identifiers and docs take their names from this page. If a concept has no entry yet, add one
here in the same change.

Names we must not use are listed in `scripts/denylist.txt`; `pnpm brand:check` (part of
`pnpm lint` and CI) fails when one appears. Background: [legal/CLEAN-ROOM.md](legal/CLEAN-ROOM.md).

## Product

| Term | Meaning |
|---|---|
| **SaralAutomation** | The product. |
| **Studio** | The desktop IDE: project explorer, test editor, Metadata Explorer, runner, reports. |
| **Builder** | Live browser session plus side panel that turns right-clicks on Salesforce into steps. |
| **Engine** | Headless runtime shared by Studio, the Builder and the CLI (`saral run`). |
| **Step Library** | The searchable list of step types to insert into a test. |

## Studio panels

| Term | Code / ids | Meaning |
|---|---|---|
| **Metadata Explorer** | `MetadataExplorer`, `openMetadataExplorer`, `.metadata-explorer` | Browse a connection's objects, fields, record types, layouts, apps and components. |
| **Metadata Cache** | `packages/metadata` SQLite store | Local copy of org metadata that the Metadata Explorer and the locators read. |

## Builder side panel

| Term | Code / ids | Meaning |
|---|---|---|
| **Element Tree** | `ElementTreeSection` | Where the step happens: page kind, object, mode, record type, breadcrumbs (modal, related list, frame). |
| **Element Info** | `ElementInfoSection`, `ElementInfo` | What element: field picker, value type, metadata chips, locator candidates. |
| **Action** | `InteractionSchema` values | What to do with the element; the list is filtered by target type. |
| **Add** | | Save the drafted step without running it. |
| **Add & Run** | `run: true` on `builder:add` | Save the drafted step, then execute it through the Engine in the same browser. Enter key. |

## Steps and YAML

| Term | Id / key | Meaning |
|---|---|---|
| **UI Page Context** | `type: ui.pageContext` (`UiPageContextStep`) | Container step that declares the page its child UI steps act on, and checks that page is showing. |
| **Select by position** | `interaction: selectByPosition` | Pick the option at a 0-based position (picklist, combobox, radio), skipping `--None--`. |
| **Leave field** | `flags.leaveField` | Press Tab after setting a value, so the field loses focus and dependent logic runs. |
| **Reusable test** | variable scope `reusable` | A test called from another test with input and output parameters (M8). |
| **Row Scope** | table row target (M10) | Steps that act on one row of a list view or related list table. |

## Legacy ids

Test files written before 2026-12-10 used older ids. `packages/model/src/legacy.ts` maps them when
a test or draft is loaded, so the next save writes only the ids above. Do not add new uses of the
old ids anywhere else.
