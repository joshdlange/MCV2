# MCV "Command Center" design language (Dashboard 2.0, refined)

The canonical visual standard for every collector-facing page. The dashboard (`/`), collector profiles and
Social Hub use the full `.cc-root` component set below; all other collector pages get the same look through the
application-wide theme (last section). Admin Tools are excluded.

Files:
- `client/src/styles/command-center.css`: tokens and component classes (loaded only by the dashboard chunk)
- `client/src/components/command-center/primitives.tsx`: `CcHeading`, `CcHex`, `CcLaurel`, `CcSkyline`, `accentStyle()`
- `client/src/components/command-center/entrance.ts`: power-up decision (`useEntranceDecision(ready, key)`, debounced per page key) and ambient gate (`useAmbient`)
- `client/src/components/command-center/collector-progress.tsx`: presentational gold Collector Progress panel (dashboard + profile)
- `client/src/components/command-center/preview-grid.ts`: complete-row preview grids (see below)
- `client/src/assets/dashboard/mcv-hero-mark.webp` (15 KB). `mission-hero.webp` is no longer used by the dashboard (Dec 2026 refinement).

## Dashboard hierarchy (Dec 2026 refinement, layout version `2026-12-compact`)
Order: welcome + search → Collector Progress (focal point) → Collection Snapshot → Continue Building → Today's Mission → Trending → Recent.
Dashboard-only overrides live under `.cc-dash` at the end of `command-center.css` (profile and Social Hub are unaffected).
Today's Mission is a compact panel: per-mission accent + icon emblem (starburst + hex), halftone dots, secondary CTA (`.cc-btn--mission`).
Quick actions use `.cc-btn--action` (outlined, ≥44px). Bump `DASHBOARD_LAYOUT_VERSION` in `client/src/lib/dashboardAnalytics.ts` whenever the layout changes.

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
| Images (profile) | `--cc-green` | `#34d399` |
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
- **`.cc-field`** (+ `__control`, `--neutral`, `[data-invalid]`): the dashboard's search/set filter: charcoal control,
  white text, 58% placeholder, cyan (search) or neutral (set filter) edge that thickens on focus, red edge for errors.
  Every other collector-page field gets the app-wide dark field from `collector-theme.css` (see below).
- **`.cc-card-tile`**: card wrapper; hover lifts, edge glow, one foil sweep; never crops card art.

## Header
The desktop and mobile headers are dark on every collector route (same logo, same controls;
`NotificationBell tone="dark"`). Only Admin Tools (`/admin*`) keep the original light header.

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
- `.cc-root` is a size container (`cc`). Layout switches on the **content width**, not the viewport, because the
  desktop sidebar (from 1024px) narrows the page: stats and actions are 2×2 (`.cc-grid4`) and go 4 across at a
  content width of 880px+; the welcome heading and search sit side by side from the same width (`.cc-welcome`).
- **Nothing is cut off at any width.** No `truncate`/ellipsis/line-clamp on names, set names, headings or button
  labels: text wraps instead. Stat values scale to their own tile (`.cc-stat` is a container, cqi-based clamp).
  The mobile header wordmark wraps to two lines on the narrowest phones.
- Check with the clip audit (dev harness `&long` = long name + very large numbers) across 320–1920px.

## Dashboard preview harness (development only)
Run `npx vite --port 5173` and open `/__dev/dashboard`. It renders the real dashboard inside the real
app layout with **sample data**. Options: `?scenario=default|empty|max|huge|slow`, `&settled`
(skip the power-up), `&path=/browse` (show the light header on a non-dashboard route).
Mounted from `main.tsx` behind `import.meta.env.DEV`, so it is removed from production builds.

## Preview-grid convention (complete rows)
Previews ("Top Cards", "Recent Super Powers", "Recent Additions", wishlist/trade rows) show **complete rows only**:
preview count = columns × rows, where columns come from the measured width of the grid's own container
(`usePreviewGrid`, ResizeObserver, so the desktop sidebar is accounted for). If fewer eligible items exist,
only the real items are shown: nothing is padded, faked or duplicated. Full lists ("View All", tabs) never use it.

Root cause of the old uneven rows: previews rendered a fixed API count (Recent Additions = 24, profile Top Cards = 5)
into a `repeat(auto-fill, minmax(…))` grid, so the last row was full only when the count happened to divide by the
column count (e.g. 24 cards at 5 or 7 columns → a stub last row).

| Preview | min item | rows | columns |
|---|---|---|---|
| Dashboard Recent Additions | 120px | 3 at ≤3 cols, else 2 | 2–12 (max 24 from the existing query) |
| Profile Top Cards | 150px | 2 | 2–6 (requests 12 from the value endpoint) |
| Profile Super Powers | 104px | 2 | 3–10 |
| Profile Trade / Wishlist rows | 120px | 1 | measured |

## Collector profile (Collector Profile 2.0)
Files: `client/src/pages/CollectorProfile.tsx`, `client/src/components/profile/showroom/*`, `client/src/styles/collector-profile.css`.
- **Identity header**: the Vault Cover is the full-width hero; avatar with gold ring overlaps it, username in Bebas, level and plan tags,
  bio / collecting focus / links, and a Followers · Following · Friends strip (one line on phones). Owner: Edit Profile (→ `/profile`)
  and Edit Cover (NEW dot) sit together on the cover's top-right — no separate action row. Visitor: a full-width Follow / Message pair
  plus the block-report menu. Under 380px the cover buttons collapse to icons (labels stay for screen readers). No new social features.
- **Collector Snapshot**: Cards red, Value cyan (only when the viewer may see values; labelled USD; full amount in the tooltip/aria),
  Wishlist pink, For Trade gold, Super Powers violet, Images green. 3-up on phones/tablets (2-up below 360px), one row from 1280px;
  5 tiles (value hidden) rebalance instead of leaving a gap. Each tile opens its tab.
- **Collector Progress**: same gold panel as the dashboard, server XP snapshot, no level-up celebration on profiles.
- **Navigation**: all 8 tabs as icon tiles (ARIA tablist, arrow keys). 4 columns on phones, one row of 8 from 768px, icon + label
  side by side from 1440px. Never scrolls horizontally, no "More" menu; labels never wrap or clip (checked 320–1440px).
- **Top Cards**: showcase cards, `object-contain` (never cropped), foil sweep on hover; Top Cards tab uses the shared value
  gallery in its dark `variant="command"`. Overview = highlight reel: Top Cards 2 rows, Super Powers 2 rows, Trade 1 row,
  Wishlist 1 row. Card previews use 100px minimum cards below 560px (3 across from ~360px, 2 at 320–340px), 150px above.
- **Card images**: shimmer while loading; null URLs, the catalog `card-placeholder_ysozlo` URL (that file 404s) and failed loads
  show the app's standard missing-card artwork (`/uploads/marvel-card-vault-logo.png`, same as `SimpleImage`).
- **Empty previews** on Overview are one-line notes; the empty Trade Block tab is a small panel with no actions.
- **Super Powers**: even grid of the real badge artwork with rarity + XP.
- Entrance plays when the profile mounts (navigation, or switching to another collector); tab switches and refetches never replay it.
- Below 460px the progress label shortens to "Progress" so the XP span always fits (dashboard too).

## Preview harnesses (development only)
`/__dev/profile` renders the real profile in the real app layout with **sample data** (seeded query cache + local GET answers; no auth bypass).
Options: `?scenario=owner|visitor|locked-values|new|max|huge`, `&settled`; `?dash&recent=N` shows the dashboard with N recent additions;
`?dash&legacy&recent=24` shows the pre-fix Recent Additions for comparison (`recentOnly` for the fixed one alone).
`&missing` gives cards 5–7 a null / placeholder / broken image. Badge artwork and `/uploads/*` load from the app server on port 5000.

## Social Hub (Social Hub 2.0)
Styles: `client/src/styles/social-hub.css`, scoped under `.cc-root.cc-social`. Reuses `.cc-panel`, `.cc-hex`, `.cc-heading` and the profile `BadgeTile`.
- **Destination panels** (`.cc-stab`): three angular panels, always in one row. Accent per destination: Friends cyan, Messages red, Powers gold. Values are real data only — friend count = mutual follows, Messages = server unread count (red dot as the non-colour cue, nothing shown when zero), Powers = earned badges. Stacked icon/number/label below a 600px container, side-by-side above.
- **URL is the source of truth**: `/social?tab=friends|messages|badges[&user=ID]`. Tab changes replace history; opening a conversation pushes on phones (so Back closes it) and replaces on desktop. `?message=ID` (old profile links) is rewritten to `tab=messages&user=ID`. Plain `/social` keeps its old default (Powers).
- **Rows** (`.cc-person`, `.cc-convo`): names and usernames wrap, never ellipsis. The 2-line message preview is the only clamp. Unread = bold text + count pill (not colour alone); selected = red left bar.
- **Conversation**: Inter bubbles (`.cc-bubble--in` charcoal, `--out` red). On phones the conversation is a fixed layer (`.cc-chat-mobile`) under the app header with safe-area padding; it must sit outside any `clip-path` panel and no ancestor may have a transform. The composer uses the app-wide dark field.
- **Powers**: earned badges use `BadgeTile` with dates and XP, all shown (no row trimming). Locked badges use a dashed, greyscale tile.
- **Controls**: `.cc-seg` segmented buttons, `.cc-act` angular buttons (`--primary` red, `--friend` green).

## Notifications panel
Styles: `client/src/styles/notification-panel.css` (`.ntf-*`), rendered in a portal on `<body>`.
- ≥640px: popover anchored under the bell, width ≤400px, clamped 8px inside the viewport, internal scroll.
- <640px: bottom sheet, full width, ≤88dvh, sticky header, grab handle, backdrop, body scroll lock, safe-area padding.
- Header row wraps rather than overlapping (title / Mark all read / close). Mark all read keeps the panel open. Opening never marks anything read.
- Escape, outside tap, Android back (via Escape) and the close button dismiss it; focus returns to the bell.
- Category accents only for existing types: badges/achievements gold, followers/friends cyan, image approved green, Vault Cover purple (with thumbnail), anything else MCV red bell. Unread = tinted row + left bar + dot. Text wraps in full.
- Motion: sheet 220ms, popover 160ms, tabs 150ms fade; all removed under reduced motion.

Harness: `/__dev/profile?social&tab=…` (`&user=ID`, `&long`, `&quiet`, `&nonotif`, `&nomsg`) renders the real Social page with sample data.

## Application-wide theme (all collector pages)
The Command Center look is the standard for every collector-facing page. It is applied by
`client/src/styles/collector-theme.css`, active while `<html>` has the class `mcv-collector`.
`AppLayout` sets that class on every route except `/admin*`, so Admin Tools (and their portalled
dialogs) keep the original light presentation. Signed-out/public pages render outside `AppLayout`
and are unchanged.

Layers:
1. **Tokens.** `--mcv-*` surfaces (bg `#0b0b0f`, surface `#15151c`, raised `#1c1c25`/`#262630`, field `#101016`),
   white-alpha lines and text steps, and dark values for the shadcn variables (`--card`, `--popover`, `--input`,
   `--border`, `--muted`, `--accent`, `--secondary`, `--ring`). shadcn Cards, Dialogs, Menus, Selects, Popovers and
   Toasts therefore follow automatically, including in portals.
2. **Legacy remap** — `collector-theme.generated.css`, generated by `node scripts/dev/gen-collector-theme.mjs`.
   It maps hard-coded light Tailwind utilities that collector code actually uses (`bg-white`, `bg-gray-50…200`,
   `text-gray-500…900`, `border-gray-*`, light tints such as `bg-red-50` / `text-green-700`, light gradient
   stops, light arbitrary hexes, their `hover:` and `data-[state=active]:` variants) to dark equivalents.
   **Re-run the generator after adding new light utility classes**; it only emits rules for classes in use.
   The generator is deterministic and dev-only (never run by the build or at server startup). It only
   writes the `.generated.css` file, so re-running it never touches the hand-written refinements in layer 3.
   Commit the regenerated file with the change that needed it.
   Add `mcv-keep-light` to an element that must stay light (a white brand chip).
3. **Hand-written rules**: form fields, overlays, tabs, sidebar selection, and colour-only overrides for
   component stylesheets with their own palettes (Scan to Add, Rapid Scan, Most Valuable Cards).

Standards:
- **Fields** (owner-approved, replaces the old white-input rule on collector pages): charcoal `#101016`, white text,
  50% placeholder (≥4.5:1), 20% white border, red focus ring, dark autofill, dark native `<option>`s, red `accent-color`
  for native checkboxes/radios/ranges. Admin keeps white fields.
- **Sidebar selection**: chamfered item, dark red gradient + 3px red left bar (no solid red block); hover is a
  faint white tint.
- **Solid status fills with white text** (Owned/Missing buttons, % pills, Confirmed badges): the theme deepens
  `green-500/600`, `yellow-500/600`, `amber-500`, `orange-500`, `red-500` and Marvel-red buttons one step
  (e.g. green → `#15803d`, hover `#166534`) so small white labels reach 4.5:1. Same hues, same meaning.
- **Tabs**: the selected shadcn tab gets a 2px red underline (approved `.cc-root` pages style their own).
- **Dialogs**: dark gradient surface with a thin red edge; menus/listboxes use a red-tinted highlight.
- **Text never leaves its box, at any width** (owner rule). Rows that put a title next to buttons must wrap
  (`flex-wrap`, title with a minimum `basis`) rather than squeeze the title; numbers and labels wrap or scale to
  their container instead of being cut off. Check changed pages with `node scripts/dev/text-overflow-check.mjs`
  at 320–1440px, including the in-between widths where the sidebar appears.
- Functional pages stay clean: card art carries the personality; no new banners or entrance sequences.

Preview: `/__dev/profile?page=/route` renders any collector route in the real layout with a sample signed-in
user and sample collection/wishlist/binders/feed; public catalog reads come from the dev server.
`&sidekick` previews a Side Kick account (upgrade button), `&empty` shows empty states.
