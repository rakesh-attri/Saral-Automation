# SaralAutomation brand kit

The name, words, colours and marks that make SaralAutomation recognisably ours. Vocabulary for
features lives in [GLOSSARY.md](../GLOSSARY.md); this file covers the brand itself.

## Name usage

| Do | Don't |
| --- | --- |
| **SaralAutomation**: one word, capital S and A | Saral Automation, Saral-Automation, SARALAUTOMATION, SA |
| **Saral** + part name for product parts: Saral Recorder, Saral Studio | "Saral" alone as the product name in running text |
| `saral` in lower case for code: the CLI command, `@saral/*` packages, `SARAL_*` env vars | Mixed-case package or command names |
| The name on its own | The name next to, or compared with, another vendor's product name |

"Saral" is Hindi for *simple, straightforward*, and that is the promise: simple tests that don't break.

## Tagline

> **Salesforce tests that survive the next layout change.**

Short form, for the app icon tooltip, social bios and the CLI banner: **Record once. Run on every org.**

## Logo

| File | Use |
| --- | --- |
| [design/brand/logo.svg](../../design/brand/logo.svg) | Primary mark: saffron ledger line ending in a play chevron, on an indigo tile |
| [design/brand/logo-mono.svg](../../design/brand/logo-mono.svg) | One colour (`currentColor`), for dark or printed backgrounds |
| [design/brand/wordmark.svg](../../design/brand/wordmark.svg) | Mark + "Saral**Automation**" in IBM Plex Sans SemiBold |
| [design/brand/icon.png](../../design/brand/icon.png) | App icon (same as `apps/studio/resources/icon.png`) |

In code the mark is `LogoMark` (`apps/studio/renderer/src/components/ui/LogoMark.tsx`). It and
`apps/studio/resources/logo.svg` are the source of truth; the `design/brand/` copies must match.

- Clear space: at least a quarter of the tile width on every side.
- Minimum size: 16 px (favicon). Below 24 px use the tile version, never the wordmark.
- Don't recolour the tile and line to another pair, rotate, outline, add shadows or set the mark on saffron.

## Colour

The **Saffron ledger** palette in [design/tokens.json](../../design/tokens.json) is the only
source of colour; `pnpm lint` (gen-tokens, no-raw-colors) keeps code on it. Brand pair:
indigo ink `#2e3470` and saffron `#e08a1e`, on warm paper neutrals.

## Type

IBM Plex Sans for UI and documents, IBM Plex Mono for YAML, ids and logs.

## Voice: plain, exact, calm

- **Plain**, not casual: everyday words, no slang.
- **Exact**, not technical for show: name the field, the step, the org.
- **Calm**, not cold: errors say what happened and what to do next.

| Do | Don't |
| --- | --- |
| "Couldn't find *Account Name* on this layout. Pick another locator or sync metadata." | "Element not found!" |
| "3 of 40 tests failed. Rerun failed" | "Oops, something went wrong" |
| "Saved" | "Your changes have been successfully saved!" |
| Use the GLOSSARY term every time | Invent a synonym or borrow another tool's term |
| Sentence case in titles: "Run history" | Title Case Everywhere |

## Leftover check

`pnpm brand:check` fails on any term in `scripts/denylist.txt` anywhere in the repo, and on the
words in `scripts/denylist-ui.txt` used as UI titles in the renderer, report or CLI sources.
