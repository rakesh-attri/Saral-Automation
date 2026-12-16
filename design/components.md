# Studio components — Saffron ledger (M11.6)

Every value comes from `design/tokens.json` through `--saral-*` custom properties
(`apps/studio/renderer/src/theme/tokens.css`). No raw colours in Studio CSS (`scripts/no-raw-colors.mjs`).

```
Button
  variants  default (surface + border-input), primary (accent fill, on-accent text), link, pressed (aria-pressed: selection + ink)
  size      28px min height, space-2 side padding, radius md
  states    hover surface-sunken / accent-hover, focus-visible 2px focus ring, disabled text-muted + border
  icons     Lucide via <Icon>, 16px, aria-hidden; the label stays text
  a11y      real <button>; one primary (Run) per toolbar
  used on   header toolbar, dialogs, Run view, Saral Recorder

Input / select / textarea
  tokens    surface bg, border-input (3:1 on surface), radius sm, mono font for textarea
  states    focus-visible ring, aria-invalid → danger border + .field-error text

Header toolbar (.app-toolbar)
  layout    logo mark 22px, project name (ink, md/600), root path (mono xs, muted), actions, Theme switch
  tokens    surface bg, 2px ink rule below

Theme switch
  role      radiogroup of three icon buttons (Light / Dark / System), each with aria-label
  state     checked = ink fill, on-ink icon; stored in localStorage `saral.theme`

Explorer / step tree rows
  states    hover surface-sunken; selected = selection bg, ink text, 3px saffron inset rule
            focus = focus outline; drop-before/after/inside = link-coloured rule; drop-bad = danger
            disabled step = line-through + reduced opacity; paused = warning-soft + warning outline
  chips     info-soft bg, ink text, pill radius

Saral Recorder panel
  header    record icon, title in ink, 2px saffron rule
  sections  <details open> cards (radius lg, border); summary has a Lucide icon per section
            (Location, Element, Action, Timing, Behaviour; `data-testid="recorder-section-<id>"`) and a saffron inset rule when open
  a11y      native details/summary keyboard behaviour kept

Run view
  tabs      underline tab, saffron 2px when selected
  status    passed success, failed/stopped/error danger, running/paused warning, skipped/not run muted
  error     danger-soft block with danger left rule, mono 12px

Dialog / context menu
  tokens    surface, border, radius lg (dialog) / md (menu), shadow-3 / shadow-2
  a11y      unchanged roles (dialog, menu, menuitem)

HTML report
  tokens    the same generated CSS inlined; follows the OS theme; logo mark in the header
  cards     surface, radius lg, saffron inset rule
```
