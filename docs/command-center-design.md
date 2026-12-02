# MCV "Command Center" design language (Dashboard 2.0)

Used by the dashboard only, for now. Everything is scoped under `.cc-root`, so other
pages do not change unless they opt in.

Files:
- `client/src/styles/command-center.css`: tokens and component classes (loaded only by the dashboard chunk)
- `client/src/components/command-center/primitives.tsx`: `CcHeading`, `CcHex`, `CcLaurel`, `CcSkyline`, `accentStyle()`
- `client/src/components/command-center/entrance.ts`: once-per-session power-up decision
- `client/src/assets/dashboard/mission-hero.webp` (51 KB), `mcv-hero-mark.webp` (15 KB)

## Tokens (CSS variables on `.cc-root`)
| Purpose | Variable | Value |
|---|---|---|
| Page background | `--cc-bg` / `--cc-bg-2` | `#08080a` / `#0f0f13` |
| Panel fill | `--cc-panel` / `--cc-panel-2` | `#121218` → `#0b0b0f` |
| Cards / primary action | `--cc-red` | `#ef2b2b` |
| Value (USD) | `--cc-cyan` | `#22d3ee` |
| Wishlist | `--cc-pink` | `#f0449b` |
| Powers | `--cc-violet` | `#a160ff` |
| Collector progress, mission chip, Scan to Add | `--cc-gold` | `#fbbf24` |
| Corner cut | `--cc-cut` / `--cc-cut-sm` | 14px / 9px |
| Motion | `--cc-fast` 160ms, `--cc-enter` 380ms, `--cc-stagger` 65ms, `--cc-ease-out` | |

Each colour also has an `-rgb` triplet for alpha use. Set a component's accent with
`accentStyle("cyan")` (sets `--cc-accent` and `--cc-accent-rgb`).

## Components
- **`.cc-panel`**: chamfered panel (top-left and bottom-right cut). The element's own background is the
  1px illuminated edge; `::before` is the fill. `--quiet` for content panels, `--sm` for a smaller cut.
- **`.cc-hex`**: hexagonal icon well (48px; 36px on phones).
- **`CcHeading`**: three red slashes, skewed Bebas title, optional subline, trailing rule.
- **`.cc-btn`** / **`.cc-btn--primary`**: angular action button. Only one primary (red) per group.
  Hover lifts 2px; press scales to 0.97. Focus draws an inner white border, because `clip-path` hides outlines.
- **`.cc-stat`**: stat panel button (hex icon, value, coloured label). Values render immediately; there is no count-up.
- **`.cc-shield`**, **`.cc-laurel`**, **`.cc-progress`**: collector level emblem and gold XP bar.
- **`.cc-mission`**: mission panel with decorative right-side art (`aria-hidden`; text stays live).
- **`.cc-field`**: angular frame around a **white** input or select. Inputs never get dark backgrounds (app-wide rule).
- **`.cc-card-tile`**: card wrapper. On hover it lifts and shows an edge glow and one foil sweep. It never crops card art.

## Motion rules
- The power-up plays **once per tab session** (`sessionStorage["mcv.dashboard.poweredUp"]`) and finishes in about 1.1 s:
  fade header → mission rise + light sweep → stat panels rise and energise with a 65 ms stagger →
  shield glow and XP fill (850 ms) → action buttons.
- Animations only run when `.cc-root[data-entrance="play"]`. Refetches, re-renders and returning to the dashboard show the settled state.
- There are no infinite loops (the old shimmer, pulse and `xp-sweep` were removed).
- The level-up burst runs only when the server-reported level rises while the panel is mounted.
- `prefers-reduced-motion`: no entrance, no sweeps, and the XP bar renders at its final width.
- Animations use transform, opacity and filter only and never block taps.

## Layout
- Desktop (≥1024): stats and actions 4 across. Below 1024: 2×2.
- Below 380 px, buttons tighten (smaller type and padding) so labels fit at 320 px.

## Preview harness (development only)
Run `npx vite --port 5173` and open `/__dev/dashboard`. It renders the real dashboard with **sample data**
by answering its GET requests in the browser. Query options: `?scenario=default|empty|max|huge|slow`,
`&settled` (skip the power-up) or `&replay` (force it). It is mounted from `main.tsx` behind
`import.meta.env.DEV`, so it is removed from production builds.
