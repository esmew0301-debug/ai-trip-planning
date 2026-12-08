# HMI design tokens

Single source of truth: [`src/styles/automotive-tokens.css`](../src/styles/automotive-tokens.css), imported first in `src/app/layout.tsx`.
Older variable names (`--text-primary`, `--accent-route`, `--radius-card`, …) are kept only as **aliases** of the `--hmi-*` tokens in the same file. Don't give them their own values.

Units: the screen is a 1632 × 940 design canvas. `1rem` = 10 design px, so 18 px is written `1.8rem`.

## Colour

| Role | Token | Value | Use |
|---|---|---|---|
| Background | `--hmi-bg-primary` / `-secondary` | `#0B0B0D` / `#111113` | screen, map base, inset wells |
| Panel | `--hmi-panel` | `#171719` | every floating panel, overlay and dialog |
| Surface | `--hmi-surface-primary` / `-elevated` / `-selected` | `#1C1C1F` / `#222225` / `#2B2B2F` | inputs and secondary buttons (`-elevated`); selected rows and icons (`-selected`) |
| Border | `--hmi-panel-border` / `--hmi-divider` | `rgba(255,255,255,.08)` | panel edge, row separators |
| Border | `--hmi-border-subtle` / `-strong` | `#2E2E33` / `#45454B` | control edges |
| Text | `--hmi-text-primary` / `-secondary` / `-muted` | `#F5F5F5` / `#A5A5AA` / `#808086` | muted is `#75757B` lifted to keep 4.5:1 on the panel |
| Accent | `--hmi-accent-primary` / `-hover` / `-pressed` / `-text` | `#3E6AE1` / `#4B76E8` / `#3459C4` / `#8FB0FF` | the only interaction and AI colour: primary actions, selection, AI |
| Route | `--hmi-route-primary` | `#00B8F5` | route line and leg-label edge only, no glow |
| Danger | `--hmi-danger` / `-text` | `#E82127` / `#FF7B7F` | destructive actions, real faults |
| Success | `--hmi-success` / `-text` | `#4A9B75` / `#7CC4A1` | verified positive status only |
| Warning | `--hmi-warning` / `-text` | `#D59B48` / `#E8B872` | warnings, changed stops, detour preview |
| Map pin | `--hmi-pin` | `#E82127` | destination pins (map only, a nav convention) |

Rules:
- Neutral graphite dominates.
- Red is never a primary action.
- Hours stay neutral (green needs `.is-open.is-verified`).
- Ratings use one neutral ★.
- Parking markers are graphite; when parking is shown, the toggle uses the blue accent.

## Typography

Inter only (`--hmi-font`), weights 400 / 500 / 600. No italics (enforced globally), no uppercase labels, sentence case. Use tabular numerals for times, durations, distances, battery and temperature.

| Token | Size | Weight / line-height | Where |
|---|---|---|---|
| `--hmi-title` | 30 | 600 / 1.2 | panel title |
| `--hmi-destination` | 26 | 600 / 1.25 | destination panel heading |
| `--hmi-card-heading-expanded` | 23 | 500 / 1.3 | selected card, picker and decision titles |
| `--hmi-card-heading` | 21 | 500 / 1.3 | collapsed card name |
| `--hmi-time` | 20 | 500 / 1.3 | arrival · duration in the destination panel |
| `--hmi-body` | 18 | 400 / 1.45 | body; also card arrival line* |
| `--hmi-secondary` | 16 | 400 / 1.45 | metadata |
| `--hmi-button` | 17 | 500 / 1.2 | buttons |
| `--hmi-status` | 17 | 500 | status bar |
| `--hmi-caption` | 13 | — | photo credits and legal attribution only |

\* In the narrow itinerary column, "Arrive 4:22 PM · 75 min" at 20 px wraps beside the photo, so collapsed cards use 18 px / 500 there.

## Spacing, radii, controls

- Spacing: `--hmi-space-1…8` = 4, 8, 12, 16, 20, 24, 32 px. Use larger gaps between groups and smaller ones between a label and its value.
- Radii:
  - `--hmi-radius-small` 8: tags, chips on the map, small controls
  - `-medium` 12: buttons, cards, photos
  - `-large` 18: navigation cards
  - `-panel` 24: floating panels (itinerary panel, rail, details); dialogs 20
  - `-pill`: segmented filters only
  - Text fields use 12.
- Controls: `--hmi-control-height` 44 px (panel actions), `-sm` 38 px.

## Buttons

| Class | Look | Example |
|---|---|---|
| `.glass-btn` (`GlassButton`) | flat blue; hover lighter, pressed darker + 0.98 scale; disabled graphite with a muted label. `--neutral` is flat graphite | Plan Trip, Go, Start Route, Confirm Route |
| `.chip-btn--primary`, `.pd-action--primary` | solid accent | Details, Add to trip |
| `.chip-btn--secondary`, `.pd-action` | graphite + subtle border; `.is-on` = accent tint | Parking, Order, Replace |
| `.chip-btn--danger`, `.pd-action--danger` | secondary with a danger label; undoable | Remove |
| `.chip-btn--destructive` | solid danger, after a confirmation | Reset demo |
| `.mini-btn`, `.icon-btn` | flat utility, no glass | reorder, duration, zoom |

## Materials

Every surface is flat charcoal (`--hmi-panel`) with a 1 px `--hmi-panel-border` and at most one soft shadow to lift it off the map. There is no blur, gradient, sheen, glow or inner shadow anywhere. The class names `.glass-shell`, `.glass-overlay` and `.glass-detail` are kept from the earlier glass version so the components didn't change.

- Text fields (`.glass-field`): `#222225` surface, 1 px neutral border, blue border on focus, while typing and while planning, red on error. There's no travelling light and no BorderBeam.
- AI orb: a solid `#3560D0` disc with two white eyes and a thin dark edge. Idle is still. Processing: the eyes look around and blink. Responding: a slow 3% pulse. Ready: a thin neutral ring. Error: a red ring.
- Stop icons: `#2B2B2F` disc with a light glyph; the selected one is solid accent. The timeline connector is a 1 px line at 14% white.

## Motion

`--hmi-dur-fast/base/slow` (140 / 240 / 420 ms) and `--hmi-ease-*`. The selected pin bounces once for 260 ms. Every animation stops under `prefers-reduced-motion`.

## Map

- Basemap: near-black neutral graphite with low saturation, the same in MapLibre and Google styles.
- Route: `#00B8F5` 5.5 px on a dark `#06344D` casing, with no glow layers.
- Detour preview: amber.
- Navigation: travelled `#C9CCD1`, remaining route in route cyan.
- Origin and car position: accent blue with a white edge and a dark shadow, no halo.
