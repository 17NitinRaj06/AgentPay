# AgentUPI Vault design system

Presentation rules for the dashboard and the public landing page. Behaviour,
data and copy live in the app; this file only covers the visual layer.

## Type

- Display: Manrope 600, tracking -0.02em to -0.04em.
- Body and UI: Inter 400/500/600.
- Money, hashes and ratios: JetBrains Mono with tabular numerals (`.num`).
- Scale: 12 / 13 / 14 / 16 / 20 / 28 / 44 px. Body line-height 1.5, headings 1.15.

## Colour

One brand blue, a cool neutral ramp, and a muted semantic set. No gradients,
glows, pure black or pure `#0000FF`.

| Token | Value | Use |
| --- | --- | --- |
| `brand-600` / `accent` | `#0A0AA6` | primary actions, focus, active nav |
| `brand-700` | `#080887` | brand text on tint |
| `brand-50` | `#F0F0FC` | active nav fill, focus ring |
| `neutral-0` | `#FFFFFF` | surface |
| `neutral-50` | `#F4F5F7` | recessed rows, table head |
| `neutral-200` | `#E1E4E8` | borders |
| `neutral-500` | `#6A7280` | secondary meta |
| `neutral-700` | `#333A47` | body |
| `neutral-900` | `#0F1320` | ink |
| `success` | `#0E7A4B` on `#E7F4EC` | settled, verified |
| `warning` | `#92580A` on `#FDF3E1` | pending, frozen warnings |
| `danger` | `#B3261E` on `#FCEBEA` | blocked, failed |

## Shape and space

- 4 px grid. Radii: 6 px controls, 8 px cards, 3 px progress bar. Nothing larger.
- 1 px `neutral-200` borders. Shadows only for overlays (`--shadow-overlay`).
- Page: max 1120 px, 32 px padding, 32 px gap between blocks.
- Top bar: 56 px on desktop, compact notice left, status and vault action right.
- Sidebar: 256 px, white surface, 1 px right border, 36 px nav rows.

## Components

- Buttons: `.ui-btn` with `-primary`, `-secondary`, `-danger`, `-danger-outline`,
  `-danger-ghost`, `-accent-ghost`, `-ghost`, `-sm`, `-icon`.
- Inputs: `.ui-input`, `.ui-select` (36 px, 6 px radius, blue focus ring).
- Surfaces: `.ui-card`, `.ui-summary` (one card, three hairline-divided figures).
- Status: `.ui-status` is text plus a 6 px dot, never a filled pill.
- Badges: `.ui-badge-*` 22 px, 4 px radius, tinted background, no dot.
- Progress: `.ui-progress` track is `neutral-100`, fill is brand blue, 3 px radius.
- Notices: `.ui-notice` is one compact label. Callouts are reserved for errors and
  warnings, and never carry an info icon.
- Tables: sticky header, uppercase 12 px headings on `neutral-50`, 44 px rows.

## Landing page

Served at `/welcome` (pathname, before the hash router). The dashboard stays at
`/`, so existing sign-in and test routes are unchanged.

- Sticky white nav with a hairline after scroll, anchor links and one primary CTA.
- Hero: 44 px Manrope title (two lines at 360-1440), one-sentence lead, two CTAs.
- Product visual: a bordered browser frame reusing the real summary, usage bar,
  badge and reason-code components with static preview amounts.
- Sections: How it works (three numbered steps), Controls (six real features plus
  policy and audit excerpts), Simulation only (plain notice), then one brand-600
  band with the white wordmark and a footer.

## Assets

- `agentupi-wordmark-blue.png` on light surfaces.
- `agentupi-wordmark-white.png` only on the brand-600 band.
- `agentupi-favicon-32.png`, `agentupi-touch-icon.png`, `agentupi-favicon.svg`.
- Never render the blue-background `agentupi.png` as a box or with opacity.
