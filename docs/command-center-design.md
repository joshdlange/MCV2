# MCV "Command Center" design language (Dashboard 2.0, refined)

Used by the dashboard only, for now. Collector profiles are the next planned adopter.
Everything is scoped under `.cc-root`, so other pages do not change unless they opt in.

Files:
- `client/src/styles/command-center.css`: tokens and component classes (loaded only by the dashboard chunk)
- `client/src/components/command-center/primitives.tsx`: `CcHeading`, `CcHex`, `CcLaurel`, `CcSkyline`, `accentStyle()`
- `client/src/components/command-center/entrance.ts`: power-up decision (`useEntranceDecision`) and ambient gate (`useAmbient`)
- `client/src/assets/dashboard/mission-hero.webp` (wide 1024×330 banner, ~80 KB), `mcv-hero-mark.webp` (15 KB)

## Principles (refinement pass)
- Premium rather than decorated: depth, gradients and edge light do the work; textures are background seasoning.
  Grid ≈1.4% opacity and fades out by mid-page; halftone only in the top-right corner; watermark 3.5%.
- No diagonal stripes inside panels. Red slashes appear only on section headings and the welcome bar.
- Comic identity comes from the chamfers, slashes, the Bangers mission title and the illustration.

## Typography
All fonts already ship with the app; none are added.
| Use | Font | Notes |
|---|---|---|
| Welcome heading, section headings, level, quick-action buttons | Bebas Neue (`.cc-title`, `.cc-heading`, `.cc-btn`) | slight −5° skew, small tracking |
| Mission title | Bangers (`.cc-mission-title`) | same face as the original `.mission-headline` |
| Stat values, Total XP | Inter 800 (`.cc-num`) | wide, tabular, tight tracking |
| Labels (CARDS, VALUE USD, TOTAL XP) | Inter 700 uppercase | 0.10–0.14em tracking, no italic |
| Body / sublines | Inter; welcome subline Roboto Condensed (as original) | no skew |

Original dashboard (before 2.0): welcome = Bebas Neue, subline = Roboto Condensed, mission = Bangers,
stat numbers = Inter 900, labels = Inter 700. The refined system keeps those families.

## Tokens (CSS variables on `.cc-root`)
| Purpose | Variable | Value |
|---|---|---|
| Page background | `--cc-bg` / `--cc-bg-2` | `#08080a` / `#0f0f13` |
| Panel fill | `--cc-panel` / `--cc-panel-2` | `#16161d` → `#0a0a0e` |
| Cards / primary action | `--cc-red` | `#ef2b2b` |
| Value (USD) | `--cc-cyan` | `#22d3ee` |
| Wishlist | `--cc-pink` | `#f0449b` |
| Powers | `--cc-violet` | `#a160ff` |
| Collector progress, mission chip, Scan to Add | `--cc-gold` | `#fbbf24` |
| Corner cut | `--cc-cut` / `--cc-cut-sm` | 14px / 9px |
| Motion | `--cc-fast` 160ms, `--cc-enter` 400ms, `--cc-stagger` 100ms, `--cc-ease-out` | |

Each colour has an `-rgb` triplet. Set a component's accent with `accentStyle("cyan")`.

## Components
- **`.cc-panel`**: chamfered panel. Its own background is the 1px accent edge (bright at top-left and
  bottom-right, dim in between); `::before` is the dark dimensional fill with an accent glow in the top-left.
  `--quiet` for content panels, `--sm` for a smaller cut.
- **`.cc-sheen`**: optional child that adds a restrained highlight along the top and left edges.
- **`CcHex`** (`.cc-hexwrap > .cc-hex`): illuminated hex border, dark inner well, crisp white icon with a
  1.5px accent halo. The glow lives on the wrapper so the icon itself stays sharp. 50px desktop, 38px phone, 32px ≤359px.
- **`.cc-stat`**: hex · divider · value (`.cc-num`) · coloured label. No count-up; values render immediately.
- **`CcHeading`**: three red slashes, Bebas title, optional Inter subline, trailing rule.
- **`.cc-btn`** / **`--primary`**: angular action button, one primary per group. Hover lifts 2px and brightens;
  press scales to 0.97. Focus draws an inner white border, because `clip-path` hides outlines.
- **`.cc-shield`** + **`CcLaurel`**: gold metallic rim (light top-left → dark bottom-right), red enamel centre,
  inner gold hairline, gradient laurels. **`.cc-progress`**: 16px (14px phone) energy meter with a gold
  gradient, glossy top highlight and an illuminated leading edge.
- **`.cc-mission`**: full-banner illustration (right ~80% on desktop, top-right on phones), dissolving into
  the text side through a mask + dark gradient. Decorative (`aria-hidden`).
- **`.cc-field`** (+ `__control`, `--neutral`, `[data-invalid]`): **dashboard-only, owner-approved exception**
  to the white-input rule: charcoal control, white text, 58% placeholder, cyan (search) or neutral (set filter)
  edge that thickens on focus, red edge for errors. Do not reuse outside opted-in Command Center pages without owner approval.
- **`.cc-card-tile`**: card wrapper; hover lifts, edge glow, one foil sweep; never crops card art.

## Header
On the dashboard route (`/`) only, the existing desktop and mobile headers switch to a dark tone
(same logo, same controls; `NotificationBell tone="dark"`). Every other route keeps the light header.
The sidebar is unchanged.

## Motion rules
- **Power-up plays every time the dashboard mounts**, i.e. whenever the collector navigates to it.
  Re-renders, background refetches and viewport changes never remount, so they never replay it.
  A 1.5 s debounce prevents a double play during start-up remounts.
- Sequence (≈1.6 s): welcome fade (300 ms) → mission rise + edge sweep → stat panels rise (400 ms,
  100 ms stagger) → hex icons energise → shield glows (650 ms) → XP bar fills (1.05 s) + glint → actions.
- The settle timer starts once `/api/stats` is in cache (cap 6 s), so slow first loads still animate.
  Data is never held back and controls are always clickable.
- Ambient (only while the element is on screen and the tab is visible, via `useAmbient`):
  mission edge + body sweep every 16 s, XP glint every 10 s, gentle shield breathing (4.5 s).
  No ambient motion on stat panels or the background.
- `prefers-reduced-motion`: no entrance, no ambient motion, XP bar at final width.
- Animate transform, opacity, filter and background-position only.

## Layout
- Desktop (≥1024): stats and actions 4 across. Below 1024: 2×2.
- Below 380 px, buttons tighten so labels fit at 320 px.

## Preview harness (development only)
Run `npx vite --port 5173` and open `/__dev/dashboard`. It renders the real dashboard inside the real
app layout with **sample data**. Options: `?scenario=default|empty|max|huge|slow`, `&settled`
(skip the power-up), `&path=/browse` (show the light header on a non-dashboard route).
Mounted from `main.tsx` behind `import.meta.env.DEV`, so it is removed from production builds.
